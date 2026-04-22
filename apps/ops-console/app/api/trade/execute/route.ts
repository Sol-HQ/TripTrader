import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { assertCanSign } from '@/lib/signing-guard';
import { shouldProxySigningToTradingHost, forwardRequestToTradingHost } from '@/lib/trading-host-proxy';
import { getExecutionGateState, liveExecutionHardBlocked } from '@/lib/execution-gate';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getTradingPublicKey, getFundingPublicKey, signAndSendTransaction, signTransactionOnly, getConnectionForNetwork } from '@/lib/wallet-manager';
import { PublicKey, LAMPORTS_PER_SOL, VersionedTransaction } from '@solana/web3.js';
import { SOL_MINT } from '@/lib/tokens';
import { jupiterAuthHeaders, resolveJupiterKey } from '@/lib/jupiter/keys';

/**
 * POST /api/trade/execute
 *
 * Accepts a trade intent from the UI, gets a Jupiter V2 order,
 * logs the execution attempt, and optionally executes it.
 *
 * V2 flow: GET /order (quote + assembled tx) → sign → POST /execute (managed landing)
 *
 * In PAPER mode: fetches quote only (no taker → no transaction).
 * In LIVE mode with botSign=true: signs server-side with the specified wallet.
 * In LIVE mode with botSign=false: returns serialized tx for client-side signing.
 *
 * Body: {
 *   inputMint: string,    // token to sell
 *   outputMint: string,   // token to buy
 *   amountLamports: string, // amount in smallest unit
 *   slippageBps: number,
 *   priorityFeeLamports?: number,  // optional; server-clamped. jitoTipLamports is ignored.
 *   side: 'buy' | 'sell',
 *   dryRun: boolean,
 *   botSign?: boolean,       // true = server signs with specified wallet
 *   signerWallet?: 'trading' | 'funding',  // which server wallet to sign with
 *   userPublicKey?: string,   // required if botSign=false
 *   executionBackend?: 'jupiter' | 'helius'  // jupiter = /execute managed landing, helius = staked sender
 * }
 */
export async function POST(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;
  // Hosted (e.g. Vercel) has no keys: forward the whole request to the trading host’s Next app.
  if (shouldProxySigningToTradingHost()) {
    return forwardRequestToTradingHost(req, '/api/trade/execute');
  }
  const signErr = assertCanSign();
  if (signErr) return signErr;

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
    slippageBps = 10,
    side,
    dryRun = true,
    botSign = false,
    signerWallet = 'trading',
    userPublicKey,
    executionBackend = 'jupiter',
    network,
    clientNonce,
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
    executionBackend?: 'jupiter' | 'helius';
    network?: 'devnet' | 'mainnet';
    clientNonce?: string;
  };

  if (!dryRun) {
    const gates = await getExecutionGateState();
    if (liveExecutionHardBlocked(gates)) {
      return NextResponse.json(
        {
          error:
            'Live execution is blocked: kill switch is ON and/or the circuit breaker has tripped. Open Autopilot → Safety to review.',
        },
        { status: 403 },
      );
    }
  }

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

  const slippage = Math.min(Math.max(Number(slippageBps) || 10, 1), 5000);

  // Jito / MEV tips: never honor from client JSON (sandwich/MEV auction tips are out of scope).
  const jitoFromClient = (body as { jitoTipLamports?: unknown }).jitoTipLamports;
  if (jitoFromClient != null && Number(jitoFromClient) > 0) {
    console.warn('[trade/execute] ignoring jitoTipLamports from client');
  }

  // ── Idempotency check: if clientNonce is provided and matches an existing row,
  //    return that row's result instead of firing a second Jupiter order. This
  //    protects against double-fires from tab reloads, duplicate browser tabs,
  //    and network retry storms. Client generates a UUID per rule-fire attempt. ──
  if (clientNonce) {
    const { data: existing } = await supabaseAdmin
      .from('execution_attempts')
      .select('id, status, signature, order_payload, dry_run')
      .eq('client_nonce', clientNonce)
      .maybeSingle();

    if (existing) {
      const payload = (existing.order_payload ?? {}) as Record<string, unknown>;
      return NextResponse.json({
        status: existing.status,
        executionId: existing.id,
        signature: existing.signature ?? null,
        idempotent: true,
        quote: {
          inputMint: payload.inputMint,
          outputMint: payload.outputMint,
          inAmount: payload.inAmount,
          outAmount: payload.outAmount,
          priceImpact: payload.priceImpact,
          router: payload.router,
          slippageBps: payload.slippageBps ?? slippage,
        },
        message: 'Duplicate request — replaying prior result',
      });
    }
  }

  // ── Step 1: Get Jupiter V2 order (quote-only if dryRun, with taker if live) ──
  // TRANSACTION surface — pin to KNIGHT1. `resolveJupiterKey` throws if
  // anyone tries to pass KNIGHT2 here; `jupiterAuthHeaders` below uses
  // the same guard. If KNIGHT1 is missing we still let the request go
  // through (keyless), but log a warning so operators notice.
  const resolvedTx = resolveJupiterKey({ purpose: 'transaction' });
  if (!resolvedTx.apiKey) {
    console.warn('[trade/execute] KNIGHT1 not configured — proceeding keyless (rate-limited)');
  }

  // For paper mode, resolve signer early so we can decide whether to include taker
  let signerPublicKey: string | null = null;
  if (!dryRun) {
    const validWallets = ['trading', 'funding'] as const;
    const resolvedWallet = validWallets.includes(signerWallet as typeof validWallets[number])
      ? (signerWallet as 'trading' | 'funding')
      : 'trading';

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

    // ── SOL Reserve enforcement ──
    // Before executing any live trade, verify the signer wallet has enough
    // SOL to cover both the trade AND the configured reserve floor.
    // Only counts amountLamports as SOL cost when inputMint is actually SOL.
    if (signerPublicKey && botSign) {
      try {
        const resolvedNetwork = network === 'mainnet' ? 'mainnet' : 'devnet';
        const conn = getConnectionForNetwork(resolvedNetwork);
        const balanceLamports = await conn.getBalance(new PublicKey(signerPublicKey));
        const balanceSol = balanceLamports / LAMPORTS_PER_SOL;

        // Read min_sol_reserve from settings (default 0.05 SOL)
        const { data: reserveRow } = await supabaseAdmin
          .from('bot_settings')
          .select('value')
          .eq('key', 'min_sol_reserve')
          .single();
        const minReserve = reserveRow?.value ? Number(reserveRow.value) : 0.05;

        // Only deduct trade amount from SOL balance when we're spending SOL
        const isSpendingSol = inputMint === SOL_MINT;
        const tradeAmountSol = isSpendingSol ? Number(amountLamports) / LAMPORTS_PER_SOL : 0;
        const requiredSol = tradeAmountSol + minReserve;

        if (balanceSol < requiredSol) {
          return NextResponse.json({
            error: isSpendingSol
              ? `SOL reserve: wallet has ${balanceSol.toFixed(4)} SOL but trade needs ${tradeAmountSol.toFixed(4)} SOL + ${minReserve} SOL reserve = ${requiredSol.toFixed(4)} SOL. Top up or reduce trade size.`
              : `SOL reserve: wallet has ${balanceSol.toFixed(4)} SOL which is below the ${minReserve} SOL reserve floor. Top up before trading.`,
          }, { status: 400 });
        }

        // Warn if balance is getting close to reserve (within 2x)
        if (balanceSol < tradeAmountSol + minReserve * 2) {
          console.warn(`[trade/execute] LOW SOL WARNING: ${balanceSol.toFixed(4)} SOL — approaching reserve floor of ${minReserve} SOL`);
        }
      } catch (err) {
        console.warn('[trade/execute] SOL reserve check failed, proceeding:', (err as Error).message);
        // Don't block the trade on a balance-check failure — it's a safety net, not a gate
      }
    }
  }

  // Optional priority fee (Jupiter: total priority fee in lamports for the tx). Clamped to DB + absolute max.
  const ABS_PRIORITY_LAMPORTS_CAP = 20_000_000;
  const rawPri = (body as { priorityFeeLamports?: unknown }).priorityFeeLamports;
  let priorityFeeForOrder: number | undefined;
  if (typeof rawPri === 'number' && rawPri > 0 && Number.isFinite(rawPri)) {
    const { data: priRow } = await supabaseAdmin
      .from('bot_settings')
      .select('value')
      .eq('key', 'max_priority_fee_lamports')
      .maybeSingle();
    const stored = priRow?.value != null && priRow.value !== '' ? Number(priRow.value) : 5_000_000;
    const cap = stored > 0 ? Math.min(stored, ABS_PRIORITY_LAMPORTS_CAP) : ABS_PRIORITY_LAMPORTS_CAP;
    priorityFeeForOrder = Math.min(Math.floor(rawPri), cap);
  }

  const orderUrl = new URL('https://api.jup.ag/swap/v2/order');
  orderUrl.searchParams.set('inputMint', inputMint);
  orderUrl.searchParams.set('outputMint', outputMint);
  orderUrl.searchParams.set('amount', String(amountLamports));
  // Include taker only for live trades — this makes Jupiter return an assembled transaction
  if (signerPublicKey) {
    orderUrl.searchParams.set('taker', signerPublicKey);
  }
  // Only override slippage when user explicitly sets it (otherwise Jupiter uses RTSE)
  // Always pass slippage explicitly — Jupiter default is too high for our needs
  orderUrl.searchParams.set('slippageBps', String(slippage));
  if (priorityFeeForOrder != null && priorityFeeForOrder > 0) {
    orderUrl.searchParams.set('priorityFeeLamports', String(priorityFeeForOrder));
  }

  const jupHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...jupiterAuthHeaders({ purpose: 'transaction' }),
  };

  let order: Record<string, unknown>;
  try {
    const qRes = await fetch(orderUrl.toString(), {
      headers: jupHeaders,
      signal: AbortSignal.timeout(10_000),
    });
    if (!qRes.ok) {
      const errText = await qRes.text();
      console.error('[trade/execute] order error:', qRes.status, errText);
      return NextResponse.json({ error: `Order failed: ${qRes.status}` }, { status: 502 });
    }
    order = await qRes.json();
  } catch (err) {
    console.error('[trade/execute] order fetch error:', err);
    return NextResponse.json({ error: 'Failed to fetch order' }, { status: 502 });
  }

  // ── Step 2: Log execution attempt to Supabase ──
  const executionRecord = {
    token_mint: side === 'buy' ? outputMint : inputMint,
    side,
    intent_reason: `Manual ${side} via UI`,
    order_payload: {
      inputMint,
      outputMint,
      inAmount: order.inAmount,
      outAmount: order.outAmount,
      priceImpact: order.priceImpact,
      mode: order.mode,
      router: order.router,
      slippageBps: order.slippageBps ?? slippage,
      routePlanLength: Array.isArray(order.routePlan) ? order.routePlan.length : 0,
    },
    status: dryRun ? 'simulated' : 'pending',
    dry_run: dryRun,
    client_nonce: clientNonce ?? null,
  };

  const { data: execRow, error: execInsertErr } = await supabaseAdmin
    .from('execution_attempts')
    .insert(executionRecord)
    .select('id')
    .single();

  // If the unique-nonce constraint tripped, another request won the race — replay it.
  if (execInsertErr && clientNonce && /duplicate|unique/i.test(execInsertErr.message)) {
    const { data: raced } = await supabaseAdmin
      .from('execution_attempts')
      .select('id, status, signature, order_payload')
      .eq('client_nonce', clientNonce)
      .maybeSingle();
    if (raced) {
      const payload = (raced.order_payload ?? {}) as Record<string, unknown>;
      return NextResponse.json({
        status: raced.status,
        executionId: raced.id,
        signature: raced.signature ?? null,
        idempotent: true,
        quote: {
          inputMint: payload.inputMint,
          outputMint: payload.outputMint,
          inAmount: payload.inAmount,
          outAmount: payload.outAmount,
          priceImpact: payload.priceImpact,
          router: payload.router,
          slippageBps: payload.slippageBps ?? slippage,
        },
        message: 'Concurrent duplicate — replaying racing request result',
      });
    }
  }

  // ── Step 3: If paper mode, return quote without executing ──
  if (dryRun) {
    return NextResponse.json({
      status: 'simulated',
      executionId: execRow?.id ?? null,
      quote: {
        inputMint: order.inputMint,
        outputMint: order.outputMint,
        inAmount: order.inAmount,
        outAmount: order.outAmount,
        priceImpact: order.priceImpact,
        mode: order.mode,
        router: order.router,
        slippageBps: order.slippageBps ?? slippage,
      },
      message: 'PAPER — quote fetched, no transaction built',
    });
  }

  // ── Step 4: Live trade — V2 /order already returned assembled tx, sign + execute ──
  const resolvedWallet = (['trading', 'funding'] as const).includes(
    signerWallet as 'trading' | 'funding'
  )
    ? (signerWallet as 'trading' | 'funding')
    : 'trading';

  // V2: transaction is in the order response (only present when taker was provided)
  const orderTransaction = order.transaction as string | undefined;
  const requestId = order.requestId as string | undefined;
  const orderLastValidBlockHeight = order.lastValidBlockHeight as number | undefined;

  if (!orderTransaction) {
    // If transaction is empty string, check errorCode/errorMessage
    const errorMsg = (order.errorMessage as string) || 'No transaction in order response';
    console.error('[trade/execute] order returned no transaction:', order.errorCode, errorMsg);

    if (execRow?.id) {
      await supabaseAdmin
        .from('execution_attempts')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', execRow.id);
    }

    return NextResponse.json({ error: `Order error: ${errorMsg}` }, { status: 502 });
  }

  // Resolve which execution backend to use (default: jupiter)
  const backend = executionBackend === 'helius' ? 'helius' : 'jupiter';

  try {
    // ── Bot signing mode: sign and execute ──
    if (botSign) {

      if (backend === 'jupiter') {
        // ── JUPITER MODE: Sign tx, submit to Jupiter /execute for managed landing ──
        if (!requestId) {
          return NextResponse.json({ error: 'Jupiter backend requires requestId from /order' }, { status: 400 });
        }

        const signedTxBase64 = signTransactionOnly(orderTransaction, resolvedWallet);

        // ── Pre-submit simulation: run the signed tx through the RPC's
        //    simulateTransaction before paying to submit. Catches insufficient
        //    funds, slippage-window-closed, account-not-found, and program
        //    errors for free. If simulation fails we abort and log — never
        //    submit a tx we know will fail. ──
        try {
          const resolvedNetwork = network === 'mainnet' ? 'mainnet' : 'devnet';
          const simConn = getConnectionForNetwork(resolvedNetwork);
          const txBytes = Buffer.from(signedTxBase64, 'base64');
          const vtx = VersionedTransaction.deserialize(txBytes);
          const sim = await simConn.simulateTransaction(vtx, {
            sigVerify: false,
            replaceRecentBlockhash: false,
            commitment: 'processed',
          });
          if (sim.value.err) {
            const simErr = typeof sim.value.err === 'string'
              ? sim.value.err
              : JSON.stringify(sim.value.err);
            console.error('[trade/execute] pre-submit simulation FAILED:', simErr, sim.value.logs?.slice(-5));

            if (execRow?.id) {
              await supabaseAdmin.from('execution_attempts')
                .update({ status: 'failed', updated_at: new Date().toISOString() })
                .eq('id', execRow.id);
            }

            await supabaseAdmin.from('incident_log').insert({
              severity: 'error',
              title: `Pre-submit simulation failed: ${simErr}`,
              details: {
                backend: 'jupiter',
                simulationError: simErr,
                logs: sim.value.logs?.slice(-10) ?? [],
                inputMint,
                outputMint,
                inAmount: order.inAmount,
                outAmount: order.outAmount,
              },
            });

            return NextResponse.json({
              error: `Simulation failed (tx would fail on-chain): ${simErr}`,
              logs: sim.value.logs?.slice(-5) ?? [],
              backend: 'jupiter',
            }, { status: 400 });
          }
        } catch (simEx) {
          // Simulation itself crashed (RPC down, etc.) — log but don't block.
          // Jupiter's own preflight will catch most issues anyway.
          console.warn('[trade/execute] simulation RPC call failed, proceeding:', (simEx as Error).message);
        }

        const execHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          ...jupiterAuthHeaders({ purpose: 'transaction' }),
        };

        const execRes = await fetch('https://api.jup.ag/swap/v2/execute', {
          method: 'POST',
          headers: execHeaders,
          body: JSON.stringify({
            signedTransaction: signedTxBase64,
            requestId,
          }),
          signal: AbortSignal.timeout(30_000),
        });

        if (!execRes.ok) {
          const errBody = await execRes.text().catch(() => '');
          console.error('[trade/execute] Jupiter /execute HTTP error:', execRes.status, errBody);

          if (execRow?.id) {
            await supabaseAdmin.from('execution_attempts')
              .update({ status: 'failed', updated_at: new Date().toISOString() })
              .eq('id', execRow.id);
          }

          await supabaseAdmin.from('incident_log').insert({
            severity: 'error',
            title: `Jupiter /execute failed: HTTP ${execRes.status}`,
            details: { backend: 'jupiter', httpStatus: execRes.status, error: errBody, inputMint, outputMint },
          });

          return NextResponse.json({ error: `Jupiter /execute failed: HTTP ${execRes.status}`, backend: 'jupiter' }, { status: 502 });
        }

        const execData = await execRes.json();

        if (execData.status !== 'Success' || !execData.signature) {
          const execError = execData.error || execData.errorMessage || `status: ${execData.status}`;
          console.error('[trade/execute] Jupiter /execute non-success:', execError);

          if (execRow?.id) {
            await supabaseAdmin.from('execution_attempts')
              .update({ status: 'failed', updated_at: new Date().toISOString() })
              .eq('id', execRow.id);
          }

          await supabaseAdmin.from('incident_log').insert({
            severity: 'error',
            title: `Jupiter /execute failed: ${execError}`,
            details: { backend: 'jupiter', execStatus: execData.status, error: execError, inputMint, outputMint },
          });

          return NextResponse.json({ error: `Jupiter /execute failed: ${execError}`, backend: 'jupiter' }, { status: 502 });
        }

        // Jupiter landed it — record result
        if (execRow?.id) {
          await supabaseAdmin.from('execution_attempts')
            .update({
              signed_tx_base64: signedTxBase64,
              signature: execData.signature,
              status: 'confirmed',
              updated_at: new Date().toISOString(),
            })
            .eq('id', execRow.id);
        }

        await supabaseAdmin.from('incident_log').insert({
          severity: 'info',
          title: `Bot executed ${side} via Jupiter /execute`,
          details: {
            signature: execData.signature,
            backend: 'jupiter',
            inputMint, outputMint,
            inAmount: order.inAmount, outAmount: order.outAmount,
            router: order.router, mode: order.mode,
          },
        });

        return NextResponse.json({
          status: 'confirmed',
          executionId: execRow?.id ?? null,
          signature: execData.signature,
          slot: execData.slot,
          backend: 'jupiter',
          quote: {
            inputMint: order.inputMint, outputMint: order.outputMint,
            inAmount: order.inAmount, outAmount: order.outAmount,
            priceImpact: order.priceImpact,
            router: order.router,
            slippageBps: order.slippageBps ?? slippage,
          },
        });

      } else {
        // ── HELIUS MODE: Sign + send via Helius Sender / RPC ──
        // Pre-submit simulation (same rationale as Jupiter path). Helius Sender
        // uses skipPreflight=true, so a bad tx would otherwise be submitted and
        // we'd only discover the failure after the network round-trip.
        try {
          const resolvedNetwork = network === 'mainnet' ? 'mainnet' : 'devnet';
          const simConn = getConnectionForNetwork(resolvedNetwork);
          const txBytes = Buffer.from(orderTransaction, 'base64');
          const vtx = VersionedTransaction.deserialize(txBytes);
          const sim = await simConn.simulateTransaction(vtx, {
            sigVerify: false,
            replaceRecentBlockhash: false,
            commitment: 'processed',
          });
          if (sim.value.err) {
            const simErr = typeof sim.value.err === 'string' ? sim.value.err : JSON.stringify(sim.value.err);
            console.error('[trade/execute] Helius pre-submit simulation FAILED:', simErr, sim.value.logs?.slice(-5));

            if (execRow?.id) {
              await supabaseAdmin.from('execution_attempts')
                .update({ status: 'failed', updated_at: new Date().toISOString() })
                .eq('id', execRow.id);
            }

            await supabaseAdmin.from('incident_log').insert({
              severity: 'error',
              title: `Helius pre-submit simulation failed: ${simErr}`,
              details: {
                backend: 'helius',
                simulationError: simErr,
                logs: sim.value.logs?.slice(-10) ?? [],
                inputMint,
                outputMint,
              },
            });

            return NextResponse.json({
              error: `Simulation failed (tx would fail on-chain): ${simErr}`,
              logs: sim.value.logs?.slice(-5) ?? [],
              backend: 'helius',
            }, { status: 400 });
          }
        } catch (simEx) {
          console.warn('[trade/execute] Helius simulation call failed, proceeding:', (simEx as Error).message);
        }

        const result = await signAndSendTransaction(orderTransaction, resolvedWallet, orderLastValidBlockHeight, network);

        if (execRow?.id) {
          await supabaseAdmin.from('execution_attempts')
            .update({
              signed_tx_base64: orderTransaction,
              signature: result.signature,
              status: 'confirmed',
              updated_at: new Date().toISOString(),
            })
            .eq('id', execRow.id);
        }

        await supabaseAdmin.from('incident_log').insert({
          severity: 'info',
          title: `Bot executed ${side} via Helius Sender`,
          details: {
            signature: result.signature,
            slot: result.slot,
            backend: 'helius',
            inputMint, outputMint,
            inAmount: order.inAmount, outAmount: order.outAmount,
            router: order.router,
          },
        });

        return NextResponse.json({
          status: 'confirmed',
          executionId: execRow?.id ?? null,
          signature: result.signature,
          slot: result.slot,
          backend: 'helius',
          quote: {
            inputMint: order.inputMint, outputMint: order.outputMint,
            inAmount: order.inAmount, outAmount: order.outAmount,
            priceImpact: order.priceImpact,
            router: order.router,
            slippageBps: order.slippageBps ?? slippage,
          },
        });
      }
    }

    // ── Client signing mode: return serialized tx ──
    if (execRow?.id) {
      await supabaseAdmin
        .from('execution_attempts')
        .update({
          signed_tx_base64: orderTransaction,
          status: 'awaiting_signature',
          updated_at: new Date().toISOString(),
        })
        .eq('id', execRow.id);
    }

    return NextResponse.json({
      status: 'awaiting_signature',
      executionId: execRow?.id ?? null,
      swapTransaction: orderTransaction,
      requestId, // Client needs this if they want to use /execute
      lastValidBlockHeight: order.lastValidBlockHeight,
      quote: {
        inputMint: order.inputMint, outputMint: order.outputMint,
        inAmount: order.inAmount, outAmount: order.outAmount,
        priceImpact: order.priceImpact,
        router: order.router,
        slippageBps: order.slippageBps ?? slippage,
      },
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Execution failed';
    console.error('[trade/execute] execution error:', err);

    if (execRow?.id) {
      await supabaseAdmin
        .from('execution_attempts')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', execRow.id);
    }

    return NextResponse.json({ error: `Execution failed: ${errMsg}` }, { status: 502 });
  }
}
