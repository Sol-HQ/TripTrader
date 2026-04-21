import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';

/**
 * Server-side API authentication.
 *
 * Checks `Authorization: Bearer <PIN>` header against the server-side SITE_PIN.
 * This prevents unauthenticated API calls from bots/scanners hitting mutation routes.
 *
 * Usage: const authErr = requireAuth(req); if (authErr) return authErr;
 *
 * Security notes:
 *   - SITE_PIN is server-only. The client-bundled NEXT_PUBLIC_SITE_PIN is NOT
 *     used as a fallback here (would defeat the purpose — anyone loading the
 *     page can read NEXT_PUBLIC_* vars).
 *   - If SITE_PIN is not configured, requests are rejected with 503 in
 *     production. Local development on PRIMARY (not Vercel, not production)
 *     is allowed through as a convenience.
 */

const SITE_PIN = process.env.SITE_PIN ?? '';

const IS_LOCAL_DEV =
  process.env.NODE_ENV !== 'production' && !process.env.VERCEL;

export function requireAuth(req: Request): NextResponse | null {
  if (!SITE_PIN) {
    if (IS_LOCAL_DEV) return null;
    return NextResponse.json(
      { error: 'Server misconfigured: SITE_PIN not set' },
      { status: 503 },
    );
  }

  const authHeader = req.headers.get('authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

  if (!token) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    const a = Buffer.from(token, 'utf-8');
    const b = Buffer.from(SITE_PIN, 'utf-8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ error: 'Invalid credentials' }, { status: 403 });
  }

  return null;
}
