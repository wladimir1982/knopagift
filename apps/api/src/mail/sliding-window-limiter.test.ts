import { describe, expect, it } from "vitest";
import { SlidingWindowLimiter } from "./sliding-window-limiter";

const MINUTE_MS = 60_000;
const start = new Date("2026-12-18T10:00:00Z");

function at(minutes: number): Date {
  return new Date(start.getTime() + minutes * MINUTE_MS);
}

describe("SlidingWindowLimiter", () => {
  it("allows the limit per key within the window, then refuses", () => {
    const limiter = new SlidingWindowLimiter({ limit: 3, windowMs: 15 * MINUTE_MS });
    expect(limiter.tryTake("a", at(0))).not.toBeNull();
    expect(limiter.tryTake("a", at(1))).not.toBeNull();
    expect(limiter.tryTake("a", at(2))).not.toBeNull();
    expect(limiter.tryTake("a", at(3))).toBeNull();
    // Another key has its own window.
    expect(limiter.tryTake("b", at(3))).not.toBeNull();
  });

  it("frees a slot once it leaves the window", () => {
    const limiter = new SlidingWindowLimiter({ limit: 2, windowMs: 15 * MINUTE_MS });
    limiter.tryTake("a", at(0));
    limiter.tryTake("a", at(5));
    expect(limiter.tryTake("a", at(14))).toBeNull();
    expect(limiter.tryTake("a", at(15))).not.toBeNull();
    expect(limiter.count("a", at(15))).toBe(2);
    expect(limiter.count("a", at(100))).toBe(0);
  });

  it("gives a slot back when the message was not sent, once", () => {
    const limiter = new SlidingWindowLimiter({ limit: 2, windowMs: MINUTE_MS });
    const first = limiter.tryTake("a", at(0));
    limiter.tryTake("a", at(0));
    expect(limiter.tryTake("a", at(0))).toBeNull();
    first?.();
    first?.();
    expect(limiter.count("a", at(0))).toBe(1);
    expect(limiter.tryTake("a", at(0))).not.toBeNull();
    expect(limiter.tryTake("a", at(0))).toBeNull();
  });

  it("takes a slot over the limit only when asked to, and counts it", () => {
    const limiter = new SlidingWindowLimiter({ limit: 1, windowMs: MINUTE_MS });
    limiter.tryTake("a", at(0));
    const forced = limiter.takeAlways("a", at(0));
    expect(limiter.count("a", at(0))).toBe(2);
    forced();
    expect(limiter.count("a", at(0))).toBe(1);
  });
});
