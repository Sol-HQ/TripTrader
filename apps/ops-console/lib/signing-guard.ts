import { NextResponse } from 'next/server';

/**
 * Signing safety guard.
 *
 * Refuses to sign or send a Solana transaction if the server process is
 * running on Vercel. Signing routes on Vercel should **return early** and
 * `forwardRequestToTradingHost` (see `lib/trading-host-proxy.ts`) so keys
 * stay on the trading machine. Any route that still calls this on Vercel
 * without that proxy is blocked. Wallet private keys must not be loaded
 * in serverless. The Vercel runtime is multi-tenant, shared, and short‑lived.
 *
 * This is a hard boundary, independent of requireAuth. Even a perfectly
 * authenticated request cannot bypass it: if the process is on Vercel, it
 * returns 503 before any key is touched.
 *
 * Call at the top of any route that signs a transaction, immediately after
 * the requireAuth check. Returns a 503 Response if unsafe, null if safe.
 *
 * Usage:
 *   const authErr = requireAuth(req);
 *   if (authErr) return authErr;
 *   const signErr = assertCanSign();
 *   if (signErr) return signErr;
 *   // ...proceed to build/sign/send...
 *
 * Currently applied to:
 *   - /api/trade/execute
 *   - /api/wallet/send
 *   - /api/wallet/transfer
 */
export function assertCanSign(): NextResponse | null {
  if (process.env.VERCEL || process.env.VERCEL_ENV) {
    return NextResponse.json(
      {
        error:
          'Signing is not permitted on this host. Use ops-console on your trading host (e.g. TEO) or run it locally (pnpm dev). The hosted site is read-only for signing. See LEARNING-NOTES for wallet architecture.',
      },
      { status: 503 },
    );
  }
  return null;
}
