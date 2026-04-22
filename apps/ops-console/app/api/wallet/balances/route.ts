import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import {
  fetchAllWalletBalances,
  fetchWalletBalance,
  getWalletConfig,
  getConnectionForNetwork,
} from '@/lib/wallet-manager';
import { SOL_MINT } from '@/lib/tokens';
import { isSigningCapableForUi } from '@/lib/trading-host-proxy';

/**
 * GET /api/wallet/balances
 *
 * No params → returns all configured wallets (trading, funding, cold).
 * ?address=<PUBKEY> → returns balances for a specific address (legacy compat).
 * ?network=devnet|mainnet → query the correct RPC for that network.
 */
export async function GET(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const address = req.nextUrl.searchParams.get('address');
  const networkParam = req.nextUrl.searchParams.get('network');
  const network: 'devnet' | 'mainnet' =
    networkParam === 'mainnet' ? 'mainnet' : 'devnet';

  if (address) {
    // Legacy single-address mode
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
      return NextResponse.json({ error: 'Valid Solana address required' }, { status: 400 });
    }
    try {
      const balance = await fetchWalletBalance(address, 'trading', network);
      return NextResponse.json({
        address: balance.address,
        sol: { lamports: balance.solLamports, balance: balance.solBalance, mint: SOL_MINT },
        tokens: balance.tokens,
        totalTokenAccounts: balance.totalTokenAccounts,
      });
    } catch (err) {
      console.error('[wallet/balances] single-address error:', err);
      return NextResponse.json({ error: 'Failed to fetch balance' }, { status: 502 });
    }
  }

  // Multi-wallet mode — ALWAYS return config even if balance fetch fails
  let config: ReturnType<typeof getWalletConfig>;
  try {
    config = getWalletConfig();
  } catch (cfgErr) {
    console.error('[wallet/balances] getWalletConfig crash:', cfgErr);
    // Return a safe fallback config so the UI never shows 'setup required' incorrectly
    config = {
      tradingAddress: null,
      fundingAddress: null,
      coldAddress: null,
      tradingKeyConfigured: !!process.env.TRADING_WALLET_PRIVATE_KEY,
      fundingKeyConfigured: !!process.env.FUNDING_WALLET_PRIVATE_KEY,
      signingHost: isSigningCapableForUi(),
    };
  }

  // Enhance config with env var presence diagnostics (helps debug Vercel issues)
  const diagnostics = {
    tradingKeyEnvSet: !!process.env.TRADING_WALLET_PRIVATE_KEY,
    tradingAddrEnvSet: !!process.env.TRADING_WALLET_ADDRESS,
    fundingKeyEnvSet: !!process.env.FUNDING_WALLET_PRIVATE_KEY,
    fundingAddrEnvSet: !!process.env.FUNDING_WALLET_ADDRESS,
    coldAddrEnvSet: !!process.env.COLD_WALLET_ADDRESS,
    rpcConfigured: !!(
      process.env.HELIUS_DEVNET_RPC_URL ||
      process.env.HELIUS_RPC_URL ||
      process.env.SOLANA_RPC_URL ||
      process.env.NEXT_PUBLIC_HELIUS_DEVNET_RPC_URL
    ),
    mainnetRpcConfigured: !!(
      process.env.HELIUS_MAINNET_RPC_URL ||
      process.env.NEXT_PUBLIC_HELIUS_MAINNET_RPC_URL
    ),
    activeNetwork: network,
    tradingKeyError: config.tradingKeyError ?? null,
    fundingKeyError: config.fundingKeyError ?? null,
  };

  let wallets: Awaited<ReturnType<typeof fetchAllWalletBalances>> = [];
  let balanceError: string | null = null;

  try {
    wallets = await fetchAllWalletBalances(network);
  } catch (balErr) {
    console.error('[wallet/balances] RPC error (config still returned):', balErr);
    balanceError = balErr instanceof Error ? balErr.message : 'RPC error fetching balances';
  }

  // Fetch recent blockhash for UI display
  let recentBlockhash: string | null = null;
  try {
    const conn = getConnectionForNetwork(network);
    const bh = await conn.getLatestBlockhash('confirmed');
    recentBlockhash = bh.blockhash;
  } catch {
    // non-critical — UI will show null
  }

  return NextResponse.json({
    config,
    wallets,
    diagnostics,
    recentBlockhash,
    ...(balanceError ? { balanceError } : {}),
  });
}
