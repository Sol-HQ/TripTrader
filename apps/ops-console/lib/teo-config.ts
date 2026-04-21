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
 * Returns true when the given URL points at a private LAN address
 * (RFC1918 + localhost + link-local). Those addresses are not routable
 * from the public internet, so Vercel servers cannot reach them.
 */
export function isPrivateLanUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1') return true;
    if (host.startsWith('10.')) return true;
    if (host.startsWith('192.168.')) return true;
    if (host.startsWith('169.254.')) return true; // link-local
    const m172 = host.match(/^172\.(\d+)\./);
    if (m172) {
      const n = parseInt(m172[1], 10);
      if (n >= 16 && n <= 31) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * True when this Next.js server process is running on Vercel's
 * serverless infra (build- or runtime-side). Used to diagnose the
 * "Vercel cannot reach a LAN IP" class of failure.
 */
export function isOnVercel(): boolean {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
}

/**
 * Explains why a LAN-only TEO URL is unreachable from Vercel, in one line.
 * Returns empty string when the situation doesn't apply.
 */
export function lanFromVercelHint(url: string): string {
  if (isOnVercel() && isPrivateLanUrl(url)) {
    return `This UI is served by Vercel, but HEADLESS_URL (${url}) points to a private LAN address that is only reachable from your home network. Run ops-console locally on PRIMARY (pnpm dev, then open http://localhost:3100) — or expose TEO via a tunnel (Cloudflare Tunnel, Tailscale, ngrok) and set HEADLESS_URL to the tunnel's public hostname.`;
  }
  return '';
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
