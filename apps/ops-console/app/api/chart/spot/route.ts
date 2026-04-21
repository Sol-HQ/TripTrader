import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { jupiterAuthHeaders } from '@/lib/jupiter/keys';

/**
 * GET /api/chart/spot?mint=<address>
 *
 * Instant spot price check from Jupiter — used for price confirmation
 * before trade execution. Returns { price, ts } or error.
 *
 * Key policy: this is DATA (read-only price), so the key resolver
 * prefers KNIGHT2 (data-only). If KNIGHT2 isn't configured it falls
 * through to KNIGHT1 transparently. No transaction side effects are
 * possible on this endpoint so KNIGHT2 is always safe here.
 */

export async function GET(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const mint = req.nextUrl.searchParams.get('mint');
  if (!mint) {
    return NextResponse.json({ error: 'mint required' }, { status: 400 });
  }

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...jupiterAuthHeaders({ purpose: 'data' }),
    };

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
