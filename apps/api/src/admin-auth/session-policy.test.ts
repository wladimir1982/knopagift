import { describe, expect, it } from "vitest";
import {
  SESSION_LIFETIME_MS,
  STEP_UP_WINDOW_MS,
  extendedExpiry,
  hasRecentStepUp,
  isExpired,
  sessionExpiry,
  stepUpValidUntil,
} from "./session-policy";

const now = new Date("2026-12-11T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function later(ms: number): Date {
  return new Date(now.getTime() + ms);
}

describe("session lifetime", () => {
  it("lasts 30 days", () => {
    expect(SESSION_LIFETIME_MS).toBe(30 * DAY_MS);
    expect(sessionExpiry(now)).toEqual(later(30 * DAY_MS));
  });

  it("is expired from its expiry on", () => {
    expect(isExpired(later(1), now)).toBe(false);
    expect(isExpired(now, now)).toBe(true);
    expect(isExpired(later(-1), now)).toBe(true);
  });

  it("is not extended in its first half", () => {
    expect(extendedExpiry(later(30 * DAY_MS), now)).toBeNull();
    expect(extendedExpiry(later(15 * DAY_MS + 1), now)).toBeNull();
  });

  it("is extended to 30 days from now in its second half", () => {
    expect(extendedExpiry(later(15 * DAY_MS), now)).toEqual(later(30 * DAY_MS));
    expect(extendedExpiry(later(1), now)).toEqual(later(30 * DAY_MS));
  });

  it("is never extended once expired", () => {
    expect(extendedExpiry(now, now)).toBeNull();
    expect(extendedExpiry(later(-DAY_MS), now)).toBeNull();
  });
});

describe("step-up", () => {
  it("is valid for 10 minutes after a passkey confirmation", () => {
    expect(STEP_UP_WINDOW_MS).toBe(10 * 60 * 1000);
    expect(stepUpValidUntil(now)).toEqual(later(STEP_UP_WINDOW_MS));
    expect(hasRecentStepUp(now, later(STEP_UP_WINDOW_MS - 1))).toBe(true);
    expect(hasRecentStepUp(now, later(STEP_UP_WINDOW_MS))).toBe(false);
  });

  it("is missing without a confirmation", () => {
    expect(stepUpValidUntil(null)).toBeNull();
    expect(hasRecentStepUp(null, now)).toBe(false);
  });
});
