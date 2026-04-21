/**
 * ClockSource implementations.
 *
 * RealtimeClock  — production. Wraps Date.now() + setInterval.
 * TestClock      — deterministic. Test code calls .advance(ms).
 *
 * ReplayClock (driven by external tick pump for backtests) is deferred to
 * a future session where backtesting lands on the roadmap; the shape is
 * documented in docs/proposals/MASTER-CLOCK.md §2.2.
 */

import type { ClockSource } from './types';

/**
 * Production clock. Reads the OS wall clock; assumes NTP-synced host.
 * Subscribers receive ticks at the interval they specify; the scheduler
 * cleans up on unsubscribe to prevent leaks.
 */
export class RealtimeClock implements ClockSource {
  nowMs(): number {
    return Date.now();
  }

  nowDate(): Date {
    return new Date();
  }

  subscribe(intervalMs: number, fn: (now: number) => void): () => void {
    const id = setInterval(() => fn(Date.now()), intervalMs);
    return () => clearInterval(id);
  }
}

/**
 * Deterministic clock for unit tests. Time only advances when the test
 * explicitly calls `.advance(ms)`. Subscribers are fired synchronously
 * on each advance if their interval has elapsed since last fire.
 *
 * Example:
 *   const clk = new TestClock(1_700_000_000_000);
 *   clk.subscribe(1_000, (now) => log(now));
 *   clk.advance(5_000); // fires subscriber 5 times
 */
export class TestClock implements ClockSource {
  private current: number;
  private subs: Array<{
    intervalMs: number;
    fn: (now: number) => void;
    lastFiredAt: number;
  }> = [];

  constructor(initialMs: number = 0) {
    this.current = initialMs;
  }

  nowMs(): number {
    return this.current;
  }

  nowDate(): Date {
    return new Date(this.current);
  }

  subscribe(intervalMs: number, fn: (now: number) => void): () => void {
    const entry = { intervalMs, fn, lastFiredAt: this.current };
    this.subs.push(entry);
    return () => {
      this.subs = this.subs.filter((s) => s !== entry);
    };
  }

  /**
   * Advance the clock by `ms` milliseconds. Fires each subscriber as
   * many times as its interval fits in the advance window.
   */
  advance(ms: number): void {
    if (ms <= 0) return;
    const target = this.current + ms;
    while (this.current < target) {
      const nextFireAt = Math.min(
        target,
        ...this.subs.map((s) => s.lastFiredAt + s.intervalMs),
      );
      this.current = nextFireAt;
      for (const s of this.subs) {
        if (this.current - s.lastFiredAt >= s.intervalMs) {
          s.fn(this.current);
          s.lastFiredAt = this.current;
        }
      }
    }
    this.current = target;
  }

  /**
   * Set an absolute time. Does NOT fire subscribers — useful for resetting
   * the clock between tests.
   */
  setTo(ms: number): void {
    this.current = ms;
    for (const s of this.subs) s.lastFiredAt = ms;
  }
}
