// Outstanding WebAuthn challenges (table admin_webauthn_challenges, ADR-0006 notes).
import type { AdminChallengePurpose } from "@knopagift/contracts";
import { eq, lte } from "drizzle-orm";
import type { Database, Transaction } from "../db/database.tokens";
import { adminWebauthnChallenges } from "../db/schema";
import { CHALLENGE_LIFETIME_MS, isExpired } from "./session-policy";

export type Executor = Database | Transaction;

export interface ChallengeBinding {
  purpose: AdminChallengePurpose;
  adminId?: string;
  sessionId?: string;
  enrolmentTokenId?: string;
  deviceCodeId?: string;
}

export interface StoredChallenge {
  challenge: string;
  purpose: AdminChallengePurpose;
  adminId: string | null;
  sessionId: string | null;
  enrolmentTokenId: string | null;
  deviceCodeId: string | null;
}

/** Stores a challenge that SimpleWebAuthn generated, valid 5 minutes. Expired ones are purged. */
export async function storeChallenge(
  db: Executor,
  challenge: string,
  binding: ChallengeBinding,
  now: Date,
): Promise<void> {
  await db.delete(adminWebauthnChallenges).where(lte(adminWebauthnChallenges.expiresAt, now));
  await db.insert(adminWebauthnChallenges).values({
    challenge,
    purpose: binding.purpose,
    adminId: binding.adminId ?? null,
    sessionId: binding.sessionId ?? null,
    enrolmentTokenId: binding.enrolmentTokenId ?? null,
    deviceCodeId: binding.deviceCodeId ?? null,
    expiresAt: new Date(now.getTime() + CHALLENGE_LIFETIME_MS),
  });
}

/**
 * Takes a challenge out of the store: it is deleted whatever happens next, so it can never verify
 * twice. Returns it only when it was issued for `binding` (purpose, admin, session, enrolment
 * token, device code) and has not expired. Call it outside a transaction, so a failed verification cannot roll the
 * deletion back.
 */
export async function consumeChallenge(
  db: Database,
  challenge: string,
  binding: ChallengeBinding,
  now: Date,
): Promise<StoredChallenge | null> {
  const [row] = await db
    .delete(adminWebauthnChallenges)
    .where(eq(adminWebauthnChallenges.challenge, challenge))
    .returning();
  if (!row || isExpired(row.expiresAt, now)) return null;
  const matches =
    row.purpose === binding.purpose &&
    row.adminId === (binding.adminId ?? null) &&
    row.sessionId === (binding.sessionId ?? null) &&
    row.enrolmentTokenId === (binding.enrolmentTokenId ?? null) &&
    row.deviceCodeId === (binding.deviceCodeId ?? null);
  return matches
    ? {
        challenge: row.challenge,
        purpose: row.purpose,
        adminId: row.adminId,
        sessionId: row.sessionId,
        enrolmentTokenId: row.enrolmentTokenId,
        deviceCodeId: row.deviceCodeId,
      }
    : null;
}

/** Deletes every outstanding challenge of a device code: a new one replaces them. */
export async function deleteDeviceCodeChallenges(
  executor: Executor,
  deviceCodeId: string,
): Promise<void> {
  await executor
    .delete(adminWebauthnChallenges)
    .where(eq(adminWebauthnChallenges.deviceCodeId, deviceCodeId));
}
