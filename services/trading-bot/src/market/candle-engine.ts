import type { NormalizedTradeEvent, Candle1s } from '../types.js';

/**
 * Floor a timestamp to its 1-second bucket boundary.
 */
export function bucketStartMs(timestampMs: number): number {
  return Math.floor(timestampMs / 1_000) * 1_000;
}

/**
 * In-memory candle engine.
 * Maintains a ring buffer of 1-second candles per token.
 * Candles are built from normalized trade events in real time.
 *
 * Design per skill 03:
 * - open = first trade in bucket, close = last trade
 * - high = max, low = min
 * - volume = sum, trade_count = count
 * - Carry-forward for empty seconds (synthetic=true)
 */
export class CandleEngine {
  /** Map<tokenMint, Map<bucketStartMs, Candle1s>> */
  private candles = new Map<string, Map<number, Candle1s>>();
  private maxBucketsPerToken: number;

  constructor(maxBucketsPerToken = 3600) {
    // Default: keep ~1 hour of 1s candles in memory per token
    this.maxBucketsPerToken = maxBucketsPerToken;
  }

  /**
   * Ingest a trade event and update the corresponding 1-second candle.
   * Skips events with price <= 0 (bad data from upstream).
   */
  ingest(event: NormalizedTradeEvent): Candle1s | null {
    if (!event.price || event.price <= 0) return null;

    const bucket = bucketStartMs(event.receivedAtMs);
    const mint = event.tokenMint;

    if (!this.candles.has(mint)) {
      this.candles.set(mint, new Map());
    }

    const mintCandles = this.candles.get(mint)!;
    const existing = mintCandles.get(bucket);

    if (existing) {
      // Update existing candle
      existing.high = Math.max(existing.high, event.price);
      existing.low = Math.min(existing.low, event.price);
      existing.close = event.price;
      existing.volumeBase += event.baseSize;
      existing.volumeQuote += event.quoteSize;
      existing.tradeCount++;
      return existing;
    }

    // New candle for this bucket
    const candle: Candle1s = {
      tokenMint: mint,
      bucketStartMs: bucket,
      open: event.price,
      high: event.price,
      low: event.price,
      close: event.price,
      volumeBase: event.baseSize,
      volumeQuote: event.quoteSize,
      tradeCount: 1,
      synthetic: false,
    };

    mintCandles.set(bucket, candle);
    this.evictOld(mint);
    return candle;
  }

  /**
   * Get the latest candle for a token, or null if none.
   */
  getLatest(tokenMint: string): Candle1s | null {
    const mintCandles = this.candles.get(tokenMint);
    if (!mintCandles || mintCandles.size === 0) return null;

    let latest: Candle1s | null = null;
    for (const candle of mintCandles.values()) {
      if (!latest || candle.bucketStartMs > latest.bucketStartMs) {
        latest = candle;
      }
    }
    return latest;
  }

  /**
   * Get the last N candles for a token, ordered oldest-first.
   */
  getRecent(tokenMint: string, count: number): Candle1s[] {
    const mintCandles = this.candles.get(tokenMint);
    if (!mintCandles) return [];

    const sorted = Array.from(mintCandles.values()).sort(
      (a, b) => a.bucketStartMs - b.bucketStartMs,
    );

    return sorted.slice(-count);
  }

  /**
   * Drain all candles from all tokens for flush to Supabase.
   * Returns a flat array. Does NOT clear the in-memory state —
   * we want to keep building on current candles while also persisting.
   */
  drainForFlush(): Candle1s[] {
    const all: Candle1s[] = [];
    for (const mintCandles of this.candles.values()) {
      for (const candle of mintCandles.values()) {
        all.push({ ...candle }); // shallow copy
      }
    }
    return all;
  }

  /**
   * Evict oldest candles beyond the ring buffer limit.
   */
  private evictOld(tokenMint: string): void {
    const mintCandles = this.candles.get(tokenMint);
    if (!mintCandles || mintCandles.size <= this.maxBucketsPerToken) return;

    const sortedKeys = Array.from(mintCandles.keys()).sort((a, b) => a - b);
    const excess = sortedKeys.length - this.maxBucketsPerToken;
    for (let i = 0; i < excess; i++) {
      mintCandles.delete(sortedKeys[i]);
    }
  }
}
