/**
 * Dual-bucket Jupiter rate-limit strategy.
 *
 * Combines a keyed (Free plan, 1 RPS) and keyless (0.5 RPS) bucket
 * to achieve ~1.5 RPS effective throughput for price polling.
 *
 * Strategy:
 *   - Primary (keyed):   1 RPS — used for ALL calls, priority for execution-path
 *   - Secondary (keyless): 0.5 RPS — fills gaps between keyed ticks (price polling only)
 *   - acquire() tries keyed first, falls back to keyless if keyed is throttled
 *   - acquireKeyed() forces the keyed bucket (for quote/swap/spot — must send API key)
 *
 * The caller receives which bucket was used, so it knows whether to send the API key.
 */

import { RateLimiter } from './limiter.js';

export type BucketKind = 'keyed' | 'keyless';

export interface DualBucketAcquireResult {
  bucket: BucketKind;
}

export interface DualBucketOpts {
  keyedRps: number;     // from JUPITER_PLANS[plan].rps
  keylessRps: number;   // from JUPITER_PLANS.keyless.rps (0.5)
  /** Set to false to disable keyless bucket entirely */
  enableKeyless?: boolean;
}

export class DualBucketLimiter {
  readonly keyed: RateLimiter;
  readonly keyless: RateLimiter;
  private readonly keylessEnabled: boolean;

  constructor(opts: DualBucketOpts) {
    this.keyed = new RateLimiter({
      rps: opts.keyedRps,
      burst: opts.keyedRps,
      name: 'jupiter-keyed',
    });
    this.keyless = new RateLimiter({
      rps: opts.keylessRps,
      burst: Math.max(1, opts.keylessRps),
      name: 'jupiter-keyless',
    });
    this.keylessEnabled = opts.enableKeyless !== false;
  }

  /**
   * Acquire a token from the best available bucket.
   * Tries keyed first (instant check), then keyless.
   * If both are empty, waits on keyed (it refills faster).
   */
  async acquire(): Promise<DualBucketAcquireResult> {
    // Try keyed first (non-blocking)
    if (this.keyed.tryAcquire()) {
      return { bucket: 'keyed' };
    }

    // Try keyless (non-blocking)
    if (this.keylessEnabled && this.keyless.tryAcquire()) {
      return { bucket: 'keyless' };
    }

    // Both empty — wait on keyed (1 RPS refills fastest)
    await this.keyed.acquire();
    return { bucket: 'keyed' };
  }

  /**
   * Force acquisition from the keyed bucket only.
   * Used for execution-path calls (quote, swap, spot confirm)
   * that MUST send the API key.
   */
  async acquireKeyed(): Promise<DualBucketAcquireResult> {
    await this.keyed.acquire();
    return { bucket: 'keyed' };
  }

  /** Combined stats from both buckets */
  stats() {
    return {
      keyed: this.keyed.stats(),
      keyless: this.keylessEnabled ? this.keyless.stats() : null,
      keylessEnabled: this.keylessEnabled,
    };
  }
}
