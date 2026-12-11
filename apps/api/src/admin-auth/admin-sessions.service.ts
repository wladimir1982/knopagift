// Admin sessions (ADR-0006, sessions): 30 days, sliding, revocable at once.
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, lte } from "drizzle-orm";
import { DATABASE, type Database } from "../db/database.tokens";
import { adminSessions } from "../db/schema";
import type { AdminSession } from "./admin-session";
import {
  LAST_USED_RESOLUTION_MS,
  extendedExpiry,
  isExpired,
  sessionExpiry,
} from "./session-policy";
import { formatToken, generateSecret, parseToken, secretMatches } from "./tokens";
import type { Executor } from "./webauthn-challenges";

export interface NewSession {
  /** Goes into the cookie and nowhere else. */
  token: string;
  session: AdminSession;
}

export interface AuthenticatedSession {
  session: AdminSession;
  /** Set when the session was extended: the cookie must be set again with the new expiry. */
  extendedTo: Date | null;
}

@Injectable()
export class AdminSessionsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * A new session after a passkey confirmation (sign-in or enrolment), so it starts with a fresh
   * step-up. Always a new row: an existing session is never reused (no session fixation).
   */
  async create(
    executor: Executor,
    adminId: string,
    userAgent: string | null,
    now: Date,
  ): Promise<NewSession> {
    const { secret, hash } = generateSecret();
    const expiresAt = sessionExpiry(now);
    // Expired sessions of this admin are of no use to anyone; clear them while we are here.
    await executor
      .delete(adminSessions)
      .where(and(eq(adminSessions.adminId, adminId), lte(adminSessions.expiresAt, now)));
    const [row] = await executor
      .insert(adminSessions)
      .values({
        adminId,
        secretHash: hash,
        expiresAt,
        lastUsedAt: now,
        stepUpAt: now,
        userAgent,
      })
      .returning({ id: adminSessions.id });
    if (!row) throw new Error("Inserting a session returned no row");
    return {
      token: formatToken(row.id, secret),
      session: { id: row.id, adminId, expiresAt, stepUpAt: now },
    };
  }

  /**
   * The session a cookie token belongs to, or null when the token is malformed, unknown, tampered
   * with or expired (an expired row is deleted). Extends the session in its second half.
   */
  async authenticate(token: string, now: Date): Promise<AuthenticatedSession | null> {
    const parsed = parseToken(token);
    if (!parsed) return null;
    const [row] = await this.db.select().from(adminSessions).where(eq(adminSessions.id, parsed.id));
    if (!row || !secretMatches(parsed.secret, row.secretHash)) return null;
    if (isExpired(row.expiresAt, now)) {
      await this.db.delete(adminSessions).where(eq(adminSessions.id, row.id));
      return null;
    }

    const extendedTo = extendedExpiry(row.expiresAt, now);
    if (extendedTo) {
      await this.db
        .update(adminSessions)
        .set({ expiresAt: extendedTo, lastUsedAt: now })
        .where(eq(adminSessions.id, row.id));
    } else if (now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_RESOLUTION_MS) {
      await this.db
        .update(adminSessions)
        .set({ lastUsedAt: now })
        .where(eq(adminSessions.id, row.id));
    }

    return {
      session: {
        id: row.id,
        adminId: row.adminId,
        expiresAt: extendedTo ?? row.expiresAt,
        stepUpAt: row.stepUpAt,
      },
      extendedTo,
    };
  }

  /** Deletes the session a token belongs to, if the token is genuine; used by sign-in to rotate. */
  async revokeToken(executor: Executor, token: string): Promise<void> {
    const parsed = parseToken(token);
    if (!parsed) return;
    const [row] = await executor
      .select({ secretHash: adminSessions.secretHash })
      .from(adminSessions)
      .where(eq(adminSessions.id, parsed.id));
    if (row && secretMatches(parsed.secret, row.secretHash)) {
      await executor.delete(adminSessions).where(eq(adminSessions.id, parsed.id));
    }
  }

  async revoke(sessionId: string): Promise<void> {
    await this.db.delete(adminSessions).where(eq(adminSessions.id, sessionId));
  }

  /** Signs the admin out on every device; returns how many sessions ended. */
  async revokeAll(adminId: string): Promise<number> {
    const rows = await this.db
      .delete(adminSessions)
      .where(eq(adminSessions.adminId, adminId))
      .returning({ id: adminSessions.id });
    return rows.length;
  }

  async recordStepUp(sessionId: string, now: Date): Promise<void> {
    await this.db
      .update(adminSessions)
      .set({ stepUpAt: now })
      .where(eq(adminSessions.id, sessionId));
  }
}
