import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { getTeoConfig, lanFromVercelHint } from '@/lib/teo-config';

/**
 * POST /api/agent/teo/tool → proxies to TEO /api/tool (direct tool call, LLM-free).
 *
 * Unlike `/api/agent/teo/[agent]` (which sends a natural-language message
 * through the LLM and lets it pick tools), this route calls one tool directly.
 * Zero provider tokens consumed — ideal for diagnostic probes like "what's on
 * port 3100", "list processes", "get git status".
 *
 * Request body:
 *   { agent: "system" | "project", tool: "<tool-name>", args?: { ... } }
 *
 * Response body (success):
 *   { ok: true, agent, tool, result, ms, _proxy }
 * Response body (error):
 *   { ok: false, error, ... }
 *
 * Auth: requireAuth (ops-console SITE_PIN). The TEO gateway key is injected
 * server-side — the browser never sees it.
 *
 * Timeout: 30s. Direct tool calls are almost always <5s; anything slower is
 * treated as hung and surfaced as a 504-style error.
 */

export async function POST(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const cfg = getTeoConfig();
  if (cfg.source === 'none') {
    return NextResponse.json(
      {
        ok: false,
        error: 'TEO gateway not configured on this host.',
        hint:
          'Set HEADLESS_URL and HEADLESS_KEY in .env.local (PRIMARY) or on Vercel.',
      },
      { status: 503 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const agent = body.agent;
  const tool = body.tool;
  if (agent !== 'system' && agent !== 'project') {
    return NextResponse.json(
      { ok: false, error: 'agent must be "system" or "project"' },
      { status: 400 },
    );
  }
  if (typeof tool !== 'string' || !tool) {
    return NextResponse.json(
      { ok: false, error: 'tool (string) required' },
      { status: 400 },
    );
  }

  const args =
    body.args && typeof body.args === 'object' && !Array.isArray(body.args)
      ? (body.args as Record<string, unknown>)
      : {};

  const endpoint = `${cfg.url}/api/tool`;
  const t0 = Date.now();
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.key}`,
      },
      body: JSON.stringify({ agent, tool, args }),
      signal: AbortSignal.timeout(30_000),
    });

    const latencyMs = Date.now() - t0;
    const text = await res.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = { ok: false, error: text };
    }

    if (!res.ok) {
      const errMsg =
        (data as { error?: string })?.error ?? `Gateway /api/tool returned ${res.status}`;
      return NextResponse.json(
        {
          ok: false,
          error: errMsg,
          teoStatus: res.status,
          agent,
          tool,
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
        ok: false,
        error: isTimeout
          ? `TEO /api/tool timed out (30s).`
          : vercelHint
            ? `TEO unreachable from Vercel (LAN IP is not routable from the public internet).`
            : `TEO unreachable: ${msg}`,
        agent,
        tool,
        latencyMs,
        hint:
          vercelHint ||
          'Check that the gateway is running on TEO (port 4400) and HEADLESS_URL is reachable from this host.',
      },
      { status: 502 },
    );
  }
}
