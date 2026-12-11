// Configuration of the admin auth module, from ApiConfig (src/config.ts).

export const ADMIN_AUTH_OPTIONS = Symbol("ADMIN_AUTH_OPTIONS");

export interface RateLimit {
  /** Requests allowed per window, per endpoint. */
  limit: number;
  /** Window length in milliseconds; a client over the limit waits this long. */
  ttlMs: number;
}

export interface AdminAuthRateLimits {
  /** Per client IP address (IPv6: per /64 subnet, the throttler's default). */
  ip: RateLimit;
  /** Per account: the admin, the passkey that answers, or the enrolment link. */
  account: RateLimit;
}

export interface AdminAuthOptions {
  /** Origins of the admin app: the Origin allowlist and the expected WebAuthn origins. */
  origins: string[];
  /** WebAuthn relying party id. */
  rpId: string;
  rateLimits: AdminAuthRateLimits;
}

/** Shown by the browser and the password manager when a passkey is created. */
export const RP_NAME = "KnopaGift Admin";

const TEN_MINUTES_MS = 10 * 60_000;

/**
 * A sign-in is two requests (options, verify). Generous enough for two admins on one shared network
 * (a fair), tight enough that guessing is pointless; WebAuthn cannot be brute-forced anyway, so the
 * limits mainly stop abuse of the database and the logs.
 */
export const DEFAULT_RATE_LIMITS: AdminAuthRateLimits = {
  ip: { limit: 30, ttlMs: TEN_MINUTES_MS },
  account: { limit: 10, ttlMs: TEN_MINUTES_MS },
};
