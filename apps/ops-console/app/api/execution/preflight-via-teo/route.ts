import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { isOnVercel, isPrivateLanUrl } from '@/lib/teo-config';
import { getCloudflareAccessServiceTokenHeaders } from '@/lib/cloudflare-access';

/**
 * GET /api/execution/preflight-via-teo?network=devnet|mainnet
 *
 * **Remote checklist without a monitor on TEO:** this Next process (Vercel or laptop)
 * server-side-fetches the **real** preflight from your headless **ops-console** on TEO
 * — same /api/execution/preflight logic that runs on the box with keys.
 *
 * Set `TEO_OPS_CONSOLE_URL` to the **same-origin URL you use to open the dashboard on TEO**
 * (e.g. `https://trader.your-tunnel.com` or `http://100.x.x.x:3100` reachable from *this* server).
 * `SITE_PIN` here must match TEO’s `SITE_PIN` (Bearer) so the call is allowed.
 *
 * `HEADLESS_URL` points at :4400 agent-gateway; this URL must be **Next on :3100** (not the gateway).
 */
export async function GET(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const base = (process.env.TEO_OPS_CONSOLE_URL || '').trim().replace(/\/$/, '');
  if (!base) {
    return NextResponse.json(
      {
        error: 'TEO_OPS_CONSOLE_URL is not set',
        hint: 'In Vercel or .env.local, set TEO_OPS_CONSOLE_URL to the HTTPS (or Tailscale) URL of ops-console on TEO, e.g. https://knight-ops.yourdomain.com — the host that runs Next with TRADING_WALLET_PRIVATE_KEY. Must be reachable from this deploy. SITE_PIN must match on both sides.',
        proxied: false,
      },
      { status: 501 },
    );
  }

  const networkParam = req.nextUrl.searchParams.get('network');
  const network = networkParam === 'mainnet' ? 'mainnet' : 'devnet';
  const pin = process.env.SITE_PIN || '';
  if (!pin) {
    return NextResponse.json({ error: 'SITE_PIN not set on this host' }, { status: 503 });
  }

  const url = `${base}/api/execution/preflight?network=${encodeURIComponent(network)}`;
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${pin}`,
        Accept: 'application/json',
        ...getCloudflareAccessServiceTokenHeaders(),
      },
      signal: AbortSignal.timeout(20_000),
      cache: 'no-store',
    });
    const latencyMs = Date.now() - t0;
    const text = await res.text();
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        {
          error: 'TEO preflight returned non-JSON',
          teoStatus: res.status,
          raw: text.slice(0, 200),
          proxied: true,
          teoBase: base,
          latencyMs,
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ...body,
      proxied: true,
      teoBase: base,
      latencyMs,
      source: 'teo-ops-console',
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'fetch failed';
    const hint =
      isOnVercel() && isPrivateLanUrl(base)
        ? `Vercel cannot reach ${base} (private/LAN). Use a public HTTPS hostname (Cloudflare Tunnel, etc.) for TEO_OPS_CONSOLE_URL, or run the ops-console check from a host on the same network as TEO.`
        : 'Check TEO_OPS_CONSOLE_URL is reachable from this server (firewall, tunnel, Tailscale), SITE_PIN matches TEO, and TEO’s Next app is up. If Cloudflare Access protects the hostname, set CLOUDFLARE_ACCESS_CLIENT_ID and CLOUDFLARE_ACCESS_CLIENT_SECRET (or CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET) on this host.';
    return NextResponse.json(
      {
        error: msg,
        hint,
        proxied: false,
        teoBase: base,
      },
      { status: 502 },
    );
  }
}
