import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';

/**
 * Server-side API authentication.
 *
 * Checks `Authorization: Bearer <PIN>` header against the server-side SITE_PIN.
 * This prevents unauthenticated API calls from bots/scanners hitting mutation routes.
 *
 * Usage: const authErr = requireAuth(req); if (authErr) return authErr;
 */

const SITE_PIN = process.env.SITE_PIN ?? process.env.NEXT_PUBLIC_SITE_PIN ?? '';

export function requireAuth(req: Request): NextResponse | null {
  // No PIN configured → allow through (local dev without PIN)
  if (!SITE_PIN) return null;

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

  return null; // Auth passed
}
