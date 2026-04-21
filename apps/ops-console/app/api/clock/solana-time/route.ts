/**
 * GET /api/clock/solana-time
 *
 * Returns a TimeSyncSnapshot comparing local UTC to Solana's reported
 * blockTime. Used by the master-clock UI (every 30s) and, in future,
 * by the trading bot's TimeSync service.
 *
 * Why server-side (not a client RPC call):
 *   - Keeps the RPC URL / API key off the browser.
 *   - Can be rate-limited / cached in one place if polling gets heavy.
 *   - Lets the hook live inside the SitePin-gated area without leaking creds.
 *
 * No signing, so no wallet guard — only requireAuth().
 */

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { getConnectionForNetwork } from '@/lib/wallet-manager';
import type { TimeSyncSnapshot } from '@/lib/master-clock/types';

const HEALTHY_DRIFT_MS = 5_000;

function resolveNetwork(): 'devnet' | 'mainnet' {
  const n = process.env.NEXT_PUBLIC_NETWORK_MODE;
  return n === 'mainnet' ? 'mainnet' : 'devnet';
}

export async function GET(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const network = resolveNetwork();
  const t0 = Date.now();

  try {
    const conn = getConnectionForNetwork(network);
    const slot = await conn.getSlot('confirmed');
    const blockTimeSec = await conn.getBlockTime(slot);
    const t1 = Date.now();

    if (blockTimeSec == null) {
      return NextResponse.json(
        {
          error: 'Solana RPC returned null blockTime for current slot',
          network,
        },
        { status: 503 },
      );
    }

    // Midpoint of our RPC roundtrip is our best estimate of "when blockTime
    // represents". Not perfect, but removes half the roundtrip bias.
    const sampledAtMs = Math.round((t0 + t1) / 2);
    const solanaUtcMs = blockTimeSec * 1_000;
    const driftMs = solanaUtcMs - sampledAtMs;

    const snap: TimeSyncSnapshot = {
      sampledAtMs,
      utcMs: sampledAtMs,
      solanaUtcMs,
      driftMs,
      slot,
      healthy: Math.abs(driftMs) < HEALTHY_DRIFT_MS,
      healthyDriftMs: HEALTHY_DRIFT_MS,
      rpcLatencyMs: t1 - t0,
    };

    return NextResponse.json({ ok: true, network, snapshot: snap });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        ok: false,
        error: 'Failed to reach Solana RPC',
        detail: msg,
        network,
        rpcLatencyMs: Date.now() - t0,
      },
      { status: 502 },
    );
  }
}
