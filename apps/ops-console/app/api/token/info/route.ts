import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';

/**
 * /api/token/info?mint=<address>
 *
 * Aggregates live token metadata from DexScreener (no API key required):
 *   - priceUsd
 *   - priceChange: m5, h1, h6, h24 (%)
 *   - volume.h24 (USD)
 *   - liquidity.usd (USD)
 *   - txns.h24.buys / .sells
 *   - fdv / marketCap (USD)
 *   - pairCount, topDex, topPairAddress
 *
 * DexScreener returns all pairs; we pick the pair with highest liquidity
 * as the "primary" source and roll up totals across all pairs for volume/liq.
 *
 * Cached for 20s server-side (prevents spamming DexScreener during UI polling).
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Pair = {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  priceUsd?: string;
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  volume?: { h24?: number; h6?: number; h1?: number; m5?: number };
  liquidity?: { usd?: number; base?: number; quote?: number };
  txns?: {
    h24?: { buys?: number; sells?: number };
    h6?: { buys?: number; sells?: number };
    h1?: { buys?: number; sells?: number };
    m5?: { buys?: number; sells?: number };
  };
  fdv?: number;
  marketCap?: number;
};

type CacheEntry = { ts: number; body: unknown };
const CACHE_MS = 20_000;
const cache = new Map<string, CacheEntry>();

export async function GET(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const mint = req.nextUrl.searchParams.get('mint');
  if (!mint) return NextResponse.json({ error: 'mint required' }, { status: 400 });

  const now = Date.now();
  const cached = cache.get(mint);
  if (cached && now - cached.ts < CACHE_MS) {
    return NextResponse.json(cached.body);
  }

  try {
    const res = await fetch(
      `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(mint)}`,
      { signal: AbortSignal.timeout(5_000), headers: { accept: 'application/json' } },
    );

    if (!res.ok) {
      return NextResponse.json({ error: `dexscreener ${res.status}` }, { status: 502 });
    }

    const json = (await res.json()) as { pairs?: Pair[] | null };
    const pairs = (json.pairs ?? []).filter((p) => p.chainId === 'solana');

    if (pairs.length === 0) {
      const body = { mint, found: false };
      cache.set(mint, { ts: now, body });
      return NextResponse.json(body);
    }

    // Pick primary pair: highest liquidity.usd
    const primary = pairs.reduce((best, p) => {
      const a = best.liquidity?.usd ?? 0;
      const b = p.liquidity?.usd ?? 0;
      return b > a ? p : best;
    }, pairs[0]);

    // Roll up totals across all Solana pairs
    const totalLiqUsd = pairs.reduce((s, p) => s + (p.liquidity?.usd ?? 0), 0);
    const totalVol24 = pairs.reduce((s, p) => s + (p.volume?.h24 ?? 0), 0);
    const totalBuys24 = pairs.reduce((s, p) => s + (p.txns?.h24?.buys ?? 0), 0);
    const totalSells24 = pairs.reduce((s, p) => s + (p.txns?.h24?.sells ?? 0), 0);

    const body = {
      mint,
      found: true,
      priceUsd: primary.priceUsd ? parseFloat(primary.priceUsd) : null,
      priceChange: {
        m5: primary.priceChange?.m5 ?? null,
        h1: primary.priceChange?.h1 ?? null,
        h6: primary.priceChange?.h6 ?? null,
        h24: primary.priceChange?.h24 ?? null,
      },
      volume: {
        h24: totalVol24,
        h1: primary.volume?.h1 ?? null,
        m5: primary.volume?.m5 ?? null,
      },
      liquidity: {
        usd: totalLiqUsd,
        primaryUsd: primary.liquidity?.usd ?? null,
      },
      txns24h: {
        buys: totalBuys24,
        sells: totalSells24,
        total: totalBuys24 + totalSells24,
      },
      fdv: primary.fdv ?? null,
      marketCap: primary.marketCap ?? null,
      pairCount: pairs.length,
      topDex: primary.dexId ?? null,
      topPairAddress: primary.pairAddress ?? null,
      updatedAt: now,
    };

    cache.set(mint, { ts: now, body });
    return NextResponse.json(body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'fetch failed';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
