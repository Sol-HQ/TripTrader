import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { assertCanSign } from '@/lib/signing-guard';
import { shouldProxySigningToTradingHost, forwardRequestToTradingHost } from '@/lib/trading-host-proxy';
import { getExecutionGateState, liveExecutionHardBlocked } from '@/lib/execution-gate';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getWalletConfig } from '@/lib/wallet-manager';

/**
 * POST /api/wallet/send
 *
 * Send SOL between internal wallets only.
 * SECURITY: External/arbitrary addresses are blocked.
 * Accepts destination as 'trading', 'funding', or 'cold'.
 *
 * Body: {
 *   from: 'trading' | 'funding',
 *   destination: 'trading' | 'funding' | 'cold',
 *   amountSol: number,
 * }
 */
export async function POST(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;
  if (shouldProxySigningToTradingHost()) {
    return forwardRequestToTradingHost(req, '/api/wallet/send');
  }
  const signErr = assertCanSign();
  if (signErr) return signErr;

  const gates = await getExecutionGateState();
  if (liveExecutionHardBlocked(gates)) {
    return NextResponse.json(
      { error: 'Internal sends are blocked: kill switch or circuit breaker is active (Autopilot → Safety).' },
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

  if (!from || !destination || !amountSol) {
    return NextResponse.json(
      { error: 'Missing required fields: from, destination, amountSol' },
      { status: 400 },
    );
  }

  if (!['trading', 'funding'].includes(from)) {
    return NextResponse.json({ error: 'from must be trading or funding' }, { status: 400 });
  }

  // SECURITY: Only internal wallet aliases are allowed — no arbitrary addresses
  if (!['trading', 'funding', 'cold'].includes(destination)) {
    return NextResponse.json(
      { error: 'Destination must be trading, funding, or cold — external addresses are blocked' },
      { status: 403 },
    );
  }

  const amount = Number(amountSol);
  if (isNaN(amount) || amount <= 0 || amount > 100) {
    return NextResponse.json({ error: 'Invalid amount (must be 0 < amount ≤ 100 SOL)' }, { status: 400 });
  }

  const config = getWalletConfig();
  const fromConfigured = from === 'trading' ? config.tradingKeyConfigured : config.fundingKeyConfigured;
  if (!fromConfigured) {
    return NextResponse.json({ error: `${from} wallet private key not configured` }, { status: 400 });
  }

  // Build a simple SystemProgram.transfer instruction
  // We use @solana/web3.js to build the transaction
  try {
    const { Connection, PublicKey, SystemProgram, Transaction, Keypair } = await import('@solana/web3.js');
    const bs58 = await import('bs58');

    // Resolve internal wallet alias to actual address
    let destAddr: string;
    if (destination === 'trading') {
      destAddr = config.tradingAddress ?? '';
    } else if (destination === 'funding') {
      destAddr = config.fundingAddress ?? '';
    } else if (destination === 'cold') {
      destAddr = process.env.COLD_WALLET_ADDRESS ?? '';
    } else {
      return NextResponse.json({ error: 'Invalid destination' }, { status: 400 });
    }
    if (!destAddr) {
      return NextResponse.json({ error: `${destination} wallet address not configured` }, { status: 400 });
    }

    const rpcUrl = network === 'mainnet'
      ? (
        process.env.HELIUS_MAINNET_RPC_URL
        || process.env.NEXT_PUBLIC_HELIUS_MAINNET_RPC_URL
        || 'https://api.mainnet-beta.solana.com'
      )
      : (
        process.env.HELIUS_DEVNET_RPC_URL
        || process.env.HELIUS_RPC_URL
        || process.env.SOLANA_RPC_URL
        || process.env.NEXT_PUBLIC_HELIUS_DEVNET_RPC_URL
        || 'https://api.devnet.solana.com'
      );
    const connection = new Connection(rpcUrl, 'confirmed');

    const fromKey = from === 'trading'
      ? process.env.TRADING_WALLET_PRIVATE_KEY
      : process.env.FUNDING_WALLET_PRIVATE_KEY;

    if (!fromKey) {
      return NextResponse.json({ error: `${from} wallet key not found in environment` }, { status: 500 });
    }

    const keypair = Keypair.fromSecretKey(bs58.default.decode(fromKey));
    const destPubkey = new PublicKey(destAddr);
    const lamports = Math.floor(amount * 1e9);

    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: keypair.publicKey,
        toPubkey: destPubkey,
        lamports,
      })
    );

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
    tx.recentBlockhash = blockhash;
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
      signature = await connection.sendRawTransaction(tx.serialize(), {
        skipPreflight: false,
        maxRetries: 3,
      });
    }

    await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');

    // Log the send
    // Log the send (best effort — don't fail the response if logging fails)
    try {
      await supabaseAdmin.from('incident_log').insert({
        severity: 'info',
        source: 'wallet-send',
        message: `Sent ${amount} SOL from ${from} to ${destination.slice(0, 8)}...`,
        meta: { signature, from, destination, amountSol: amount },
      });
    } catch { /* logging is best-effort */ }

    return NextResponse.json({
      status: 'confirmed',
      signature,
      from: keypair.publicKey.toBase58(),
      destination,
      amountSol: amount,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Send failed';
    console.error('[wallet/send] error:', err);
    return NextResponse.json({ error: errMsg }, { status: 502 });
  }
}
