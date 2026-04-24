/**
 * /api/db-push → ops-console proxy to TEO gateway /api/db-push.
 *
 * Migrations are NEVER auto-applied by the deploy pipeline. The operator
 * (or a /db-push slash command) must hit this endpoint with the
 * { confirm: "PUSH-MIGRATIONS" } body to actually run `supabase db push`.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { getTeoConfig } from '@/lib/teo-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;
  const cfg = getTeoConfig();
  if (cfg.source === 'none') {
    return NextResponse.json({ ok: false, error: 'TEO gateway not configured' }, { status: 503 });
  }
  let body: unknown = {};
  try { body = await req.json(); } catch { /* empty OK */ }
  const upstream = await fetch(`${cfg.url}/api/db-push`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.key}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  }).catch((err) => NextResponse.json({ ok: false, error: `Gateway unreachable: ${err instanceof Error ? err.message : err}` }, { status: 502 }));
  if (upstream instanceof NextResponse) return upstream;
  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' },
  });
}
