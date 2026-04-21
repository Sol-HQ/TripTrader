import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { getTeoConfig, lanFromVercelHint } from '@/lib/teo-config';

/**
 * POST /api/agent/teo/system   → proxies to TEO /api/system   (OS-level agent)
 * POST /api/agent/teo/project  → proxies to TEO /api/project  (codebase agent)
 *
 * Server-side proxy. Browser calls same-origin HTTPS here. Server forwards
 * to TEO over whatever transport is configured in HEADLESS_URL. Solves the
 * HTTPS → HTTP mixed-content block that was making DEV + Remote appear
 * broken.
 *
 * Auth: requireAuth (ops-console SITE_PIN). The TEO gateway key lives only
 * on the server (HEADLESS_KEY) and is injected here — the browser never
 * sees it.
 *
 * Body (from client): { message: string; history?: Array<{role, content}> }
 * Body (to TEO):      unchanged — matches the gateway's existing contract.
 *
 * Timeout: 180s to accommodate Ollama on a slow CPU. The gateway itself
 * enforces a shorter per-request limit (see services/agent-gateway/src/inference.ts).
 */

type TeoAgent = 'system' | 'project';

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ agent: string }> },
) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const { agent: agentParam } = await ctx.params;
  const agent: TeoAgent | null =
    agentParam === 'system' || agentParam === 'project' ? agentParam : null;
  if (!agent) {
    return NextResponse.json(
      {
        error: `Unknown agent "${agentParam}". Use "system" (OS) or "project" (codebase).`,
      },
      { status: 400 },
    );
  }

  const cfg = getTeoConfig();
  if (cfg.source === 'none') {
    return NextResponse.json(
      {
        error: 'TEO gateway not configured on this host.',
        hint:
          'Set HEADLESS_URL and HEADLESS_KEY in .env.local (PRIMARY) or on Vercel. Or set NEXT_PUBLIC_HEADLESS_URL/KEY for the legacy direct path.',
      },
      { status: 503 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const message = typeof body.message === 'string' ? body.message : '';
  if (!message) {
    return NextResponse.json({ error: 'message required' }, { status: 400 });
  }

  const endpoint = `${cfg.url}/api/${agent}`;
  const t0 = Date.now();
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.key}`,
      },
      body: JSON.stringify({
        message,
        history: Array.isArray(body.history) ? body.history : [],
      }),
      signal: AbortSignal.timeout(180_000),
    });

    const latencyMs = Date.now() - t0;
    const text = await res.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = { content: text };
    }

    if (!res.ok) {
      const errMsg =
        (data as { error?: string })?.error ?? `Gateway ${agent} returned ${res.status}`;
      return NextResponse.json(
        {
          error: errMsg,
          teoStatus: res.status,
          agent,
          latencyMs,
        },
        { status: res.status },
      );
    }

    return NextResponse.json({
      ...(data as Record<string, unknown>),
      _proxy: { source: cfg.source, latencyMs },
    });
  } catch (e) {
    const latencyMs = Date.now() - t0;
    const msg = e instanceof Error ? e.message : 'unknown error';
    const isTimeout = msg.toLowerCase().includes('aborted') || msg.toLowerCase().includes('timeout');
    const vercelHint = lanFromVercelHint(cfg.url);
    return NextResponse.json(
      {
        error: isTimeout
          ? `TEO ${agent} agent timed out (180s). If using Ollama on a slow CPU, consider warming the model (POST /api/warm on TEO) or switching the gateway to Groq.`
          : vercelHint
            ? `TEO unreachable from Vercel (LAN IP is not routable from the public internet).`
            : `TEO unreachable: ${msg}`,
        agent,
        latencyMs,
        hint:
          vercelHint ||
          'Check that the gateway is running on TEO (port 4400) and HEADLESS_URL is reachable from this host.',
      },
      { status: 502 },
    );
  }
}
