// Admin accounts and enrolment links (ADR-0006, admins, rules 3–4). Admins are created only here,
// through the CLI (src/cli/admin.ts); no HTTP endpoint can create one.
import { AdminDisplayNameSchema, AdminEmailSchema } from "@knopagift/contracts";
import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../db/database.tokens";
import { adminEnrolmentTokens, admins } from "../db/schema";
import { ENROLMENT_TOKEN_LIFETIME_MS, isExpired } from "./session-policy";
import { formatToken, generateSecret, parseToken, secretMatches } from "./tokens";
import type { Executor } from "./webauthn-challenges";

export interface AdminRecord {
  id: string;
  email: string;
  displayName: string;
}

export interface IssuedEnrolment {
  /** `<id>.<secret>`: only in the link, never stored. */
  token: string;
  expiresAt: Date;
}

export interface ValidEnrolmentToken {
  id: string;
  admin: AdminRecord;
}

/** Why an enrolment token was refused: for the log only; the client gets one generic error. */
export type EnrolmentTokenProblem = "malformed" | "unknown" | "wrong_secret" | "used" | "expired";

export class AdminExistsError extends Error {
  constructor(email: string) {
    super(`An admin with the e-mail ${email} already exists`);
  }
}

export async function createAdmin(
  db: Database,
  input: { email: string; displayName: string },
): Promise<AdminRecord> {
  const email = AdminEmailSchema.parse(input.email);
  const displayName = AdminDisplayNameSchema.parse(input.displayName);
  const [row] = await db
    .insert(admins)
    .values({ email, displayName })
    .onConflictDoNothing({ target: admins.email })
    .returning({ id: admins.id, email: admins.email, displayName: admins.displayName });
  if (!row) throw new AdminExistsError(email);
  return row;
}

export async function findAdminByEmail(db: Database, email: string): Promise<AdminRecord | null> {
  const [row] = await db
    .select({ id: admins.id, email: admins.email, displayName: admins.displayName })
    .from(admins)
    .where(eq(admins.email, AdminEmailSchema.parse(email)));
  return row ?? null;
}

/**
 * Issues a one-time enrolment token, valid 24 hours. Any unused token of the admin is deleted in the
 * same transaction: only the newest link works.
 */
export async function issueEnrolmentToken(
  db: Database,
  adminId: string,
  now: Date,
): Promise<IssuedEnrolment> {
  const { secret, hash } = generateSecret();
  const expiresAt = new Date(now.getTime() + ENROLMENT_TOKEN_LIFETIME_MS);
  const id = await db.transaction(async (tx) => {
    await tx
      .delete(adminEnrolmentTokens)
      .where(and(eq(adminEnrolmentTokens.adminId, adminId), isNull(adminEnrolmentTokens.usedAt)));
    const [row] = await tx
      .insert(adminEnrolmentTokens)
      .values({ adminId, secretHash: hash, expiresAt })
      .returning({ id: adminEnrolmentTokens.id });
    if (!row) throw new Error("Inserting an enrolment token returned no row");
    return row.id;
  });
  return { token: formatToken(id, secret), expiresAt };
}

/**
 * The link the admin opens. The token is in the fragment: browsers never send it to a server, so it
 * stays out of access logs and `Referer` headers.
 */
export function enrolmentLink(adminOrigin: string, token: string): string {
  return `${adminOrigin}/enrol#token=${token}`;
}

/**
 * Checks an enrolment token without using it up. With `forUpdate`, inside a transaction, the row is
 * locked so two enrolments cannot use the same token.
 */
export async function checkEnrolmentToken(
  executor: Executor,
  token: string,
  now: Date,
  options: { forUpdate?: boolean } = {},
): Promise<
  { ok: true; token: ValidEnrolmentToken } | { ok: false; problem: EnrolmentTokenProblem }
> {
  const parsed = parseToken(token);
  if (!parsed) return { ok: false, problem: "malformed" };
  const query = executor
    .select({
      id: adminEnrolmentTokens.id,
      secretHash: adminEnrolmentTokens.secretHash,
      expiresAt: adminEnrolmentTokens.expiresAt,
      usedAt: adminEnrolmentTokens.usedAt,
      admin: { id: admins.id, email: admins.email, displayName: admins.displayName },
    })
    .from(adminEnrolmentTokens)
    .innerJoin(admins, eq(admins.id, adminEnrolmentTokens.adminId))
    .where(eq(adminEnrolmentTokens.id, parsed.id));
  const [row] = options.forUpdate
    ? await query.for("update", { of: adminEnrolmentTokens })
    : await query;
  if (!row) return { ok: false, problem: "unknown" };
  if (!secretMatches(parsed.secret, row.secretHash)) return { ok: false, problem: "wrong_secret" };
  if (row.usedAt) return { ok: false, problem: "used" };
  if (isExpired(row.expiresAt, now)) return { ok: false, problem: "expired" };
  return { ok: true, token: { id: row.id, admin: row.admin } };
}

/** Marks a checked token as used; false when another request used it first. */
export async function useEnrolmentToken(
  executor: Executor,
  tokenId: string,
  now: Date,
): Promise<boolean> {
  const rows = await executor
    .update(adminEnrolmentTokens)
    .set({ usedAt: now })
    .where(and(eq(adminEnrolmentTokens.id, tokenId), isNull(adminEnrolmentTokens.usedAt)))
    .returning({ id: adminEnrolmentTokens.id });
  return rows.length === 1;
}
