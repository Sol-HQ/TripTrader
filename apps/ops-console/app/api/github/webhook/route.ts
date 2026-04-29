/**
 * GitHub webhook → Optimus deploy.
 *
 * Public endpoint (intentionally — GitHub posts here over the open internet
 * via the existing Cloudflare tunnel at https://knightrader.space/api/github/webhook).
 *
 * Security:
 *   - Verifies X-Hub-Signature-256 (HMAC-SHA256 of the raw body using
 *     GITHUB_WEBHOOK_SECRET) using a constant-time compare.
 *   - Only acts on `push` events to refs/heads/main.
 *   - Then forwards to the LAN gateway /api/deploy with the gateway Bearer key.
 *
 * The browser never touches this endpoint — it's webhook-to-server only.
 */

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { getTeoConfig } from '@/lib/teo-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const DELIVERY_TTL_MS = 10 * 60_000;
const seenDeliveries = new Map<string, number>();

function hasReplay(deliveryId: string, now = Date.now()): boolean {
  // Best-effort in-memory replay guard; sufficient for immediate duplicate retries.
  for (const [id, ts] of seenDeliveries.entries()) {
    if (now - ts > DELIVERY_TTL_MS) seenDeliveries.delete(id);
  }
  return seenDeliveries.has(deliveryId);
}

function verifySignature(secret: string, rawBody: string, header: string | null): boolean {
  if (!header || !header.startsWith('sha256=')) return false;
  const provided = header.slice('sha256='.length).trim();
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  try {
    const a = Buffer.from(provided, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const secret = (process.env.GITHUB_WEBHOOK_SECRET ?? '').trim();
  if (!secret) {
    // Don't leak that the secret isn't set — return 503 like any other "not configured" path.
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 503 });
  }

  const rawBody = await req.text();
  const sig = req.headers.get('x-hub-signature-256');
  if (!verifySignature(secret, rawBody, sig)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const event = req.headers.get('x-github-event') ?? '';
  const delivery = req.headers.get('x-github-delivery')?.trim() ?? '';
  if (!delivery) {
    return NextResponse.json({ error: 'Missing delivery id' }, { status: 400 });
  }
  if (hasReplay(delivery)) {
    return NextResponse.json({ ok: true, replay: true, delivery });
  }

  if (event === 'ping') {
    return NextResponse.json({ ok: true, pong: true });
  }
  if (event !== 'push') {
    return NextResponse.json({ ok: true, ignored: `event:${event}` });
  }

  let payload: { ref?: string; after?: string; pusher?: { name?: string }; head_commit?: { id?: string; message?: string } };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const ref = payload.ref ?? '';
  if (ref !== 'refs/heads/main') {
    return NextResponse.json({ ok: true, ignored: `ref:${ref}` });
  }

  const targetSha = payload.after ?? payload.head_commit?.id;
  const triggeredBy = payload.pusher?.name ? `gh:${payload.pusher.name}` : 'gh:webhook';

  const cfg = getTeoConfig();
  if (cfg.source === 'none') {
    return NextResponse.json({ error: 'TEO gateway not configured on this host' }, { status: 503 });
  }

  // Fire-and-forget: respond to GitHub fast (5s timeout on their side), let the
  // deploy run in the background. We do NOT stream SSE back to GitHub.
  const body = JSON.stringify({
    trigger: 'webhook',
    triggeredBy,
    targetSha,
    stream: false,
  });
  // Intentionally not awaiting — the deploy can take minutes; we want to ack the webhook.
  void fetch(`${cfg.url}/api/deploy`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.key}`,
    },
    body,
    // Long timeout — but we don't await, so this is just an upper bound on the connection.
    signal: AbortSignal.timeout(30 * 60_000),
  }).catch((err) => {
    console.warn('[github-webhook] forward to gateway failed:', err instanceof Error ? err.message : err);
  });

  // Mark processed only after forwarding has been successfully scheduled.
  seenDeliveries.set(delivery, Date.now());
  return NextResponse.json({ ok: true, accepted: true, targetSha, triggeredBy });
}
