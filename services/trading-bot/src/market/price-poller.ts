/**
 * Price polling loops for Birdeye OHLCV and Jupiter spot price.
 *
 * Both loops respect rate-limiters and credit trackers.
 * Each loop runs on an independent setInterval and can be stopped cleanly.
 */

import type { RateLimitManager } from '../rate-limits/index.js';
import type { BotConfig, NormalizedTradeEvent } from '../types.js';

// ── Birdeye OHLCV ──────────────────────────────────────────────

interface BirdeyeOhlcvBar {
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  unixTime: number;
}

interface BirdeyeOhlcvResponse {
  success: boolean;
  data?: { items?: BirdeyeOhlcvBar[] };
}

/**
 * Fetch the latest 1-minute OHLCV bar for a token from Birdeye.
 * Returns null on failure (network, quota, etc.) — never throws.
 */
async function fetchBirdeyeOhlcv(
  tokenMint: string,
  apiKey: string,
  rl: RateLimitManager,
): Promise<BirdeyeOhlcvBar | null> {
  await rl.birdeyeApi.acquire();
  rl.birdeyeCredits.record(2); // ~2 CU per OHLCV request

  const now = Math.floor(Date.now() / 1000);
  const url = `https://public-api.birdeye.so/defi/ohlcv?address=${encodeURIComponent(tokenMint)}&type=1m&time_from=${now - 120}&time_to=${now}`;

  try {
    const res = await fetch(url, {
      headers: {
        'X-API-KEY': apiKey,
        'x-chain': 'solana',
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      if (res.status === 429) {
        console.warn('[birdeye] Rate-limited by server (429)');
      } else {
        console.warn(`[birdeye] HTTP ${res.status} for ${tokenMint}`);
      }
      return null;
    }

    const json = (await res.json()) as BirdeyeOhlcvResponse;
    if (!json.success || !json.data?.items?.length) return null;

    return json.data.items[json.data.items.length - 1]; // latest bar
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[birdeye] Fetch error: ${msg}`);
    return null;
  }
}

// ── Jupiter Price ──────────────────────────────────────────────

interface JupiterPriceResponse {
  data?: Record<string, { id: string; price: string }>;
}

/**
 * Fetch spot prices for one or more tokens from Jupiter Price API v2.
 * Returns a map of tokenMint → price (number). Absent = unavailable.
 */
async function fetchJupiterPrices(
  tokenMints: string[],
  rl: RateLimitManager,
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (tokenMints.length === 0) return result;

  await rl.jupiterApi.acquire();

  const ids = tokenMints.map(encodeURIComponent).join(',');
  const url = `https://api.jup.ag/price/v2?ids=${ids}`;

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      if (res.status === 429) {
        console.warn('[jupiter] Rate-limited by server (429)');
      }
      return result;
    }

    const json = (await res.json()) as JupiterPriceResponse;
    if (!json.data) return result;

    for (const [mint, entry] of Object.entries(json.data)) {
      const price = parseFloat(entry.price);
      if (!isNaN(price) && price > 0) {
        result.set(mint, price);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[jupiter] Price fetch error: ${msg}`);
  }

  return result;
}

// ── Polling controller ─────────────────────────────────────────

export interface PricePollerOpts {
  config: BotConfig;
  rateLimits: RateLimitManager;
  tokenMints: string[];
  birdeyePollMs: number;
  jupiterPollMs: number;
  /** Called when we get a fresh price — feeds the candle engine */
  onPriceUpdate: (event: NormalizedTradeEvent) => void;
}

export class PricePoller {
  private birdeyeTimer: ReturnType<typeof setInterval> | null = null;
  private jupiterTimer: ReturnType<typeof setInterval> | null = null;
  private opts: PricePollerOpts;

  constructor(opts: PricePollerOpts) {
    this.opts = opts;
  }

  start(): void {
    const { config, rateLimits, tokenMints, birdeyePollMs, jupiterPollMs, onPriceUpdate } = this.opts;

    if (tokenMints.length === 0) {
      console.log('[price-poller] No tokens to poll — skipping');
      return;
    }

    // ── Birdeye OHLCV loop ──
    console.log(`[price-poller] Birdeye OHLCV polling every ${birdeyePollMs / 1000}s for ${tokenMints.length} token(s)`);
    this.birdeyeTimer = setInterval(() => {
      for (const mint of tokenMints) {
        void fetchBirdeyeOhlcv(mint, config.birdeyeApiKey, rateLimits).then((bar) => {
          if (!bar) return;
          onPriceUpdate({
            source: 'birdeye-ohlcv',
            tokenMint: mint,
            quoteMint: 'So11111111111111111111111111111111',
            price: bar.c,
            baseSize: bar.v,
            quoteSize: 0,
            slot: 0, // OHLCV doesn't have slot info
            signature: `birdeye-${bar.unixTime}`,
            receivedAtMs: Date.now(),
          });
        });
      }
    }, birdeyePollMs);

    // ── Jupiter price loop ──
    console.log(`[price-poller] Jupiter price polling every ${jupiterPollMs / 1000}s`);
    this.jupiterTimer = setInterval(() => {
      void fetchJupiterPrices(tokenMints, rateLimits).then((prices) => {
        for (const [mint, price] of prices) {
          onPriceUpdate({
            source: 'jupiter-price',
            tokenMint: mint,
            quoteMint: 'So11111111111111111111111111111111',
            price,
            baseSize: 0,
            quoteSize: 0,
            slot: 0,
            signature: `jupiter-${Date.now()}`,
            receivedAtMs: Date.now(),
          });
        }
      });
    }, jupiterPollMs);
  }

  stop(): void {
    if (this.birdeyeTimer) {
      clearInterval(this.birdeyeTimer);
      this.birdeyeTimer = null;
    }
    if (this.jupiterTimer) {
      clearInterval(this.jupiterTimer);
      this.jupiterTimer = null;
    }
    console.log('[price-poller] Stopped');
  }
}
