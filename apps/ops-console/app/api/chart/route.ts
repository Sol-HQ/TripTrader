import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';

/**
 * /api/chart — Serve candles from Supabase (built by the bot from Jupiter prices)
 * and the current Jupiter spot price.
 *
 * Query params:
 *   mint  — token address (required)
 *   tf    — timeframe bucket: 1s | 1m | 5m | 15m | 1H (default: 1m)
 *   limit — max candles to return (default: 500, max: 2000)
 *
 * Returns: { candles, jupiterPrice, priceChange24h }
 *
 * Architecture: Bot builds 1s candles from Jupiter Price API ticks.
 * This route reads those candles back for the UI/bot.
 * Jupiter spot = the price users see, the price the bot acts on.
 */

const JUPITER_KEY = process.env.JUPITER_API_KEY ?? '';

async function fetchJupiterPrice(mint: string): Promise<{ jupiterPrice: number | null; priceChange24h: number | null }> {
  try {
    const headers: Record<string, string> = {};
    if (JUPITER_KEY) headers['x-api-key'] = JUPITER_KEY;
    const res = await fetch(
      `https://api.jup.ag/price/v3?ids=${encodeURIComponent(mint)}`,
      { headers, signal: AbortSignal.timeout(5_000) },
    );
    if (res.ok) {
      const json = await res.json();
      const td = json[mint];
      if (td?.usdPrice) {
        return { jupiterPrice: td.usdPrice, priceChange24h: td.priceChange24h ?? null };
      }
    }
  } catch { /* best-effort */ }
  return { jupiterPrice: null, priceChange24h: null };
}

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const mint = searchParams.get('mint');
  const tf = searchParams.get('tf') ?? '1m';
  const limit = Math.min(Number(searchParams.get('limit') ?? 500), 2000);

  if (!mint) {
    return NextResponse.json({ error: 'mint required' }, { status: 400 });
  }

  // Fetch Jupiter spot price and candles from Supabase in parallel
  const [jupResult, candleResult] = await Promise.all([
    fetchJupiterPrice(mint),
    supabaseAdmin
      .from('candles_1s')
      .select('bucket_start, open, high, low, close, volume_base, trade_count')
      .eq('token_mint', mint)
      .gt('open', 0)
      .order('bucket_start', { ascending: true })
      .limit(limit),
  ]);

  const { jupiterPrice, priceChange24h } = jupResult;

  if (candleResult.error) {
    console.error('[chart] Supabase candle query error:', candleResult.error.message);
    return NextResponse.json({ candles: [], jupiterPrice, priceChange24h, error: candleResult.error.message });
  }

  const rows = candleResult.data ?? [];

  // Aggregate 1s candles into requested timeframe buckets
  const candles = aggregateCandles(rows, tf);

  return NextResponse.json({ candles, jupiterPrice, priceChange24h });
}

/* ── Candle aggregation ─────────────────────────────── */

interface RawCandle {
  bucket_start: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume_base: number;
  trade_count: number;
}

interface OhlcvRow {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const TF_SECONDS: Record<string, number> = {
  '1s': 1,
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1H': 3600,
};

function aggregateCandles(rows: RawCandle[], tf: string): OhlcvRow[] {
  const bucketSize = TF_SECONDS[tf] ?? 60;

  if (bucketSize === 1) {
    // Raw 1s candles — no aggregation needed
    return rows.map((r) => ({
      time: Math.floor(new Date(r.bucket_start).getTime() / 1000),
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
      volume: r.volume_base,
    }));
  }

  // Group 1s candles into larger buckets
  const buckets = new Map<number, OhlcvRow>();

  for (const r of rows) {
    const ts = Math.floor(new Date(r.bucket_start).getTime() / 1000);
    const bucketKey = Math.floor(ts / bucketSize) * bucketSize;

    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.high = Math.max(existing.high, r.high);
      existing.low = Math.min(existing.low, r.low);
      existing.close = r.close;
      existing.volume += r.volume_base;
    } else {
      buckets.set(bucketKey, {
        time: bucketKey,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: r.volume_base,
      });
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}
