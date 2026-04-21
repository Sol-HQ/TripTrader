/**
 * TEO (headless) gateway config resolver.
 *
 * Resolves the URL + API key for the TEO agent gateway. Lives only on the
 * Next.js SERVER — never imported into client components — so the gateway
 * key never leaks to the browser bundle.
 *
 * Resolution order:
 *   1. HEADLESS_URL / HEADLESS_KEY                 (preferred, server-only)
 *   2. NEXT_PUBLIC_HEADLESS_URL / NEXT_PUBLIC_HEADLESS_KEY
 *      (backward compat — these still work today, but they're public vars
 *       and any browser can read them. Prefer migrating to the server-only
 *       pair above when convenient.)
 *
 * Why the server-side proxy exists at all:
 *   - When the ops-console is served from Vercel over HTTPS, the browser
 *     refuses to call `http://192.168.100.150:4400` because that would be
 *     mixed content. It silently drops the request. That's the "kicked
 *     back or erroring" the operator was seeing in DEV + Remote mode.
 *   - The server has no such restriction — it can call TEO over HTTP/HTTPS/LAN
 *     freely. So the browser now calls same-origin HTTPS `/api/agent/teo/...`,
 *     and the server forwards the request to TEO.
 *   - On PRIMARY (localhost), this proxy still works — the server calls
 *     TEO's LAN IP directly, identical to before, no mixed-content issue.
 *
 * Callers (server-side routes under /api/agent/teo/*):
 *   - apps/ops-console/app/api/agent/teo/health/route.ts
 *   - apps/ops-console/app/api/agent/teo/[agent]/route.ts
 */

export interface TeoConfig {
  url: string;
  key: string;
  source: 'server' | 'public' | 'none';
}

export function getTeoConfig(): TeoConfig {
  const serverUrl = process.env.HEADLESS_URL?.trim() ?? '';
  const serverKey = process.env.HEADLESS_KEY?.trim() ?? '';
  if (serverUrl && serverKey) {
    return { url: stripTrailingSlash(serverUrl), key: serverKey, source: 'server' };
  }

  const publicUrl = process.env.NEXT_PUBLIC_HEADLESS_URL?.trim() ?? '';
  const publicKey = process.env.NEXT_PUBLIC_HEADLESS_KEY?.trim() ?? '';
  if (publicUrl && publicKey) {
    return { url: stripTrailingSlash(publicUrl), key: publicKey, source: 'public' };
  }

  return { url: '', key: '', source: 'none' };
}

function stripTrailingSlash(u: string): string {
  return u.endsWith('/') ? u.slice(0, -1) : u;
}

/**
 * Error shape returned to the client when TEO is misconfigured or unreachable.
 * Kept consistent across all /api/agent/teo/* routes.
 */
export interface TeoErrorBody {
  error: string;
  hint?: string;
  teoStatus?: number;
}
