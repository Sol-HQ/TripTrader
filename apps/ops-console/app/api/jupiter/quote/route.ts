import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { jupiterAuthHeaders } from '@/lib/jupiter/keys';

/* ─── Jupiter V2 Quote Types ─────────────────────── */

interface JupiterSwapInfo {
  label?: string;
  inputMint?: string;
  outputMint?: string;
  inAmount?: string;
  outAmount?: string;
  feeAmount?: string;
}

interface JupiterRoutePlanStep {
  swapInfo: JupiterSwapInfo;
  percent: number;
}

/**
 * GET /api/jupiter/quote?inputMint=X&outputMint=Y&amount=Z&slippageBps=50
 *
 * Fetches a real-time swap quote from Jupiter V2 /order API (quote-only mode).
 * Omitting `taker` returns a quote without an assembled transaction.
 * Amount is in the input token's smallest unit (lamports for SOL).
 */
export async function GET(req: NextRequest) {
  // Auth-gate: this route burns KNIGHT1 (transaction) quota on every call;
  // unauthenticated requests can DoS Jupiter quota and expose swap-path
  // routing to the public (F11, 2026-04-21 scan).
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const { searchParams } = req.nextUrl;
  const inputMint = searchParams.get('inputMint');
  const outputMint = searchParams.get('outputMint');
  const amount = searchParams.get('amount');
  const slippageBps = searchParams.get('slippageBps') ?? '10';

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

  const slippage = Math.min(Math.max(Number(slippageBps) || 10, 1), 5000);

  try {
    const url = new URL('https://api.jup.ag/swap/v2/order');
    url.searchParams.set('inputMint', inputMint);
    url.searchParams.set('outputMint', outputMint);
    url.searchParams.set('amount', String(Math.floor(amountNum)));
    // Omit taker → quote-only (no assembled transaction returned)
    // Omit slippageBps → Jupiter uses RTSE (auto-optimal slippage estimation)
    if (slippage !== 50) {
      // Only override when user explicitly sets non-default slippage
      url.searchParams.set('slippageBps', String(slippage));
    }

    // TRANSACTION surface — even in quote-only mode this endpoint is
    // part of the swap flow and lives on the same quota as swap/execute.
    // Force KNIGHT1; the key resolver will throw if someone tries to
    // pass KNIGHT2 here.
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...jupiterAuthHeaders({ purpose: 'transaction' }),
    };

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
      // V2 returns priceImpact (number) — priceImpactPct is deprecated
      priceImpact: quote.priceImpact,
      priceImpactPct: quote.priceImpactPct, // keep for backward compat
      mode: quote.mode, // "ultra" or "manual"
      router: quote.router, // which router won: iris | jupiterz | dflow | okx
      feeBps: quote.feeBps,
      platformFee: quote.platformFee,
      routePlan: quote.routePlan?.map((r: JupiterRoutePlanStep) => ({
        swapInfo: {
          label: r.swapInfo?.label,
          inputMint: r.swapInfo?.inputMint,
          outputMint: r.swapInfo?.outputMint,
          inAmount: r.swapInfo?.inAmount,
          outAmount: r.swapInfo?.outAmount,
          feeAmount: r.swapInfo?.feeAmount,
        },
        percent: r.percent,
      })),
      slippageBps: quote.slippageBps,
    });
  } catch (err) {
    console.error('[jupiter/quote] fetch error:', err);
    return NextResponse.json(
      { error: 'Failed to fetch Jupiter quote' },
      { status: 502 },
    );
  }
}
