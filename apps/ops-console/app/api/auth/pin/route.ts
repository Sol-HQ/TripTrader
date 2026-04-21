/**
 * PIN session endpoint — server-side verification of SITE_PIN that
 * issues an HttpOnly cookie. Closes F5/F6/F13/F38:
 *
 *   F5  — PIN was being compared in browser JS with NEXT_PUBLIC_SITE_PIN.
 *   F6  — NEXT_PUBLIC_SITE_PIN leaked the PIN into the Vercel bundle.
 *   F13 — /api/chart/stream (SSE) could not send an Authorization header.
 *   F38 — no server-side confirmation of PIN validity for UI gate.
 *
 * Flow:
 *   - POST  { pin }  → verifies via timingSafeEqual against SITE_PIN,
 *                      sets HttpOnly `kt_auth` cookie with a 24h HMAC
 *                      token (pin never stored in cookie).
 *   - GET            → returns { authenticated: boolean } based on the
 *                      incoming cookie. Lets the gate skip the PIN prompt
 *                      on page reload without trusting client-only state.
 *   - DELETE         → clears the cookie (logout / idle-timeout re-lock).
 *
 * Rate-limited in-memory per IP so we don't become a PIN oracle.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { timingSafeEqual } from 'crypto';
import {
  SESSION_COOKIE_NAME,
  DEFAULT_TTL_SECONDS,
  issueSessionToken,
  verifySessionToken,
} from '@/lib/session-cookie';

const SITE_PIN = process.env.SITE_PIN ?? '';

// Per-IP rate-limit: 10 attempts per 60s. We keep this in module memory;
// Vercel cold-start resets, which is fine for this UX (the cookie does
// the heavy lifting once issued).
const attempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 60_000;

function clientIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    'unknown'
  );
}

function rateLimitHit(ip: string, now = Date.now()): boolean {
  const cur = attempts.get(ip);
  if (!cur || cur.resetAt < now) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  cur.count += 1;
  return cur.count > MAX_ATTEMPTS;
}

function matchesPin(attempt: string, pin: string): boolean {
  if (!pin || !attempt) return false;
  try {
    const a = Buffer.from(attempt, 'utf-8');
    const b = Buffer.from(pin, 'utf-8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function cookieFromRequest(req: NextRequest): string | null {
  return req.cookies.get(SESSION_COOKIE_NAME)?.value ?? null;
}

export async function POST(req: NextRequest) {
  if (!SITE_PIN) {
    return NextResponse.json(
      { error: 'Server not configured — SITE_PIN missing' },
      { status: 503 },
    );
  }

  const ip = clientIp(req);
  if (rateLimitHit(ip)) {
    return NextResponse.json(
      { error: 'Too many attempts. Wait a minute and try again.' },
      { status: 429 },
    );
  }

  let body: { pin?: unknown } = {};
  try {
    body = (await req.json()) as { pin?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const pin = typeof body.pin === 'string' ? body.pin : '';
  if (!matchesPin(pin, SITE_PIN)) {
    return NextResponse.json({ error: 'Incorrect PIN' }, { status: 401 });
  }

  const token = issueSessionToken(SITE_PIN);
  const res = NextResponse.json({ ok: true, ttlSeconds: DEFAULT_TTL_SECONDS });
  // Secure cookie policy:
  //   HttpOnly — JS cannot read (defense vs. XSS exfil)
  //   Secure   — HTTPS only (skipped on localhost where protocol is http)
  //   SameSite=Lax — same-origin fetches/EventSource get the cookie;
  //                  cross-origin form POSTs do not.
  //   Path=/   — covers all API + page routes under this origin.
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: DEFAULT_TTL_SECONDS,
  });
  return res;
}

export async function GET(req: NextRequest) {
  const token = cookieFromRequest(req);
  if (!SITE_PIN) {
    // In local dev with ALLOW_UNAUTHED_LOCAL=1 we report "authenticated"
    // so the gate doesn't prompt. requireAuth() enforces the same logic
    // server-side for API routes, so this stays consistent.
    const localBypass =
      process.env.NODE_ENV !== 'production' &&
      !process.env.VERCEL &&
      !process.env.VERCEL_ENV &&
      process.env.ALLOW_UNAUTHED_LOCAL === '1';
    return NextResponse.json({
      authenticated: localBypass,
      configured: false,
    });
  }
  const ok = !!token && verifySessionToken(token, SITE_PIN);
  return NextResponse.json({ authenticated: ok, configured: true });
}

export async function DELETE(req: NextRequest) {
  const res = NextResponse.json({ ok: true });
  // We can't reliably clear the PIN cookie without setting Path, so we
  // mirror the issue-path options.
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  // Reference `req` to silence no-unused-vars without changing the export
  // shape Next expects.
  void req;
  return res;
}
