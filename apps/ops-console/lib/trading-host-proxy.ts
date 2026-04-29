import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareAccessServiceTokenHeaders } from './cloudflare-access';

/**
 * Vercel (or any cloud) deploy has no wallet keys. If the operator sets a single
 * public HTTPS base for the *same* Next app running on the trading machine, we
 * forward signing-related requests there so one browser tab (e.g. Vercel) can
 * still run LIVE with keys on the headless host.
 *
 * - `TRADING_HOST_API_BASE` — preferred name (e.g. https://your-tunnel.example.com)
 * - `TEO_OPS_CONSOLE_URL` — alias (same value as used for /api/execution/preflight-via-teo)
 */
export function getTradingHostApiBase(): string {
  const raw = (process.env.TRADING_HOST_API_BASE || process.env.TEO_OPS_CONSOLE_URL || '').trim();
  return raw.replace(/\/$/, '');
}

export function isVercelRuntime(): boolean {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
}

/** True when the UI can offer LIVE server swaps: local key, or Vercel with trade proxy to the trading host. */
export function isSigningCapableForUi(): boolean {
  if (!isVercelRuntime()) return true;
  return Boolean(getTradingHostApiBase());
}

/** When true, assertCanSign() should be skipped here because the trading host will sign. */
export function shouldProxySigningToTradingHost(): boolean {
  return isVercelRuntime() && Boolean(getTradingHostApiBase());
}

/**
 * Forwards the incoming request to the same path on the trading host, preserving
 * body and session (Cookie / Authorization) so requireAuth on the host passes.
 */
export async function forwardRequestToTradingHost(
  req: NextRequest,
  pathWithLeadingSlash: string,
): Promise<NextResponse> {
  const base = getTradingHostApiBase();
  if (!base) {
    return NextResponse.json(
      { error: 'TRADING_HOST_API_BASE (or TEO_OPS_CONSOLE_URL) is not set' },
      { status: 500 },
    );
  }
  const targetUrl = `${base}${pathWithLeadingSlash}`;

  const method = req.method;
  const auth = req.headers.get('authorization');
  const cookie = req.headers.get('cookie');
  const contentType = req.headers.get('content-type');
  const hasBody = !['GET', 'HEAD'].includes(method);
  const body = hasBody ? await req.text() : undefined;

  const res = await fetch(targetUrl, {
    method,
    headers: {
      ...(hasBody && contentType ? { 'Content-Type': contentType } : {}),
      ...(auth ? { Authorization: auth } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...getCloudflareAccessServiceTokenHeaders(),
      'X-Forwarded-Host': req.headers.get('host') ?? '',
      'X-Ops-Proxy-From': 'trading-host-proxy',
    },
    body: hasBody ? body : undefined,
    signal: AbortSignal.timeout(120_000),
  });

  const text = await res.text();
  return new NextResponse(text, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' },
  });
}
