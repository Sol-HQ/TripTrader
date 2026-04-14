import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getTradingPublicKey, getFundingPublicKey, signAndSendTransaction, getWalletConfig } from '@/lib/wallet-manager';

/**
 * POST /api/trade/execute
 *
 * Accepts a trade intent from the UI, fetches a Jupiter quote,
 * logs the execution attempt, and returns the quote result.
 *
 * In DRY RUN mode: quotes are real, but no transaction is built or signed.
 * In LIVE mode with botSign=true: signs server-side with the specified wallet.
 * In LIVE mode with botSign=false: returns serialized tx for client-side signing.
 *
 * Body: {
 *   inputMint: string,    // token to sell
 *   outputMint: string,   // token to buy
 *   amountLamports: string, // amount in smallest unit
 *   slippageBps: number,
 *   side: 'buy' | 'sell',
 *   dryRun: boolean,
 *   botSign?: boolean,       // true = server signs with specified wallet
 *   signerWallet?: 'trading' | 'funding',  // which server wallet to sign with
 *   userPublicKey?: string   // required if botSign=false
 * }
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const {
    inputMint,
    outputMint,
    amountLamports,
    slippageBps = 50,
    side,
    dryRun = true,
    botSign = false,
    signerWallet = 'trading',
    userPublicKey,
    priorityFeeLamports,
  } = body as {
    inputMint?: string;
    outputMint?: string;
    amountLamports?: string;
    slippageBps?: number;
    side?: string;
    dryRun?: boolean;
    botSign?: boolean;
    signerWallet?: 'trading' | 'funding';
    userPublicKey?: string;
    priorityFeeLamports?: number;
  };

  if (!inputMint || !outputMint || !amountLamports || !side) {
    return NextResponse.json(
      { error: 'Missing required fields: inputMint, outputMint, amountLamports, side' },
      { status: 400 },
    );
  }

  if (inputMint === outputMint) {
    return NextResponse.json(
      { error: 'Input and output mints cannot be the same token' },
      { status: 400 },
    );
  }

  if (!['buy', 'sell'].includes(side)) {
    return NextResponse.json({ error: 'side must be buy or sell' }, { status: 400 });
  }

  const slippage = Math.min(Math.max(Number(slippageBps) || 50, 1), 5000);

  // ── Step 1: Get Jupiter quote ──
  const jupiterKey = process.env.JUPITER_API_KEY ?? '';
  const quoteUrl = new URL('https://api.jup.ag/swap/v1/quote');
  quoteUrl.searchParams.set('inputMint', inputMint);
  quoteUrl.searchParams.set('outputMint', outputMint);
  quoteUrl.searchParams.set('amount', String(amountLamports));
  quoteUrl.searchParams.set('slippageBps', String(slippage));

  const jupHeaders: Record<string, string> = { 'Accept': 'application/json' };
  if (jupiterKey) jupHeaders['x-api-key'] = jupiterKey;

  let quote: Record<string, unknown>;
  try {
    const qRes = await fetch(quoteUrl.toString(), {
      headers: jupHeaders,
      signal: AbortSignal.timeout(10_000),
    });
    if (!qRes.ok) {
      const errText = await qRes.text();
      console.error('[trade/execute] quote error:', qRes.status, errText);
      return NextResponse.json({ error: `Quote failed: ${qRes.status}` }, { status: 502 });
    }
    quote = await qRes.json();
  } catch (err) {
    console.error('[trade/execute] quote fetch error:', err);
    return NextResponse.json({ error: 'Failed to fetch quote' }, { status: 502 });
  }

  // ── Step 2: Log execution attempt to Supabase ──
  const executionRecord = {
    token_mint: side === 'buy' ? outputMint : inputMint,
    side,
    intent_reason: `Manual ${side} via UI`,
    order_payload: {
      inputMint,
      outputMint,
      inAmount: quote.inAmount,
      outAmount: quote.outAmount,
      priceImpactPct: quote.priceImpactPct,
      slippageBps: slippage,
      routePlanLength: Array.isArray(quote.routePlan) ? quote.routePlan.length : 0,
    },
    status: dryRun ? 'simulated' : 'pending',
    dry_run: dryRun,
  };

  const { data: execRow } = await supabaseAdmin
    .from('execution_attempts')
    .insert(executionRecord)
    .select('id')
    .single();

  // ── Step 3: If dry run, return quote without building the swap transaction ──
  if (dryRun) {
    return NextResponse.json({
      status: 'simulated',
      executionId: execRow?.id ?? null,
      quote: {
        inputMint: quote.inputMint,
        outputMint: quote.outputMint,
        inAmount: quote.inAmount,
        outAmount: quote.outAmount,
        priceImpactPct: quote.priceImpactPct,
        slippageBps: slippage,
      },
      message: 'DRY RUN — quote fetched, no transaction built',
    });
  }

  // ── Step 4: Live trade — build and optionally sign swap transaction ──
  // Validate signerWallet param
  const validWallets = ['trading', 'funding'] as const;
  const resolvedWallet = validWallets.includes(signerWallet as typeof validWallets[number])
    ? (signerWallet as 'trading' | 'funding')
    : 'trading';

  // Resolve the signing public key
  let signerPublicKey: string;
  if (botSign) {
    try {
      if (resolvedWallet === 'funding') {
        const fundingPk = getFundingPublicKey();
        if (!fundingPk) throw new Error('Funding wallet private key not configured');
        signerPublicKey = fundingPk;
      } else {
        signerPublicKey = getTradingPublicKey();
      }
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : `${resolvedWallet} wallet not configured` },
        { status: 400 },
      );
    }
  } else if (userPublicKey) {
    signerPublicKey = userPublicKey;
  } else {
    return NextResponse.json(
      { error: 'Either botSign=true or userPublicKey required for live trades' },
      { status: 400 },
    );
  }

  try {
      const swapHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (jupiterKey) swapHeaders['x-api-key'] = jupiterKey;

      const swapRes = await fetch('https://api.jup.ag/swap/v1/swap', {
      method: 'POST',
      headers: swapHeaders,
      body: JSON.stringify({
        quoteResponse: quote,
        userPublicKey: signerPublicKey,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        prioritizationFeeLamports: (priorityFeeLamports && priorityFeeLamports > 0) ? priorityFeeLamports : 'auto',
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!swapRes.ok) {
      const errBody = await swapRes.text();
      console.error('[trade/execute] swap build error:', swapRes.status, errBody);

      // Update execution record to failed
      if (execRow?.id) {
        await supabaseAdmin
          .from('execution_attempts')
          .update({ status: 'failed', updated_at: new Date().toISOString() })
          .eq('id', execRow.id);
      }

      return NextResponse.json({ error: `Swap build failed: ${swapRes.status}` }, { status: 502 });
    }

    const swapData = await swapRes.json() as {
      swapTransaction?: string;
      lastValidBlockHeight?: number;
    };

    // ── Bot signing mode: sign and send server-side ──
    if (botSign && swapData.swapTransaction) {
      try {
        const result = await signAndSendTransaction(swapData.swapTransaction, resolvedWallet);

        // Update execution record
        if (execRow?.id) {
          await supabaseAdmin
            .from('execution_attempts')
            .update({
              signed_tx_base64: swapData.swapTransaction,
              tx_signature: result.signature,
              status: 'confirmed',
              updated_at: new Date().toISOString(),
            })
            .eq('id', execRow.id);
        }

        // Log to incident_log
        await supabaseAdmin.from('incident_log').insert({
          severity: 'info',
          source: 'trade-execute',
          message: `Bot executed ${side}: ${quote.inAmount} → ${quote.outAmount}`,
          meta: {
            signature: result.signature,
            slot: result.slot,
            inputMint,
            outputMint,
            inAmount: quote.inAmount,
            outAmount: quote.outAmount,
          },
        });

        return NextResponse.json({
          status: 'confirmed',
          executionId: execRow?.id ?? null,
          signature: result.signature,
          slot: result.slot,
          quote: {
            inputMint: quote.inputMint,
            outputMint: quote.outputMint,
            inAmount: quote.inAmount,
            outAmount: quote.outAmount,
            priceImpactPct: quote.priceImpactPct,
            slippageBps: slippage,
          },
        });
      } catch (signErr) {
        const errMsg = signErr instanceof Error ? signErr.message : 'Signing failed';
        console.error('[trade/execute] bot sign error:', signErr);

        if (execRow?.id) {
          await supabaseAdmin
            .from('execution_attempts')
            .update({ status: 'failed', updated_at: new Date().toISOString() })
            .eq('id', execRow.id);
        }

        return NextResponse.json({ error: `Bot signing failed: ${errMsg}` }, { status: 502 });
      }
    }

    // ── Client signing mode: return serialized tx ──
    // Update execution record
    if (execRow?.id) {
      await supabaseAdmin
        .from('execution_attempts')
        .update({
          signed_tx_base64: swapData.swapTransaction ?? null,
          status: 'awaiting_signature',
          updated_at: new Date().toISOString(),
        })
        .eq('id', execRow.id);
    }

    return NextResponse.json({
      status: 'awaiting_signature',
      executionId: execRow?.id ?? null,
      swapTransaction: swapData.swapTransaction,
      lastValidBlockHeight: swapData.lastValidBlockHeight,
      quote: {
        inputMint: quote.inputMint,
        outputMint: quote.outputMint,
        inAmount: quote.inAmount,
        outAmount: quote.outAmount,
        priceImpactPct: quote.priceImpactPct,
        slippageBps: slippage,
      },
    });
  } catch (err) {
    console.error('[trade/execute] swap error:', err);
    return NextResponse.json({ error: 'Failed to build swap transaction' }, { status: 502 });
  }
}
