import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { getJupiterKeyStatus } from '@/lib/jupiter/keys';

/**
 * GET /api/jupiter/keys
 *
 * Returns a diagnostic snapshot of which Jupiter keys are configured.
 *
 * *** NEVER returns the raw key value. *** Only label, configured flag,
 * org ID (not a secret), and role.
 *
 * Shape:
 *   [
 *     { label: 'KNIGHT1', configured: true,  orgId: '...', role: 'trade + data' },
 *     { label: 'KNIGHT2', configured: false, orgId: '',    role: 'data only' },
 *   ]
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  return NextResponse.json({ keys: getJupiterKeyStatus() });
}
