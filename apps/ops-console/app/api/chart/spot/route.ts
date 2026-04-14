import { NextRequest, NextResponse } from 'next/server';

/**
 * GET /api/chart/spot?mint=<address>
 *
 * Instant spot price check from Jupiter — used for price confirmation
 * before trade execution. Returns { price, ts } or error.
 *
 * This is NOT a stream — single request/response for confirming
 * that a price still holds before submitting a transaction.
 */

const JUPITER_KEY = process.env.JUPITER_API_KEY ?? '';

export async function GET(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get('mint');
  if (!mint) {
    return NextResponse.json({ error: 'mint required' }, { status: 400 });
  }

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (JUPITER_KEY) headers['x-api-key'] = JUPITER_KEY;

    const res = await fetch(
      `https://api.jup.ag/price/v3?ids=${encodeURIComponent(mint)}`,
      { headers, signal: AbortSignal.timeout(4_000) },
    );

    if (!res.ok) {
      return NextResponse.json({ error: `Jupiter returned ${res.status}` }, { status: 502 });
    }

    const json = await res.json();
    const td = json[mint];

    if (!td?.usdPrice) {
      return NextResponse.json({ error: 'No price data' }, { status: 404 });
    }

    return NextResponse.json({
      price: td.usdPrice,
      change24h: td.priceChange24h ?? null,
      ts: Math.floor(Date.now() / 1000),
    });
  } catch {
    return NextResponse.json({ error: 'Failed to fetch spot price' }, { status: 502 });
  }
}
