'use client';

import { useMemo } from 'react';
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react';
import { WalletAdapterNetwork } from '@solana/wallet-adapter-base';

/**
 * Provides Solana wallet adapter context to the app.
 * Modern wallets (Phantom, Backpack, Solflare) register via Wallet Standard
 * automatically — no explicit adapter imports needed.
 */
export default function WalletProviderWrapper({
  children,
  network = 'devnet',
}: {
  children: React.ReactNode;
  network?: 'devnet' | 'mainnet';
}) {
  const endpoint = useMemo(() => {
    if (network === 'mainnet') {
      return process.env.NEXT_PUBLIC_HELIUS_MAINNET_RPC_URL ?? 'https://api.mainnet-beta.solana.com';
    }
    return process.env.NEXT_PUBLIC_HELIUS_DEVNET_RPC_URL ?? 'https://api.devnet.solana.com';
  }, [network]);

  const adapterNetwork = network === 'mainnet'
    ? WalletAdapterNetwork.Mainnet
    : WalletAdapterNetwork.Devnet;

  // Modern wallets auto-register via Wallet Standard — empty wallets array is fine
  const wallets = useMemo(() => [], [adapterNetwork]);

  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={wallets} autoConnect={false}>
        {children}
      </WalletProvider>
    </ConnectionProvider>
  );
}
