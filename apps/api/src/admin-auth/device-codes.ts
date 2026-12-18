// E-mail codes that let an admin register a passkey on a new device (ADR-0006, notes #51; table
// admin_device_codes). A code is 6 digits, valid 10 minutes, allows at most 5 comparisons and is
// used once; a correct one is exchanged for a ticket that finishes the enrolment.
//
// Codes are stored as HMAC-SHA-256 keyed with ADMIN_CODE_SECRET: with only a million possible
// codes, a plain hash from a database dump would give the code away in seconds.
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { and, count, eq, gt, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Database } from "../db/database.tokens";
import { adminDeviceCodeFailures, adminDeviceCodes, admins } from "../db/schema";
import type { AdminRecord } from "./enrolment";
import {
  DEVICE_CODE_LIFETIME_MS,
  DEVICE_CODE_LOCKOUT_MS,
  DEVICE_CODE_LOCKOUT_THRESHOLD,
  DEVICE_CODE_LOCKOUT_WINDOW_MS,
  DEVICE_TICKET_LIFETIME_MS,
  MAX_DEVICE_CODE_ATTEMPTS,
  MAX_DEVICE_TICKET_OPTIONS,
  isExpired,
} from "./session-policy";
import { formatToken, generateSecret, parseToken, secretMatches } from "./tokens";
import type { Executor } from "./webauthn-challenges";

const CODE_RANGE = 1_000_000;
const CODE_DIGITS = 6;

/** Why no comparison was made: for the log only. */
export type DeviceCodeProblem =
  "unknown_email" | "none" | "used" | "expired" | "attempts_exhausted";

/** Why a ticket was refused: for the log only. */
export type DeviceTicketProblem = "malformed" | "unknown" | "wrong_secret" | "expired";

export interface DeviceCodeAttempt {
  /** The row: binds the registration challenge. */
  id: string;
  codeHash: Uint8Array;
  /** Comparisons counted so far, this one included. */
  attempts: number;
  admin: AdminRecord;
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

/** New codes are blocked for the admin (lockout); thrown by issueDeviceCode(). */
export class DeviceCodesLockedError extends Error {
  override readonly name = "DeviceCodesLockedError";
}

/** Locks the admin row: issuing a code and recording a wrong guess take turns. */
async function lockAdmin(executor: Executor, adminId: string): Promise<Date | null> {
  // NO KEY UPDATE, as when removing a passkey: it does not block sessions being inserted.
  const [row] = await executor
    .select({ lockedUntil: admins.deviceCodesLockedUntil })
    .from(admins)
    .where(eq(admins.id, adminId))
    .for("no key update");
  return row?.lockedUntil ?? null;
}

/**
 * Stores a new code for the admin, valid 10 minutes. The previous code, with its ticket and its
 * challenges, is deleted in the same transaction: only the newest code works. The admin row is
 * locked first, so two concurrent requests take turns instead of colliding on the unique admin id,
 * and a request never slips in while a lockout is being recorded: throws DeviceCodesLockedError
 * while new codes are blocked.
 */
export async function issueDeviceCode(
  db: Database,
  adminId: string,
  codeHash: Buffer,
  now: Date,
): Promise<{ id: string; expiresAt: Date }> {
  const expiresAt = new Date(now.getTime() + DEVICE_CODE_LIFETIME_MS);
  return db.transaction(async (tx) => {
    // Checked again under the lock: a lockout committed after the caller's first check wins.
    const lockedUntil = await lockAdmin(tx, adminId);
    if (lockedUntil && !isExpired(lockedUntil, now)) throw new DeviceCodesLockedError();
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
 * Counts one comparison against the live code of the admin with this e-mail, atomically: the row is
 * returned only while it is unused, unexpired and below the attempt limit, and the counter grows in
 * the same statement. However many requests arrive at once, at most 5 of them ever get the hash to
 * compare with. Keyed by e-mail, so an unknown address costs the same statement as a known one.
 */
export async function attemptDeviceCode(
  db: Database,
  email: string,
  now: Date,
): Promise<DeviceCodeAttempt | null> {
  const [row] = await db
    .update(adminDeviceCodes)
    .set({ attempts: sql`${adminDeviceCodes.attempts} + 1` })
    .from(admins)
    .where(
      and(
        eq(admins.id, adminDeviceCodes.adminId),
        eq(admins.email, email),
        isNull(adminDeviceCodes.usedAt),
        gt(adminDeviceCodes.expiresAt, now),
        lt(adminDeviceCodes.attempts, MAX_DEVICE_CODE_ATTEMPTS),
      ),
    )
    .returning({
      id: adminDeviceCodes.id,
      codeHash: adminDeviceCodes.codeHash,
      attempts: adminDeviceCodes.attempts,
      adminId: admins.id,
      adminEmail: admins.email,
      adminDisplayName: admins.displayName,
    });
  if (!row) return null;
  return {
    id: row.id,
    codeHash: row.codeHash,
    attempts: row.attempts,
    admin: { id: row.adminId, email: row.adminEmail, displayName: row.adminDisplayName },
  };
}

/**
 * Why attemptDeviceCode() returned nothing, for the log. Always run after a refused attempt, so an
 * unknown address and a known one take the same two statements.
 */
export async function deviceCodeProblem(
  db: Database,
  email: string,
  now: Date,
): Promise<{ problem: DeviceCodeProblem; adminId: string | null }> {
  const [row] = await db
    .select({
      adminId: admins.id,
      usedAt: adminDeviceCodes.usedAt,
      expiresAt: adminDeviceCodes.expiresAt,
      attempts: adminDeviceCodes.attempts,
    })
    .from(admins)
    .leftJoin(adminDeviceCodes, eq(adminDeviceCodes.adminId, admins.id))
    .where(eq(admins.email, email));
  if (!row) return { problem: "unknown_email", adminId: null };
  const problem = (): DeviceCodeProblem => {
    if (!row.expiresAt) return "none";
    if (row.usedAt) return "used";
    if (isExpired(row.expiresAt, now)) return "expired";
    return "attempts_exhausted";
  };
  return { problem: problem(), adminId: row.adminId };
}

/**
 * Uses a correct code up and issues its ticket, valid 10 minutes; null when a concurrent request
 * used the code first.
 */
export async function redeemDeviceCode(
  executor: Executor,
  deviceCodeId: string,
  now: Date,
): Promise<IssuedDeviceTicket | null> {
  const { secret, hash } = generateSecret();
  const expiresAt = new Date(now.getTime() + DEVICE_TICKET_LIFETIME_MS);
  const [row] = await executor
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

/** Deletes the admin's code and its ticket, e.g. on "sign out on all devices". */
export async function deleteDeviceCodes(executor: Executor, adminId: string): Promise<number> {
  const rows = await executor
    .delete(adminDeviceCodes)
    .where(eq(adminDeviceCodes.adminId, adminId))
    .returning({ id: adminDeviceCodes.id });
  return rows.length;
}

// ---------------------------------------------------------------------------------------------
// Lockout across codes (ADR-0006, notes #51)

/**
 * Records one wrong guess of a code. At the 15th within 24 hours, across all codes, new codes for
 * the admin are blocked for 24 hours: replacing a code or letting it expire does not reset the
 * count. Returns the end of the lockout only when this call started it, so the warning e-mail goes
 * out once per lockout. Only guesses that were compared are recorded (the attempt counter is
 * atomic). The admin row is locked first, like when issuing a code, so concurrent recordings never
 * under-count; a lockout that starts also deletes the live code, so it cannot be guessed further.
 */
export async function recordWrongGuess(
  db: Database,
  adminId: string,
  now: Date,
): Promise<Date | null> {
  return db.transaction(async (tx) => {
    // Guesses already compared when a lockout started are not recorded during it, so they cannot
    // shorten the next one.
    const currentLock = await lockAdmin(tx, adminId);
    if (currentLock && !isExpired(currentLock, now)) return null;
    const windowStart = new Date(now.getTime() - DEVICE_CODE_LOCKOUT_WINDOW_MS);
    // Rows that left the window never count again.
    await tx
      .delete(adminDeviceCodeFailures)
      .where(
        and(
          eq(adminDeviceCodeFailures.adminId, adminId),
          lte(adminDeviceCodeFailures.failedAt, windowStart),
        ),
      );
    await tx.insert(adminDeviceCodeFailures).values({ adminId, failedAt: now });
    const [counted] = await tx
      .select({ failures: count() })
      .from(adminDeviceCodeFailures)
      .where(
        and(
          eq(adminDeviceCodeFailures.adminId, adminId),
          gt(adminDeviceCodeFailures.failedAt, windowStart),
        ),
      );
    if ((counted?.failures ?? 0) < DEVICE_CODE_LOCKOUT_THRESHOLD) return null;
    const lockedUntil = new Date(now.getTime() + DEVICE_CODE_LOCKOUT_MS);
    const started = await tx
      .update(admins)
      .set({ deviceCodesLockedUntil: lockedUntil })
      .where(
        and(
          eq(admins.id, adminId),
          or(isNull(admins.deviceCodesLockedUntil), lte(admins.deviceCodesLockedUntil, now)),
        ),
      )
      .returning({ id: admins.id });
    if (started.length !== 1) return null;
    await tx.delete(adminDeviceCodes).where(eq(adminDeviceCodes.adminId, adminId));
    return lockedUntil;
  });
}

/** Until when new codes for the admin are blocked; null when they are not. */
export async function deviceCodesLockedUntil(
  db: Database,
  adminId: string,
  now: Date,
): Promise<Date | null> {
  const [row] = await db
    .select({ lockedUntil: admins.deviceCodesLockedUntil })
    .from(admins)
    .where(eq(admins.id, adminId));
  const lockedUntil = row?.lockedUntil ?? null;
  return lockedUntil && !isExpired(lockedUntil, now) ? lockedUntil : null;
}

/**
 * Counts one request for new registration options against a ticket, atomically: false once the
 * ticket has asked 5 times, or when its row is gone (used, or replaced by a new code). Inside a
 * transaction, the row stays locked until the new challenge is stored.
 */
export async function countTicketOptions(
  executor: Executor,
  deviceCodeId: string,
): Promise<boolean> {
  const rows = await executor
    .update(adminDeviceCodes)
    .set({ ticketOptionsIssued: sql`${adminDeviceCodes.ticketOptionsIssued} + 1` })
    .where(
      and(
        eq(adminDeviceCodes.id, deviceCodeId),
        isNotNull(adminDeviceCodes.ticketHash),
        lt(adminDeviceCodes.ticketOptionsIssued, MAX_DEVICE_TICKET_OPTIONS),
      ),
    )
    .returning({ id: adminDeviceCodes.id });
  return rows.length === 1;
}
