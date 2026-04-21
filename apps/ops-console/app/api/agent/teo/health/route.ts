import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { getTeoConfig, lanFromVercelHint } from '@/lib/teo-config';

/**
 * GET /api/agent/teo/health
 *
 * Server-side proxy to TEO's /api/health endpoint.
 *
 * Why this exists: the browser cannot directly call the TEO gateway over
 * plain HTTP when the UI is served from HTTPS (Vercel). See lib/teo-config.ts.
 *
 * Response shape (pass-through with a `proxied` marker added):
 *   {
 *     ok: boolean,
 *     source: 'server' | 'public' | 'none' | 'unreachable',
 *     latencyMs: number,
 *     teo?: { status, uptime, hostname, provider, ollama, agents, timeoutMs },
 *     error?: string
 *   }
 *
 * Rate-safe: /api/health on TEO requires no auth and is cheap; we cache
 * nothing here — the client polls this every 30 seconds.
 */
export async function GET(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const cfg = getTeoConfig();
  if (cfg.source === 'none') {
    return NextResponse.json(
      {
        ok: false,
        source: 'none',
        latencyMs: 0,
        error: 'TEO not configured',
        hint: 'Set HEADLESS_URL and HEADLESS_KEY in .env.local (PRIMARY) or on Vercel.',
      },
      { status: 200 },
    );
  }

  const t0 = Date.now();
  try {
    const res = await fetch(`${cfg.url}/api/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          source: cfg.source,
          latencyMs,
          error: `TEO responded with ${res.status}`,
          teoStatus: res.status,
        },
        { status: 200 },
      );
    }
    const teo = await res.json();
    return NextResponse.json({
      ok: true,
      source: cfg.source,
      latencyMs,
      teo,
    });
  } catch (e) {
    const latencyMs = Date.now() - t0;
    const msg = e instanceof Error ? e.message : 'unknown error';
    const vercelHint = lanFromVercelHint(cfg.url);
    return NextResponse.json(
      {
        ok: false,
        source: 'unreachable',
        latencyMs,
        error: vercelHint
          ? 'TEO unreachable from Vercel (LAN IP is not routable)'
          : `TEO unreachable: ${msg}`,
        hint:
          vercelHint ||
          'Check that the gateway is running on TEO (port 4400), that HEADLESS_URL is reachable from this host, and that any tunnel/firewall is up.',
      },
      { status: 200 },
    );
  }
}
