// E-mail codes that let an admin register a passkey on a new device (ADR-0006, notes #51; table
// admin_device_codes). A code is 6 digits, valid 10 minutes, allows at most 5 comparisons and is
// used once; a correct one is exchanged for a ticket that finishes the enrolment.
//
// Codes are stored as HMAC-SHA-256 keyed with ADMIN_CODE_SECRET: with only a million possible codes,
// a plain hash from a database dump would give the code away in seconds.
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { Database } from "../db/database.tokens";
import { adminDeviceCodes, admins } from "../db/schema";
import type { AdminRecord } from "./enrolment";
import {
  DEVICE_CODE_LIFETIME_MS,
  DEVICE_TICKET_LIFETIME_MS,
  MAX_DEVICE_CODE_ATTEMPTS,
  isExpired,
} from "./session-policy";
import { formatToken, generateSecret, parseToken, secretMatches } from "./tokens";
import type { Executor } from "./webauthn-challenges";

const CODE_RANGE = 1_000_000;
const CODE_DIGITS = 6;

/** Why no comparison was made: for the log only. */
export type DeviceCodeProblem = "none" | "used" | "expired" | "attempts_exhausted";

/** Why a ticket was refused: for the log only. */
export type DeviceTicketProblem = "malformed" | "unknown" | "wrong_secret" | "expired";

export interface DeviceCodeAttempt {
  /** The row: binds the registration challenge. */
  id: string;
  codeHash: Uint8Array;
  /** Comparisons counted so far, this one included. */
  attempts: number;
}

export interface IssuedDeviceTicket {
  /** `<id>.<secret>`: only in the response, never stored. */
  ticket: string;
  expiresAt: Date;
}

export interface ValidDeviceTicket {
  /** The device code row the ticket belongs to. */
  id: string;
  admin: AdminRecord;
}

/** A uniformly random 6-digit code from the CSPRNG; leading zeros are kept. */
export function generateDeviceCode(): string {
  return String(randomInt(0, CODE_RANGE)).padStart(CODE_DIGITS, "0");
}

/** HMAC-SHA-256 of the code, bound to the admin. */
export function hashDeviceCode(secret: string, adminId: string, code: string): Buffer {
  return createHmac("sha256", secret).update(`${adminId}:${code}`, "utf8").digest();
}

/** Whether `code` is the one stored, compared in constant time. */
export function deviceCodeMatches(
  secret: string,
  adminId: string,
  code: string,
  storedHash: Uint8Array,
): boolean {
  const hash = hashDeviceCode(secret, adminId, code);
  if (storedHash.length !== hash.length) return false;
  return timingSafeEqual(hash, storedHash);
}

/**
 * Stores a new code for the admin, valid 10 minutes. The previous code, with its ticket and its
 * challenges, is deleted in the same transaction: only the newest code works. The admin row is
 * locked first, so two concurrent requests take turns instead of colliding on the unique admin id.
 */
export async function issueDeviceCode(
  db: Database,
  adminId: string,
  codeHash: Buffer,
  now: Date,
): Promise<{ id: string; expiresAt: Date }> {
  const expiresAt = new Date(now.getTime() + DEVICE_CODE_LIFETIME_MS);
  return db.transaction(async (tx) => {
    // NO KEY UPDATE, as when removing a passkey: it does not block sessions being inserted.
    await tx
      .select({ id: admins.id })
      .from(admins)
      .where(eq(admins.id, adminId))
      .for("no key update");
    await tx.delete(adminDeviceCodes).where(eq(adminDeviceCodes.adminId, adminId));
    const [row] = await tx
      .insert(adminDeviceCodes)
      .values({ adminId, codeHash, expiresAt })
      .returning({ id: adminDeviceCodes.id });
    if (!row) throw new Error("Inserting a device code returned no row");
    return { id: row.id, expiresAt };
  });
}

/**
 * Counts one comparison against the admin's live code, atomically: the row is returned only while
 * it is unused, unexpired and below the attempt limit, and the counter grows in the same statement.
 * However many requests arrive at once, at most 5 of them ever get the hash to compare with.
 */
export async function attemptDeviceCode(
  db: Database,
  adminId: string,
  now: Date,
): Promise<DeviceCodeAttempt | null> {
  const [row] = await db
    .update(adminDeviceCodes)
    .set({ attempts: sql`${adminDeviceCodes.attempts} + 1` })
    .where(
      and(
        eq(adminDeviceCodes.adminId, adminId),
        isNull(adminDeviceCodes.usedAt),
        gt(adminDeviceCodes.expiresAt, now),
        lt(adminDeviceCodes.attempts, MAX_DEVICE_CODE_ATTEMPTS),
      ),
    )
    .returning({
      id: adminDeviceCodes.id,
      codeHash: adminDeviceCodes.codeHash,
      attempts: adminDeviceCodes.attempts,
    });
  return row ?? null;
}

/** Why attemptDeviceCode() returned nothing, for the log. */
export async function deviceCodeProblem(
  db: Database,
  adminId: string,
  now: Date,
): Promise<DeviceCodeProblem> {
  const [row] = await db
    .select({
      usedAt: adminDeviceCodes.usedAt,
      expiresAt: adminDeviceCodes.expiresAt,
      attempts: adminDeviceCodes.attempts,
    })
    .from(adminDeviceCodes)
    .where(eq(adminDeviceCodes.adminId, adminId));
  if (!row) return "none";
  if (row.usedAt) return "used";
  if (isExpired(row.expiresAt, now)) return "expired";
  return "attempts_exhausted";
}

/**
 * Uses a correct code up and issues its ticket, valid 10 minutes; null when a concurrent request
 * used the code first.
 */
export async function redeemDeviceCode(
  db: Database,
  deviceCodeId: string,
  now: Date,
): Promise<IssuedDeviceTicket | null> {
  const { secret, hash } = generateSecret();
  const expiresAt = new Date(now.getTime() + DEVICE_TICKET_LIFETIME_MS);
  const [row] = await db
    .update(adminDeviceCodes)
    .set({ usedAt: now, ticketHash: hash, ticketExpiresAt: expiresAt })
    .where(and(eq(adminDeviceCodes.id, deviceCodeId), isNull(adminDeviceCodes.usedAt)))
    .returning({ id: adminDeviceCodes.id });
  return row ? { ticket: formatToken(row.id, secret), expiresAt } : null;
}

/**
 * Checks a ticket without using it up. With `forUpdate`, inside a transaction, the row is locked so
 * two enrolments cannot use the same ticket.
 */
export async function checkDeviceTicket(
  executor: Executor,
  ticket: string,
  now: Date,
  options: { forUpdate?: boolean } = {},
): Promise<{ ok: true; ticket: ValidDeviceTicket } | { ok: false; problem: DeviceTicketProblem }> {
  const parsed = parseToken(ticket);
  if (!parsed) return { ok: false, problem: "malformed" };
  const query = executor
    .select({
      id: adminDeviceCodes.id,
      ticketHash: adminDeviceCodes.ticketHash,
      ticketExpiresAt: adminDeviceCodes.ticketExpiresAt,
      admin: { id: admins.id, email: admins.email, displayName: admins.displayName },
    })
    .from(adminDeviceCodes)
    .innerJoin(admins, eq(admins.id, adminDeviceCodes.adminId))
    .where(eq(adminDeviceCodes.id, parsed.id));
  const [row] = options.forUpdate
    ? await query.for("update", { of: adminDeviceCodes })
    : await query;
  // A row without a ticket is a code nobody has entered correctly yet.
  if (!row?.ticketHash || !row.ticketExpiresAt) return { ok: false, problem: "unknown" };
  if (!secretMatches(parsed.secret, row.ticketHash)) return { ok: false, problem: "wrong_secret" };
  if (isExpired(row.ticketExpiresAt, now)) return { ok: false, problem: "expired" };
  return { ok: true, ticket: { id: row.id, admin: row.admin } };
}

/** Deletes a checked ticket's row once its passkey is saved; false when another request did. */
export async function useDeviceTicket(executor: Executor, deviceCodeId: string): Promise<boolean> {
  const rows = await executor
    .delete(adminDeviceCodes)
    .where(eq(adminDeviceCodes.id, deviceCodeId))
    .returning({ id: adminDeviceCodes.id });
  return rows.length === 1;
}
