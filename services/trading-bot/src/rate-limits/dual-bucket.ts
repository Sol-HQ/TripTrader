/**
 * Dual-bucket Jupiter rate-limit strategy — KNIGHT1 + KNIGHT2.
 *
 * Two independent Jupiter API keys, each with its own token bucket:
 *
 *   KNIGHT1 — full-access Jupiter key (trade + data fallback). 1 RPS free.
 *   KNIGHT2 — DATA-ONLY Jupiter key. 1 RPS free. Never used for swap/tx.
 *
 * The acquire() call alternates between buckets, so with both keys at
 * 1 RPS the effective data-poll throughput is ~2 RPS. If only one key
 * is present, all acquisitions go to the available bucket.
 *
 * Callers receive `{ bucket: 'knight1' | 'knight2' }` so they know which
 * API key header to send. Transaction-path callers MUST use
 * `acquireKnight1()` — `acquireKnight2()` is DATA-ONLY by contract.
 *
 * Legacy compat: the old bucket names `keyed` / `keyless` remain as
 * type aliases so existing call sites continue to compile while they
 * migrate to the KNIGHT naming.
 */

import { RateLimiter } from './limiter.js';

export type BucketKind = 'knight1' | 'knight2';
/** @deprecated use BucketKind ('knight1' | 'knight2') instead. */
export type LegacyBucketKind = 'keyed' | 'keyless';

export interface DualBucketAcquireResult {
  bucket: BucketKind;
}

export interface DualBucketOpts {
  knight1Rps: number;              // trading key RPS (plan-driven)
  knight2Rps: number;              // data-only key RPS (plan-driven)
  /** Disable KNIGHT2 bucket entirely (e.g. key not configured). */
  enableKnight2?: boolean;
}

export class DualBucketLimiter {
  readonly knight1: RateLimiter;
  readonly knight2: RateLimiter;
  private readonly knight2Enabled: boolean;
  private alternate = 0;

  constructor(opts: DualBucketOpts) {
    this.knight1 = new RateLimiter({
      rps: opts.knight1Rps,
      burst: opts.knight1Rps,
      name: 'jupiter-knight1',
    });
    this.knight2 = new RateLimiter({
      rps: opts.knight2Rps,
      burst: Math.max(1, opts.knight2Rps),
      name: 'jupiter-knight2',
    });
    this.knight2Enabled = opts.enableKnight2 !== false;
  }

  /**
   * Acquire a token for a DATA call. Alternates KNIGHT1 and KNIGHT2
   * to spread load evenly and maximize effective RPS. Falls through
   * to whichever bucket has capacity if the preferred one is empty.
   *
   * Fairness note: when both buckets are empty and we must block, we
   * wait on whichever bucket was preferred for this call. Without that,
   * all blocking falls on KNIGHT1 and KNIGHT2 underuses its quota at
   * saturation.
   */
  async acquire(): Promise<DualBucketAcquireResult> {
    const tryOrder: BucketKind[] =
      this.alternate++ % 2 === 0
        ? ['knight1', 'knight2']
        : ['knight2', 'knight1'];

    for (const label of tryOrder) {
      if (label === 'knight2' && !this.knight2Enabled) continue;
      const bucket = label === 'knight1' ? this.knight1 : this.knight2;
      if (bucket.tryAcquire()) return { bucket: label };
    }

    // Both empty — wait on the preferred-this-round bucket so blocking
    // load is balanced across buckets over time.
    const preferred = tryOrder.find(
      (b) => b === 'knight1' || this.knight2Enabled,
    ) ?? 'knight1';
    const bucket = preferred === 'knight1' ? this.knight1 : this.knight2;
    await bucket.acquire();
    return { bucket: preferred };
  }

  /**
   * Force acquisition from the KNIGHT1 bucket. MANDATORY for
   * transaction-path calls (swap/v2/order with taker, swap/v2/execute).
   * The guard in apps/ops-console/lib/jupiter/keys.ts enforces the
   * matching API-key policy at the HTTP header layer.
   */
  async acquireKnight1(): Promise<DualBucketAcquireResult> {
    await this.knight1.acquire();
    return { bucket: 'knight1' };
  }

  /**
   * Force acquisition from the KNIGHT2 bucket. DATA-ONLY. Callers
   * must guarantee they are not issuing a transaction request under
   * this bucket.
   */
  async acquireKnight2(): Promise<DualBucketAcquireResult> {
    if (!this.knight2Enabled) return this.acquireKnight1();
    await this.knight2.acquire();
    return { bucket: 'knight2' };
  }

  /** Combined stats from both buckets. */
  stats() {
    return {
      knight1: this.knight1.stats(),
      knight2: this.knight2Enabled ? this.knight2.stats() : null,
      knight2Enabled: this.knight2Enabled,
    };
  }
}
