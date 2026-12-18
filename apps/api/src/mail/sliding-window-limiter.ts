// A sliding-window counter for outgoing mail (ADR-0006, notes #51). In the memory of the API
// process, like the throttler: correct while there is one API instance (ADR-0008 needs a shared
// store first).
//
// A slot is taken before a message is sent and given back when sending fails, so only messages that
// were actually sent count, and concurrent sends can never overshoot the limit.

export interface WindowLimit {
  /** Messages allowed per window. */
  limit: number;
  windowMs: number;
}

/** Gives a taken slot back: the message was not sent. Calling it twice has no further effect. */
export type ReleaseSlot = () => void;

export class SlidingWindowLimiter {
  /** Per key, the times of the slots taken within the window, oldest first. */
  private readonly slots = new Map<string, number[]>();

  constructor(private readonly window: WindowLimit) {}

  /** Takes a slot for `key`; null when the window is full. */
  tryTake(key: string, now: Date): ReleaseSlot | null {
    if (this.count(key, now) >= this.window.limit) return null;
    return this.take(key, now);
  }

  /** Takes a slot even when the window is full: for messages that must never be dropped. */
  takeAlways(key: string, now: Date): ReleaseSlot {
    this.count(key, now);
    return this.take(key, now);
  }

  /** Slots taken for `key` within the window; forgets the older ones. */
  count(key: string, now: Date): number {
    const times = this.slots.get(key);
    if (!times) return 0;
    const windowStart = now.getTime() - this.window.windowMs;
    const live = times.filter((time) => time > windowStart);
    if (live.length === 0) this.slots.delete(key);
    else this.slots.set(key, live);
    return live.length;
  }

  private take(key: string, now: Date): ReleaseSlot {
    const time = now.getTime();
    const times = this.slots.get(key) ?? [];
    times.push(time);
    this.slots.set(key, times);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = this.slots.get(key);
      const index = current?.indexOf(time) ?? -1;
      if (!current || index === -1) return;
      current.splice(index, 1);
      if (current.length === 0) this.slots.delete(key);
    };
  }
}
