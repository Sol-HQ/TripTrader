/**
 * POST /api/alerts/push
 * Body: { level: 'info'|'success'|'warning'|'alert', title, body?, scope? }
 *
 * Relays a notification to every configured phone-push provider (Telegram
 * for now). The browser hits this from lib/toast.ts whenever an alert-
 * level toast fires, so the operator gets pinged on their phone even when
 * the ops-console tab is closed.
 *
 * Rate-limited in memory to 30 pushes/min per IP to prevent accidental
 * loops (rule fires twice per tick, etc.).
 */

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { dispatchPush, type PushLevel } from '@/lib/alerts/push';

export const runtime = 'nodejs';

const VALID_LEVELS: PushLevel[] = ['info', 'success', 'warning', 'alert'];

// Simple sliding-window limiter keyed by IP. Process-scoped; resets on
// dev-server restart. Good enough as a cheap safety net.
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 30;
const rateState = new Map<string, number[]>();

function consumeRate(ip: string): { ok: boolean; retryAfterMs?: number } {
  const now = Date.now();
  const list = rateState.get(ip) ?? [];
  const fresh = list.filter((t) => now - t < RATE_WINDOW_MS);
  if (fresh.length >= RATE_MAX) {
    const oldest = fresh[0];
    return { ok: false, retryAfterMs: RATE_WINDOW_MS - (now - oldest) };
  }
  fresh.push(now);
  rateState.set(ip, fresh);
  return { ok: true };
}

export async function POST(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  // Request.ip isn't standard in Next 15 — pull the first forwarded hop.
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    'local';
  const rate = consumeRate(ip);
  if (!rate.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: 'rate limited',
        retryAfterMs: rate.retryAfterMs,
      },
      { status: 429 },
    );
  }

  let body: {
    level?: string;
    title?: string;
    body?: string;
    scope?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const level = body?.level as PushLevel;
  if (!VALID_LEVELS.includes(level)) {
    return NextResponse.json(
      { ok: false, error: `level must be one of ${VALID_LEVELS.join(',')}` },
      { status: 400 },
    );
  }
  const title = String(body?.title ?? '').trim();
  if (!title || title.length > 200) {
    return NextResponse.json(
      { ok: false, error: 'title required, \u2264200 chars' },
      { status: 400 },
    );
  }

  const result = await dispatchPush({
    level,
    title,
    body: body?.body ? String(body.body).slice(0, 1000) : undefined,
    scope: body?.scope ? String(body.scope).slice(0, 40) : undefined,
  });

  return NextResponse.json({ ok: true, ...result });
}

export async function GET(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  // Status probe — lets the UI show "Telegram push: configured/off".
  const configured = {
    telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
  };
  return NextResponse.json({
    ok: true,
    enabled: process.env.PUSH_ENABLED !== '0',
    minLevel: process.env.PUSH_MIN_LEVEL ?? 'alert',
    providers: configured,
  });
}
