/**
 * /api/deploy → ops-console proxy to TEO gateway /api/deploy.
 *
 * - PIN-gated via requireAuth (operator only).
 * - Streams the SSE event-stream straight from the gateway to the browser.
 * - For non-streaming clients (the slash command), pass `{ stream: false }`
 *   in the body and you'll get a single JSON response.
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

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* empty body OK */ }
  // Default trigger to manual when proxied through the UI.
  if (!body.trigger) body.trigger = 'manual';

  const wantsStream = body.stream !== false;
  const upstream = await fetch(`${cfg.url}/api/deploy`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.key}`,
      Accept: wantsStream ? 'text/event-stream' : 'application/json',
    },
    body: JSON.stringify(body),
    // No client timeout — deploys can take minutes. The gateway has its own 30-min lock timeout.
  }).catch((err) => {
    return NextResponse.json({ ok: false, error: `Gateway unreachable: ${err instanceof Error ? err.message : err}` }, { status: 502 });
  });

  if (upstream instanceof NextResponse) return upstream;

  if (wantsStream && upstream.body) {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  }

  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' },
  });
}

export async function GET(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;
  const cfg = getTeoConfig();
  if (cfg.source === 'none') {
    return NextResponse.json({ ok: false, error: 'TEO gateway not configured' }, { status: 503 });
  }
  const upstream = await fetch(`${cfg.url}/api/deploy/status`, {
    headers: { Authorization: `Bearer ${cfg.key}` },
    signal: AbortSignal.timeout(5_000),
  }).catch((err) => NextResponse.json({ ok: false, error: `Gateway unreachable: ${err instanceof Error ? err.message : err}` }, { status: 502 }));
  if (upstream instanceof NextResponse) return upstream;
  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' },
  });
}
