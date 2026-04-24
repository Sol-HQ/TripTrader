/**
 * Helius webhook receiver.
 *
 * Configured at HELIUS_WEBHOOK_URL → https://www.iozone.dev/api/webhook/helius
 *
 * Security model:
 *   Helius "Standard" webhooks support an optional "Authorization Header"
 *   field in the webhook config. Whatever string is set there is sent
 *   verbatim in the `Authorization` header on every webhook POST. We
 *   compare it to HELIUS_WEBHOOK_SECRET using timingSafeEqual.
 *
 *   Without HELIUS_WEBHOOK_SECRET set we return 503 — refusing to accept
 *   any payload until the operator configures the shared secret. This
 *   prevents an attacker from forging balance / transaction events to
 *   manipulate the bot.
 *
 * Behaviour today:
 *   This is a *receiver stub*. It validates the auth header, then logs
 *   the event count to incident_log and returns 200 fast (Helius retries
 *   on >5 s response). No event-driven trading logic is wired in yet.
 *   That's a deliberate seam for future work — the previous architecture
 *   pulled price/balance via polling, and we don't want to act on Helius
 *   events until the dedup + ordering story is designed.
 */

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function verifyAuthHeader(secret: string, header: string | null): boolean {
  if (!header) return false;
  try {
    const a = Buffer.from(header);
    const b = Buffer.from(secret);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const secret = (process.env.HELIUS_WEBHOOK_SECRET ?? '').trim();
  if (!secret) {
    // Don't leak that the secret isn't configured — just refuse cleanly.
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 503 });
  }

  const provided = req.headers.get('authorization');
  if (!verifyAuthHeader(secret, provided)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // Helius webhooks deliver an array of events per POST.
  const events = Array.isArray(body) ? body : [body];
  const count = events.length;

  // Best-effort observability — never block the ack on logging.
  try {
    await supabaseAdmin.from('incident_log').insert({
      severity: 'info',
      title: `Helius webhook received: ${count} event(s)`,
      details: {
        count,
        firstType:
          typeof events[0] === 'object' && events[0] !== null
            ? (events[0] as { type?: string }).type ?? null
            : null,
      },
    });
  } catch (err) {
    console.warn(
      '[helius-webhook] log insert failed:',
      err instanceof Error ? err.message : err,
    );
  }

  return NextResponse.json({ ok: true, accepted: count });
}

// Helius will sometimes ping with HEAD/GET on URL validation. Respond 200.
export async function GET() {
  return NextResponse.json({ ok: true, message: 'Helius webhook receiver online' });
}
