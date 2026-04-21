import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import {
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from './session-cookie';

/**
 * Server-side API authentication.
 *
 * Accepts EITHER:
 *   1. `Authorization: Bearer <SITE_PIN>` header — used by client JS that
 *      can read `NEXT_PUBLIC_SITE_PIN`. Legacy; prefer the cookie path.
 *   2. `kt_auth` cookie — HMAC-signed session token issued by
 *      `POST /api/auth/pin` after verifying the PIN server-side. Works
 *      with EventSource/SSE (which can't set custom headers).
 *
 * Fail-closed behavior in priority order:
 *   a. `SITE_PIN` not set AND `ALLOW_UNAUTHED_LOCAL=1` AND local dev
 *      (NODE_ENV != 'production' && !VERCEL/VERCEL_ENV) → allow.
 *   b. `SITE_PIN` not set AND local dev only → 503 with explicit hint
 *      (so the dev isn't confused about why their requests 503 —
 *      previously this auto-allowed which contradicted the `.env.example`).
 *   c. `SITE_PIN` not set on Vercel/production → 503 (unchanged).
 *   d. Bearer matches → allow.
 *   e. Cookie HMAC matches → allow.
 *   f. Otherwise → 401.
 *
 * Closes F6 (shared bundle secret) **partially**: existing Bearer callers
 * keep working, but new callers should use the cookie path which never
 * exposes the PIN to the browser JS.
 *
 * Closes F42: `ALLOW_UNAUTHED_LOCAL` is now read as documented in
 * `.env.example`. Local dev without `SITE_PIN` no longer auto-allows —
 * you must explicitly set the escape hatch.
 */

const SITE_PIN = process.env.SITE_PIN ?? '';

const IS_LOCAL_HOST =
  process.env.NODE_ENV !== 'production' &&
  !process.env.VERCEL &&
  !process.env.VERCEL_ENV;

const ALLOW_UNAUTHED_LOCAL =
  IS_LOCAL_HOST && process.env.ALLOW_UNAUTHED_LOCAL === '1';

function matchesBearer(authHeader: string | null, pin: string): boolean {
  if (!authHeader?.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7);
  if (!token) return false;
  try {
    const a = Buffer.from(token, 'utf-8');
    const b = Buffer.from(pin, 'utf-8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function extractCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie');
  if (!raw) return null;
  // Parse cookies safely without pulling a dependency. Cookie values
  // may be URL-encoded; our token is plain ASCII so we don't decode.
  const parts = raw.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export function requireAuth(req: Request): NextResponse | null {
  if (!SITE_PIN) {
    if (ALLOW_UNAUTHED_LOCAL) return null;
    if (IS_LOCAL_HOST) {
      return NextResponse.json(
        {
          error:
            'SITE_PIN is not set. In local dev, either set SITE_PIN in .env.local or enable the explicit escape hatch with ALLOW_UNAUTHED_LOCAL=1.',
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { error: 'Server misconfigured: SITE_PIN not set' },
      { status: 503 },
    );
  }

  // Path 1 — Authorization: Bearer <PIN>. Legacy but still supported.
  if (matchesBearer(req.headers.get('authorization'), SITE_PIN)) {
    return null;
  }

  // Path 2 — kt_auth cookie (HMAC token). Required for EventSource/SSE.
  const cookieToken = extractCookie(req, SESSION_COOKIE_NAME);
  if (cookieToken && verifySessionToken(cookieToken, SITE_PIN)) {
    return null;
  }

  // No credentials provided at all → 401. Wrong credentials → 403.
  const hasAnyCred =
    (req.headers.get('authorization') ?? '').startsWith('Bearer ') ||
    !!cookieToken;
  return NextResponse.json(
    { error: hasAnyCred ? 'Invalid credentials' : 'Authentication required' },
    { status: hasAnyCred ? 403 : 401 },
  );
}
