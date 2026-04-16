'use client';

import { useMemo, useState, useEffect, useCallback } from 'react';
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react';
import { WalletAdapterNetwork } from '@solana/wallet-adapter-base';

const STORAGE_KEY = 'kt-network-mode';

/**
 * Provides Solana wallet adapter context to the app.
 * Modern wallets (Phantom, Backpack, Solflare) register via Wallet Standard
 * automatically — no explicit adapter imports needed.
 *
 * Reads network mode from localStorage (same key as page.tsx's toggle)
 * and listens for changes so the ConnectionProvider endpoint stays in sync.
 */
export default function WalletProviderWrapper({
  children,
}: {
  children: React.ReactNode;
}) {
  const [network, setNetwork] = useState<'devnet' | 'mainnet'>(() => {
    if (typeof window === 'undefined') {
      return (process.env.NEXT_PUBLIC_NETWORK_MODE as 'devnet' | 'mainnet') ?? 'devnet';
    }
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'mainnet' ? 'mainnet' : 'devnet';
  });

  // Listen for storage changes (from page.tsx toggleNetwork or other tabs)
  const handleStorage = useCallback((e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      setNetwork(e.newValue === 'mainnet' ? 'mainnet' : 'devnet');
    }
  }, []);

  useEffect(() => {
    // Re-read on mount (SSR → client transition)
    const stored = localStorage.getItem(STORAGE_KEY);
    setNetwork(stored === 'mainnet' ? 'mainnet' : 'devnet');

    window.addEventListener('storage', handleStorage);

    // Also listen for same-tab storage updates via custom event
    const handleCustom = () => {
      const v = localStorage.getItem(STORAGE_KEY);
      setNetwork(v === 'mainnet' ? 'mainnet' : 'devnet');
    };
    window.addEventListener('kt-network-change', handleCustom);

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('kt-network-change', handleCustom);
    };
  }, [handleStorage]);

  const endpoint = useMemo(() => {
    if (network === 'mainnet') {
      return (
        process.env.NEXT_PUBLIC_HELIUS_MAINNET_RPC_URL ??
        'https://api.mainnet-beta.solana.com'
      );
    }
    // Devnet: canonical name first, legacy NEXT_PUBLIC_HELIUS_RPC_URL as fallback
    return (
      process.env.NEXT_PUBLIC_HELIUS_DEVNET_RPC_URL ??
      process.env.NEXT_PUBLIC_HELIUS_RPC_URL ??
      'https://api.devnet.solana.com'
    );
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
