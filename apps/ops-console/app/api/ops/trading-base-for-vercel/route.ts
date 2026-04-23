import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { isVercelRuntime } from '@/lib/trading-host-proxy';

/**
 * GET /api/ops/trading-base-for-vercel
 *
 * **Only meaningful when you open this app on the machine that has the wallet key**
 * (e.g. https://your-tunnel.example.com) — *not* on vercel.app.
 *
 * Returns the exact `https://...` string to set as `TRADING_HOST_API_BASE` / `TEO_OPS_CONSOLE_URL`
 * on the Vercel project (same as this request’s public origin, no path).
 */
export async function GET(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  if (isVercelRuntime()) {
    return NextResponse.json(
      {
        error: 'This page is running on Vercel, so the address bar is a Vercel URL — that is *not* what you paste.',
        whatToDo:
          'In another tab, open the **same** ops-console using the URL that hits your **trading** computer (the Cloudflare / Tailscale / domain link you set up for port 3100). Sign in, go to Autopilot → Safety, and use **Copy for Vercel** there. Or ask whoever set up the tunnel for the https link to the box.',
        vercel: true,
      },
      { status: 400 },
    );
  }

  const host =
    req.headers.get('x-forwarded-host')?.split(',')[0].trim() ||
    req.headers.get('host') ||
    req.nextUrl.host;
  const proto =
    req.headers.get('x-forwarded-proto')?.split(',')[0].trim() ||
    (req.nextUrl.protocol === 'https:' ? 'https' : 'http');
  const origin = `${proto}://${host}`.replace(/\/$/, '');

  const localhost = /localhost|127\.0\.0\.1|\[::1\]/i.test(host);
  const insecure = proto === 'http';

  let warning: string | null = null;
  if (localhost) {
    warning =
      'This is localhost or loopback. Vercel in the cloud cannot call your home PC. You need a **public** https URL to the app (e.g. Cloudflare Tunnel) and you must use that in the address bar, then get the copy again.';
  } else if (insecure) {
    warning = 'Vercel should call **https** to your trading app. If you are behind a tunnel, open the **https** URL the tunnel provides.';
  }

  return NextResponse.json({
    /** Paste this whole string into Vercel → TRADING_HOST_API_BASE (or TEO_OPS_CONSOLE_URL). */
    setThisInVercel: 'TRADING_HOST_API_BASE',
    value: origin,
    sameAsTeoOpsConsoleUrl: 'TEO_OPS_CONSOLE_URL can be the same value (one line in Vercel, or set both to the same string).',
    validForVercelProxy: !localhost && !insecure,
    warning,
  });
}
