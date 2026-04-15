/**
 * Client-side auth header utility.
 * Sends the site PIN as a Bearer token so server-side routes can validate.
 */
const SITE_PIN = process.env.NEXT_PUBLIC_SITE_PIN ?? '';

export function authHeaders(): Record<string, string> {
  if (!SITE_PIN) return {};
  return { Authorization: `Bearer ${SITE_PIN}` };
}
