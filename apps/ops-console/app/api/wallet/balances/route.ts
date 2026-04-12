import { NextRequest, NextResponse } from 'next/server';
import {
  fetchAllWalletBalances,
  fetchWalletBalance,
  getWalletConfig,
} from '@/lib/wallet-manager';

const SOL_MINT = 'So11111111111111111111111111111111111111112';

/**
 * GET /api/wallet/balances
 *
 * No params → returns all configured wallets (trading, funding, cold).
 * ?address=<PUBKEY> → returns balances for a specific address (legacy compat).
 */
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get('address');

  try {
    if (address) {
      // Legacy single-address mode
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
        return NextResponse.json({ error: 'Valid Solana address required' }, { status: 400 });
      }
      const balance = await fetchWalletBalance(address, 'trading');
      return NextResponse.json({
        address: balance.address,
        sol: { lamports: balance.solLamports, balance: balance.solBalance, mint: SOL_MINT },
        tokens: balance.tokens,
        totalTokenAccounts: balance.totalTokenAccounts,
      });
    }

    // Multi-wallet mode — fetch all configured wallets
    const config = getWalletConfig();
    const wallets = await fetchAllWalletBalances();

    return NextResponse.json({
      config,
      wallets,
    });
  } catch (err) {
    console.error('[wallet/balances] error:', err);
    return NextResponse.json({ error: 'Failed to fetch wallet balances' }, { status: 502 });
  }
}
