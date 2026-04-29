/**
 * Client-side auth header utility.
 *
 * Primary auth flow is now HttpOnly cookie session from /api/auth/pin.
 * Keep client requests header-free so PIN values are never bundled into
 * browser JS via NEXT_PUBLIC_* variables.
 */
export function authHeaders(): Record<string, string> {
  return {};
}
