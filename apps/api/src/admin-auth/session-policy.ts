// Lifetimes from ADR-0006, as pure functions of "now" so they are unit-tested without a clock.
// Keep this file free of imports: the database schema (read by drizzle-kit) imports from it.

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** A session lasts 30 days; using it in its second half extends it to 30 days again. */
export const SESSION_LIFETIME_MS = 30 * DAY_MS;

/** A passkey confirmation allows sensitive actions for 10 minutes (step-up). */
export const STEP_UP_WINDOW_MS = 10 * MINUTE_MS;

/** WebAuthn challenges are single-use and valid 5 minutes. */
export const CHALLENGE_LIFETIME_MS = 5 * MINUTE_MS;

/** Enrolment links from the CLI are valid 24 hours. */
export const ENROLMENT_TOKEN_LIFETIME_MS = DAY_MS;

/** E-mail codes for a new device are valid 10 minutes (ADR-0006). */
export const DEVICE_CODE_LIFETIME_MS = 10 * MINUTE_MS;

/** An e-mail code allows at most this many comparisons. */
export const MAX_DEVICE_CODE_ATTEMPTS = 5;

/** The ticket a correct code is exchanged for finishes the enrolment within 10 minutes. */
export const DEVICE_TICKET_LIFETIME_MS = 10 * MINUTE_MS;

/** New registration options a ticket may ask for (device-code/options); they never extend it. */
export const MAX_DEVICE_TICKET_OPTIONS = 5;

/**
 * This many wrong guesses within the window, across all codes, block new codes (ADR-0006, #51): as
 * many as 3 codes whose 5 attempts ran out.
 */
export const DEVICE_CODE_LOCKOUT_THRESHOLD = 15;
export const DEVICE_CODE_LOCKOUT_WINDOW_MS = DAY_MS;
/** How long new codes stay blocked. */
export const DEVICE_CODE_LOCKOUT_MS = DAY_MS;

/** `last_used_at` is written at most this often, so reading a session is not a write every time. */
export const LAST_USED_RESOLUTION_MS = MINUTE_MS;

export function sessionExpiry(now: Date): Date {
  return new Date(now.getTime() + SESSION_LIFETIME_MS);
}

export function isExpired(expiresAt: Date, now: Date): boolean {
  return expiresAt.getTime() <= now.getTime();
}

/**
 * The new expiry when a session is used in the second half of its lifetime, otherwise null (no
 * change). An expired session is never extended.
 */
export function extendedExpiry(expiresAt: Date, now: Date): Date | null {
  const remaining = expiresAt.getTime() - now.getTime();
  if (remaining <= 0 || remaining > SESSION_LIFETIME_MS / 2) return null;
  return sessionExpiry(now);
}

/** Until when the last passkey confirmation allows sensitive actions; null without one. */
export function stepUpValidUntil(stepUpAt: Date | null): Date | null {
  return stepUpAt ? new Date(stepUpAt.getTime() + STEP_UP_WINDOW_MS) : null;
}

export function hasRecentStepUp(stepUpAt: Date | null, now: Date): boolean {
  const validUntil = stepUpValidUntil(stepUpAt);
  return validUntil !== null && !isExpired(validUntil, now);
}
