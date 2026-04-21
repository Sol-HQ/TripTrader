import { NextResponse } from 'next/server';

/**
 * Signing safety guard.
 *
 * Refuses to sign or send a Solana transaction if the server process is
 * running on Vercel. Wallet private keys must live only on PRIMARY (the
 * operator's dev machine). The serverless Vercel runtime is multi-tenant,
 * shared, and short-lived — not a place for key material.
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
          'Signing is not permitted on this host. Run ops-console locally on PRIMARY (pnpm dev at :3100). See LEARNING-NOTES.md §4 for wallet-key architecture.',
      },
      { status: 503 },
    );
  }
  return null;
}
