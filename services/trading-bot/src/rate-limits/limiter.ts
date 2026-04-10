/**
 * Token-bucket rate limiter.
 *
 * Usage:
 *   const limiter = new RateLimiter({ rps: 10, burst: 15 });
 *   await limiter.acquire(); // blocks until a token is available
 *
 * Each call to acquire() consumes one token. Tokens refill at `rps` per second.
 * Burst allows short spikes up to `burst` tokens above the per-second rate.
 * If the bucket is empty, acquire() waits until a token is available — it never rejects.
 */

export interface RateLimiterOpts {
  /** Sustained requests per second */
  rps: number;
  /** Max burst size (defaults to rps) */
  burst?: number;
  /** Human-readable name for logging */
  name?: string;
}

export class RateLimiter {
  private tokens: number;
  private readonly maxTokens: number;
  private readonly refillRate: number; // tokens per ms
  private lastRefill: number;
  private queue: Array<() => void> = [];
  readonly name: string;

  /** Total calls that had to wait */
  throttledCount = 0;
  /** Total calls served immediately */
  passedCount = 0;

  constructor(opts: RateLimiterOpts) {
    this.maxTokens = opts.burst ?? opts.rps;
    this.tokens = this.maxTokens;
    this.refillRate = opts.rps / 1_000; // tokens per ms
    this.lastRefill = Date.now();
    this.name = opts.name ?? 'limiter';
  }

  /** Acquire a token. Resolves immediately if available, else waits. */
  acquire(): Promise<void> {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      this.passedCount++;
      return Promise.resolve();
    }
    // No token available — queue the caller
    this.throttledCount++;
    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
      // Schedule drain after enough time for 1 token
      const waitMs = Math.ceil(1 / this.refillRate);
      setTimeout(() => this.drainQueue(), waitMs);
    });
  }

  /** Try to acquire without waiting. Returns false if no token. */
  tryAcquire(): boolean {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      this.passedCount++;
      return true;
    }
    return false;
  }

  private refill() {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    if (elapsed <= 0) return;
    this.tokens = Math.min(this.maxTokens, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;
  }

  private drainQueue() {
    this.refill();
    while (this.queue.length > 0 && this.tokens >= 1) {
      this.tokens -= 1;
      const resolve = this.queue.shift()!;
      resolve();
    }
    // If queue still has waiters, schedule another drain
    if (this.queue.length > 0) {
      const waitMs = Math.ceil(1 / this.refillRate);
      setTimeout(() => this.drainQueue(), waitMs);
    }
  }

  /** Current stats for observability */
  stats() {
    this.refill();
    return {
      name: this.name,
      tokensAvailable: Math.floor(this.tokens),
      maxTokens: this.maxTokens,
      queueDepth: this.queue.length,
      throttledCount: this.throttledCount,
      passedCount: this.passedCount,
    };
  }
}
