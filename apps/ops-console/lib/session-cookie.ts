/**
 * Stateless session-cookie helpers for the ops-console.
 *
 * We sign an HMAC token with `SITE_PIN` as the secret so the server can
 * verify a cookie without a session store. The cookie never contains the
 * PIN itself — only:
 *
 *   <issuedAtSeconds>.<hmacHex>
 *
 * where `hmacHex = HMAC-SHA256(SITE_PIN, "kt_auth_v1|" + issuedAtSeconds)`.
 *
 * Why this instead of the raw PIN in the cookie:
 *   - If the cookie is ever logged/leaked, the PIN itself is not exposed.
 *   - Built-in expiry via the timestamp.
 *   - Rotation-ready: bump `VERSION` and old cookies auto-invalidate.
 *
 * Consumers:
 *   - `POST /api/auth/pin` — issues the cookie after verifying PIN.
 *   - `lib/api-auth.ts :: requireAuth` — accepts this cookie as equivalent
 *     to a Bearer token, so EventSource/SSE (which cannot send custom
 *     Authorization headers) can still authenticate.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE_NAME = 'kt_auth';
const VERSION = 'kt_auth_v1';

/** 24h default. Short enough that a leaked cookie ages out quickly. */
export const DEFAULT_TTL_SECONDS = 24 * 60 * 60;

function sign(pin: string, issuedAt: number): string {
  return createHmac('sha256', pin)
    .update(`${VERSION}|${issuedAt}`)
    .digest('hex');
}

export function issueSessionToken(pin: string, now = Date.now()): string {
  const issuedAt = Math.floor(now / 1000);
  return `${issuedAt}.${sign(pin, issuedAt)}`;
}

/**
 * Returns true iff `token` is a valid, non-expired HMAC over `pin`.
 * All comparisons are `timingSafeEqual` to avoid leaking signature info.
 */
export function verifySessionToken(
  token: string,
  pin: string,
  ttlSeconds = DEFAULT_TTL_SECONDS,
  now = Date.now(),
): boolean {
  if (!token || !pin) return false;
  const idx = token.indexOf('.');
  if (idx <= 0 || idx === token.length - 1) return false;

  const issuedAtStr = token.slice(0, idx);
  const sigHex = token.slice(idx + 1);

  const issuedAt = Number(issuedAtStr);
  if (!Number.isFinite(issuedAt) || issuedAt <= 0) return false;

  // Expiry check — fail closed if clock looks wrong.
  const nowSec = Math.floor(now / 1000);
  if (nowSec - issuedAt > ttlSeconds) return false;
  if (issuedAt - nowSec > 60) return false; // token from the future > 60s skew

  const expected = sign(pin, issuedAt);

  try {
    const a = Buffer.from(sigHex, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
