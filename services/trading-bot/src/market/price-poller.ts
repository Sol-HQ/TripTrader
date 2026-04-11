/**
 * Price polling — Jupiter Price API as the single source of truth.
 *
 * Polls Jupiter for spot prices on all watched tokens.
 * Respects rate-limiters. Runs on a single setInterval.
 */

import type { RateLimitManager } from '../rate-limits/index.js';
import type { NormalizedTradeEvent } from '../types.js';

// ── Jupiter Price ──────────────────────────────────────────────

/**
 * Jupiter Price v3 response shape:
 * { [tokenMint]: { usdPrice: number, priceChange24h: number, ... } }
 */
interface JupiterV3TokenEntry {
  usdPrice: number;
  priceChange24h?: number;
  decimals?: number;
}

type JupiterPriceV3Response = Record<string, JupiterV3TokenEntry>;

/**
 * Fetch spot prices for one or more tokens from Jupiter Price API v3.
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
  const url = `https://api.jup.ag/price/v3?ids=${ids}`;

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

    const json = (await res.json()) as JupiterPriceV3Response;

    for (const [mint, entry] of Object.entries(json)) {
      const price = entry?.usdPrice;
      if (typeof price === 'number' && price > 0) {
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
  rateLimits: RateLimitManager;
  tokenMints: string[];
  jupiterPollMs: number;
  /** Called when we get a fresh price — feeds the candle engine */
  onPriceUpdate: (event: NormalizedTradeEvent) => void;
}

export class PricePoller {
  private jupiterTimer: ReturnType<typeof setInterval> | null = null;
  private opts: PricePollerOpts;

  constructor(opts: PricePollerOpts) {
    this.opts = opts;
  }

  start(): void {
    const { rateLimits, tokenMints, jupiterPollMs, onPriceUpdate } = this.opts;

    if (tokenMints.length === 0) {
      console.log('[price-poller] No tokens to poll — skipping');
      return;
    }

    const pollJupiter = (): void => {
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
    };

    console.log(`[price-poller] Jupiter price: every ${jupiterPollMs / 1000}s`);
    console.log(`[price-poller] Tracking ${tokenMints.length} token(s)`);

    // Fire immediately, then on interval
    pollJupiter();
    this.jupiterTimer = setInterval(pollJupiter, jupiterPollMs);
  }

  stop(): void {
    if (this.jupiterTimer) {
      clearInterval(this.jupiterTimer);
      this.jupiterTimer = null;
    }
    console.log('[price-poller] Stopped');
  }
}
