import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { getExecutionGateState } from '@/lib/execution-gate';
import { getWalletConfig, fetchAllWalletBalances } from '@/lib/wallet-manager';
import { getTradingHostApiBase, isVercelRuntime } from '@/lib/trading-host-proxy';
import { getCloudflareAccessServiceTokenHeaders } from '@/lib/cloudflare-access';

/**
 * GET /api/execution/preflight?network=devnet|mainnet
 *
 * Signing host, kill / circuit flags, and **trading wallet health** (key decodes, SOL balance, RPC).
 */
export async function GET(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const onVercel = isVercelRuntime();
  const networkParam = req.nextUrl.searchParams.get('network');
  const network: 'devnet' | 'mainnet' =
    networkParam === 'mainnet' ? 'mainnet' : 'devnet';

  /** One env points Vercel at the same Next app on the trading machine — preflight runs there. */
  const tradeBase = getTradingHostApiBase();
  if (onVercel && tradeBase) {
    const pin = process.env.SITE_PIN?.trim();
    if (pin) {
      try {
        const url = `${tradeBase}/api/execution/preflight?network=${encodeURIComponent(network)}`;
        const r = await fetch(url, {
          headers: {
            Authorization: `Bearer ${pin}`,
            ...getCloudflareAccessServiceTokenHeaders(),
          },
          signal: AbortSignal.timeout(20_000),
          cache: 'no-store',
        });
        const text = await r.text();
        return new NextResponse(text, {
          status: r.status,
          headers: { 'content-type': r.headers.get('content-type') ?? 'application/json' },
        });
      } catch (e) {
        return NextResponse.json(
          {
            error: (e as Error).message,
            preflightOk: false,
            tradingHostPreflightFailed: true,
            tradeProxyBase: tradeBase,
            hint:
              'Could not reach TRADING_HOST_API_BASE (or TEO_OPS_CONSOLE_URL). Use a public HTTPS URL the Vercel server can reach (tunnel), same SITE_PIN on both sides. If Cloudflare Access protects that host, set CLOUDFLARE_ACCESS_CLIENT_ID and CLOUDFLARE_ACCESS_CLIENT_SECRET (or CF_ACCESS_* aliases) on Vercel.',
          },
          { status: 502 },
        );
      }
    }
  }

  const gates = await getExecutionGateState();
  const liveBlocked = gates.tradingHalted || gates.circuitBreakerTripped;

  let config: ReturnType<typeof getWalletConfig>;
  try {
    config = getWalletConfig();
  } catch (e) {
    return NextResponse.json({
      canSign: !onVercel,
      signingHostBlocked: onVercel,
      tradingHalted: gates.tradingHalted,
      circuitBreakerTripped: gates.circuitBreakerTripped,
      cbMaxTradesPerHour: gates.cbMaxTradesPerHour,
      liveExecutionBlocked: liveBlocked,
      hardStop: true,
      wallet: { ok: false, error: (e as Error).message },
      preflightOk: false,
    });
  }

  let tradingSol: number | null = null;
  let balanceError: string | null = null;
  try {
    const wallets = await fetchAllWalletBalances(network);
    const tw = wallets.find((w) => w.role === 'trading');
    tradingSol = tw ? tw.solBalance : null;
  } catch (e) {
    balanceError = e instanceof Error ? e.message : 'Balance fetch failed';
  }

  const keyOk = config.tradingKeyConfigured && !config.tradingKeyError;
  const hasAddress = Boolean(config.tradingAddress);
  const walletOk = keyOk && hasAddress && !balanceError;
  /** True when the hot wallet can plausibly sign a live trade on this network. */
  const walletReadyForLive = Boolean(
    !onVercel && walletOk && (tradingSol === null || tradingSol > 0),
  );
  const preflightOk = Boolean(
    !onVercel && !liveBlocked && walletReadyForLive,
  );

  return NextResponse.json({
    canSign: !onVercel,
    signingHostBlocked: onVercel,
    tradingHalted: gates.tradingHalted,
    circuitBreakerTripped: gates.circuitBreakerTripped,
    cbMaxTradesPerHour: gates.cbMaxTradesPerHour,
    liveExecutionBlocked: liveBlocked,
    hardStop: onVercel || liveBlocked,
    network,
    wallet: {
      ok: walletOk,
      tradingKeyConfigured: config.tradingKeyConfigured,
      fundingKeyConfigured: config.fundingKeyConfigured,
      tradingAddress: config.tradingAddress,
      fundingAddress: config.fundingAddress,
      tradingKeyError: config.tradingKeyError ?? null,
      fundingKeyError: config.fundingKeyError ?? null,
      tradingSol,
      balanceError,
    },
    /** Composite: not Vercel, no halt/CB, trading key good, address present, balance RPC ok, SOL &gt; 0. */
    walletReadyForLive,
    /** One flag for Launchpad: safe to go LIVE. */
    preflightOk,
  });
}
