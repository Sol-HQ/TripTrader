import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { assertCanSign } from '@/lib/signing-guard';
import { shouldProxySigningToTradingHost, forwardRequestToTradingHost } from '@/lib/trading-host-proxy';
import { getExecutionGateState, liveExecutionHardBlocked } from '@/lib/execution-gate';
import {
  getTradingKeypair,
  getFundingKeypair,
  getConnectionForNetwork,
  getColdWalletAddress,
  getFundingAddress,
  getTradingPublicKey,
} from '@/lib/wallet-manager';
import {
  PublicKey,
  SystemProgram,
  Transaction,
  LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import { supabaseAdmin } from '@/lib/supabase-admin';

/**
 * POST /api/wallet/transfer
 *
 * Transfer SOL between configured wallets.
 *
 * Body: {
 *   from: 'trading' | 'funding',        // source wallet (must have private key)
 *   destination: 'cold' | 'funding' | 'trading' | string (base58),
 *   amountSol: number,
 * }
 *
 * SECURITY:
 *   - Only wallets with configured private keys can send.
 *   - Destination is validated against configured addresses.
 *   - Max 100 SOL per transfer.
 *   - All transfers are logged to incident_log.
 */
export async function POST(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;
  if (shouldProxySigningToTradingHost()) {
    return forwardRequestToTradingHost(req, '/api/wallet/transfer');
  }
  const signErr = assertCanSign();
  if (signErr) return signErr;

  const gates = await getExecutionGateState();
  if (liveExecutionHardBlocked(gates)) {
    return NextResponse.json(
      { error: 'Transfers are blocked: kill switch or circuit breaker is active (Autopilot → Safety).' },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { from, destination, amountSol } = body as {
    from?: string;
    destination?: string;
    amountSol?: number;
  };
  const network: 'devnet' | 'mainnet' =
    (body as { network?: string }).network === 'mainnet' ? 'mainnet' : 'devnet';

  if (!destination || !amountSol || amountSol <= 0) {
    return NextResponse.json(
      { error: 'destination and positive amountSol required' },
      { status: 400 },
    );
  }

  // Resolve destination address
  let destAddress: string;
  if (destination === 'cold') {
    const cold = getColdWalletAddress();
    if (!cold) {
      return NextResponse.json({ error: 'COLD_WALLET_ADDRESS not configured' }, { status: 400 });
    }
    destAddress = cold;
  } else if (destination === 'funding') {
    const funding = getFundingAddress();
    if (!funding) {
      return NextResponse.json({ error: 'Funding wallet not configured' }, { status: 400 });
    }
    destAddress = funding;
  } else if (destination === 'trading') {
    try {
      destAddress = getTradingPublicKey();
    } catch {
      return NextResponse.json({ error: 'Trading wallet not configured' }, { status: 400 });
    }
  } else {
    // External address — only allowed on devnet for testing
    if (network === 'mainnet') {
      return NextResponse.json(
        { error: 'External address transfers are disabled on mainnet — use cold, funding, or trading' },
        { status: 403 },
      );
    }
    // Validate base58 public key format
    try {
      new PublicKey(destination);
    } catch {
      return NextResponse.json(
        { error: 'Invalid destination address — must be a valid Solana base58 public key' },
        { status: 400 },
      );
    }
    destAddress = destination;
  }

  // Resolve source keypair
  const sourceRole = from ?? 'trading';
  let sourceKeypair;
  if (sourceRole === 'funding') {
    sourceKeypair = getFundingKeypair();
    if (!sourceKeypair) {
      return NextResponse.json({ error: 'Funding wallet private key not configured' }, { status: 400 });
    }
  } else {
    try {
      sourceKeypair = getTradingKeypair();
    } catch {
      return NextResponse.json({ error: 'Trading wallet private key not configured' }, { status: 400 });
    }
  }

  // Prevent sending to self
  if (sourceKeypair.publicKey.toBase58() === destAddress) {
    return NextResponse.json({ error: 'Cannot transfer to the same wallet' }, { status: 400 });
  }

  // Safety: max 100 SOL per transfer
  if (amountSol > 100) {
    return NextResponse.json(
      { error: 'Transfer exceeds 100 SOL safety limit. Adjust manually if needed.' },
      { status: 400 },
    );
  }

  try {
    const keypair = sourceKeypair;
    const conn = getConnectionForNetwork(network);
    const lamports = Math.floor(amountSol * LAMPORTS_PER_SOL);

    // Check balance first
    const balance = await conn.getBalance(keypair.publicKey);
    if (balance < lamports + 5000) {
      return NextResponse.json(
        { error: `Insufficient balance: ${balance / LAMPORTS_PER_SOL} SOL` },
        { status: 400 },
      );
    }

    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: keypair.publicKey,
        toPubkey: new PublicKey(destAddress),
        lamports,
      }),
    );

    const latestBlockhash = await conn.getLatestBlockhash();
    tx.recentBlockhash = latestBlockhash.blockhash;
    tx.feePayer = keypair.publicKey;
    tx.sign(keypair);

    // Use Helius Sender for faster landing when available (mainnet only — sender is mainnet)
    const senderUrl = process.env.HELIUS_SENDER_URL;
    const apiKey = process.env.HELIUS_API_KEY;
    let signature: string;

    if (senderUrl && apiKey && network === 'mainnet') {
      const rawTx = tx.serialize().toString('base64');
      const res = await fetch(`${senderUrl}?api-key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 1,
          method: 'sendTransaction',
          params: [rawTx, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }],
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const json = await res.json() as { result?: string; error?: { message: string } };
      if (json.error) throw new Error(`Helius Sender: ${json.error.message}`);
      signature = json.result!;
    } else {
      signature = await conn.sendRawTransaction(tx.serialize(), {
        skipPreflight: false,
        maxRetries: 3,
      });
    }

    await conn.confirmTransaction({
      signature,
      blockhash: latestBlockhash.blockhash,
      lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
    });

    // Log the transfer
    await supabaseAdmin.from('incident_log').insert({
      severity: 'info',
      source: 'wallet-transfer',
      message: `Transferred ${amountSol} SOL from trading wallet to ${destination === 'cold' || destination === 'funding' ? destination : 'address'}: ${destAddress}`,
      meta: {
        signature,
        from: keypair.publicKey.toBase58(),
        to: destAddress,
        amountSol,
        lamports,
      },
    });

    return NextResponse.json({
      status: 'confirmed',
      signature,
      from: keypair.publicKey.toBase58(),
      to: destAddress,
      amountSol,
    });
  } catch (err) {
    console.error('[wallet/transfer] error:', err);
    const errMsg = err instanceof Error ? err.message : 'Unknown error';

    // Log failure (ignore logging errors)
    try {
      await supabaseAdmin.from('incident_log').insert({
        severity: 'error',
        source: 'wallet-transfer',
        message: `Transfer failed: ${errMsg}`,
        meta: { destination: destAddress, amountSol },
      });
    } catch { /* ignore */ }

    return NextResponse.json({ error: `Transfer failed: ${errMsg}` }, { status: 502 });
  }
}
