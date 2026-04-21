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
 *
 * Uses the dual-bucket KNIGHT1 / KNIGHT2 strategy. This is DATA-ONLY —
 * we send whichever key matches the bucket the limiter hands us:
 *
 *   bucket === 'knight1' → JUPITER_KNIGHT1_API_KEY  (legacy: JUPITER_API_KEY)
 *   bucket === 'knight2' → JUPITER_KNIGHT2_API_KEY  (DATA-ONLY)
 *
 * If a bucket's key is missing, we still issue the request keyless so
 * the caller sees a price (Jupiter tolerates low-RPS keyless reads).
 * Returns a map of tokenMint → price (number). Absent = unavailable.
 */
function readJupiterKey(bucket: 'knight1' | 'knight2'): string {
  if (bucket === 'knight1') {
    return (process.env.JUPITER_KNIGHT1_API_KEY ?? process.env.JUPITER_API_KEY ?? '').trim();
  }
  return (process.env.JUPITER_KNIGHT2_API_KEY ?? process.env.JUPITER_DATA_API_KEY ?? '').trim();
}

async function fetchJupiterPrices(
  tokenMints: string[],
  rl: RateLimitManager,
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (tokenMints.length === 0) return result;

  // DATA-ONLY read — the dual-bucket alternates KNIGHT1 and KNIGHT2.
  const { bucket } = await rl.jupiterDual.acquire();

  const ids = tokenMints.map(encodeURIComponent).join(',');
  const url = `https://api.jup.ag/price/v3?ids=${ids}`;
  const apiKey = readJupiterKey(bucket);

  try {
    const headers: Record<string, string> = {};
    if (apiKey) headers['x-api-key'] = apiKey;

    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      if (res.status === 429) {
        console.warn(`[jupiter] Rate-limited by server (429) on ${bucket} bucket`);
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
    console.warn(`[jupiter] Price fetch error (${bucket}): ${msg}`);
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
  private jupiterKnight2Timer: ReturnType<typeof setInterval> | null = null;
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

    // Dual-bucket stagger: KNIGHT1 polls at jupiterPollMs, KNIGHT2 fills
    // in halfway. Example: jupiterPollMs=1000 → KNIGHT1 at 0, 1000, 2000...
    // KNIGHT2 at 500, 1500, 2500... Effective poll rate: ~2x when both
    // keys are configured; falls back to a single keyed cadence when only
    // KNIGHT1 is set. The alternating bucket choice lives inside
    // rl.jupiterDual.acquire().
    const knight2Offset = Math.floor(jupiterPollMs / 2);

    console.log(`[price-poller] Jupiter price: KNIGHT1 every ${jupiterPollMs / 1000}s, KNIGHT2 stagger at +${knight2Offset}ms`);
    console.log(`[price-poller] Tracking ${tokenMints.length} token(s)`);

    pollJupiter();
    this.jupiterTimer = setInterval(pollJupiter, jupiterPollMs);

    setTimeout(() => {
      pollJupiter();
      this.jupiterKnight2Timer = setInterval(pollJupiter, jupiterPollMs);
    }, knight2Offset);
  }

  stop(): void {
    if (this.jupiterTimer) {
      clearInterval(this.jupiterTimer);
      this.jupiterTimer = null;
    }
    if (this.jupiterKnight2Timer) {
      clearInterval(this.jupiterKnight2Timer);
      this.jupiterKnight2Timer = null;
    }
    console.log('[price-poller] Stopped');
  }
}
