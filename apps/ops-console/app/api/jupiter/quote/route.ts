import { NextRequest, NextResponse } from 'next/server';

/**
 * GET /api/jupiter/quote?inputMint=X&outputMint=Y&amount=Z&slippageBps=50
 *
 * Fetches a real-time swap quote from Jupiter V6 Quote API.
 * Amount is in the input token's smallest unit (lamports for SOL).
 */
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const inputMint = searchParams.get('inputMint');
  const outputMint = searchParams.get('outputMint');
  const amount = searchParams.get('amount');
  const slippageBps = searchParams.get('slippageBps') ?? '50';

  if (!inputMint || !outputMint || !amount) {
    return NextResponse.json(
      { error: 'Missing required params: inputMint, outputMint, amount' },
      { status: 400 },
    );
  }

  if (inputMint === outputMint) {
    return NextResponse.json(
      { error: 'Input and output mints cannot be the same token' },
      { status: 400 },
    );
  }

  // Validate amount is a positive integer
  const amountNum = Number(amount);
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    return NextResponse.json({ error: 'amount must be a positive number' }, { status: 400 });
  }

  const slippage = Math.min(Math.max(Number(slippageBps) || 50, 1), 5000);

  const jupiterKey = process.env.JUPITER_API_KEY ?? '';

  try {
    const url = new URL('https://api.jup.ag/swap/v1/quote');
    url.searchParams.set('inputMint', inputMint);
    url.searchParams.set('outputMint', outputMint);
    url.searchParams.set('amount', String(Math.floor(amountNum)));
    url.searchParams.set('slippageBps', String(slippage));
    url.searchParams.set('onlyDirectRoutes', 'false');
    url.searchParams.set('asLegacyTransaction', 'false');

    const headers: Record<string, string> = { 'Accept': 'application/json' };
    if (jupiterKey) headers['x-api-key'] = jupiterKey;

    const res = await fetch(url.toString(), {
      headers,
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const body = await res.text();
      console.error('[jupiter/quote] API error:', res.status, body);
      return NextResponse.json(
        { error: `Jupiter API error: ${res.status}` },
        { status: 502 },
      );
    }

    const quote = await res.json();

    return NextResponse.json({
      inputMint: quote.inputMint,
      outputMint: quote.outputMint,
      inAmount: quote.inAmount,
      outAmount: quote.outAmount,
      otherAmountThreshold: quote.otherAmountThreshold,
      priceImpactPct: quote.priceImpactPct,
      routePlan: quote.routePlan?.map((r: Record<string, unknown>) => ({
        swapInfo: {
          label: (r.swapInfo as Record<string, unknown>)?.label,
          inputMint: (r.swapInfo as Record<string, unknown>)?.inputMint,
          outputMint: (r.swapInfo as Record<string, unknown>)?.outputMint,
          inAmount: (r.swapInfo as Record<string, unknown>)?.inAmount,
          outAmount: (r.swapInfo as Record<string, unknown>)?.outAmount,
          feeAmount: (r.swapInfo as Record<string, unknown>)?.feeAmount,
        },
        percent: r.percent,
      })),
      slippageBps: quote.slippageBps,
      // Pass raw quote through for swap execution
      _raw: quote,
    });
  } catch (err) {
    console.error('[jupiter/quote] fetch error:', err);
    return NextResponse.json(
      { error: 'Failed to fetch Jupiter quote' },
      { status: 502 },
    );
  }
}
