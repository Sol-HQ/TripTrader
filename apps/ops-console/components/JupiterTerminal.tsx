'use client';

import { useEffect, useRef, useCallback, useState } from 'react';

interface Props {
  inputMint?: string;
  outputMint?: string;
  activeWalletType?: 'trading' | 'funding' | 'browser' | null;
}

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const JUPITER_CDN = 'https://terminal.jup.ag/main-v4.js';

declare global {
  interface Window {
    Jupiter?: {
      init: (config: Record<string, unknown>) => void;
      close: () => void;
      resume: () => void;
      _instance?: boolean;
    };
  }
}

export default function JupiterTerminal({ inputMint, outputMint, activeWalletType }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const scriptLoaded = useRef(false);
  const initialized = useRef(false);
  const [jupLoaded, setJupLoaded] = useState(false);

  const isServerWallet = activeWalletType === 'trading' || activeWalletType === 'funding';
  const isBrowserWallet = activeWalletType === 'browser';
  const isDisconnected = !activeWalletType;

  const initJupiter = useCallback(() => {
    if (!window.Jupiter || !containerRef.current || initialized.current) return;
    initialized.current = true;
    setJupLoaded(true);

    window.Jupiter.init({
      displayMode: 'integrated',
      integratedTargetId: 'jupiter-swap-container',
      endpoint: process.env.NEXT_PUBLIC_RPC_URL || 'https://api.mainnet-beta.solana.com',
      formProps: {
        initialInputMint: inputMint || SOL_MINT,
        initialOutputMint: outputMint || SOL_MINT,
        fixedInputMint: false,
        fixedOutputMint: false,
      },
      // In browser mode, Jupiter's built-in wallet adapter handles connect/sign.
      // In server mode, we disable passthrough — swaps route through /api/trade/execute.
      enableWalletPassthrough: isBrowserWallet,
      strictTokenList: false,
      defaultExplorer: 'Solscan',
      onSuccess: ({ txid }: { txid: string }) => {
        console.log('[KnighTrader] Jupiter swap success:', txid);
      },
      onSwapError: ({ error }: { error: string }) => {
        console.warn('[KnighTrader] Jupiter swap error:', error);
      },
    });
  }, [inputMint, outputMint, isBrowserWallet]);

  useEffect(() => {
    if (scriptLoaded.current) {
      if (window.Jupiter) {
        initialized.current = false;
        initJupiter();
      }
      return;
    }

    const existingScript = document.querySelector(`script[src="${JUPITER_CDN}"]`);
    if (existingScript) {
      scriptLoaded.current = true;
      initJupiter();
      return;
    }

    const script = document.createElement('script');
    script.src = JUPITER_CDN;
    script.async = true;
    script.onload = () => {
      scriptLoaded.current = true;
      initJupiter();
    };
    script.onerror = () => {
      console.error('[KnighTrader] Failed to load Jupiter Plugin script');
    };
    document.head.appendChild(script);

    return () => {
      if (window.Jupiter?.close) {
        try { window.Jupiter.close(); } catch { /* ignore */ }
      }
      initialized.current = false;
    };
  }, [initJupiter]);

  return (
    <div className="jupiter-terminal">
      <div className="jupiter-terminal-header">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <path d="M8 12h8M12 8l4 4-4 4" />
        </svg>
        Jupiter Swap
        {activeWalletType && (
          <span className={`jup-wallet-badge ${isServerWallet ? 'server' : 'browser'}`}>
            {isServerWallet ? `⚙ ${activeWalletType}` : '🌐 browser'}
          </span>
        )}
      </div>

      {/* Wallet mode indicators */}
      {isServerWallet && (
        <div className="jupiter-wallet-notice server">
          ⚙ Server-signed mode — swaps execute via internal {activeWalletType} wallet (bot-signed)
        </div>
      )}
      {isBrowserWallet && !jupLoaded && (
        <div className="jupiter-wallet-notice browser">
          🌐 Connect your browser wallet (Phantom/Backpack) below to swap
        </div>
      )}
      {isDisconnected && (
        <div className="jupiter-wallet-notice disconnected">
          Select a wallet above (Trading/Funding/Browser) to enable swaps
        </div>
      )}

      <div className={`jupiter-terminal-frame ${isDisconnected ? 'jup-disabled' : ''}`} ref={containerRef}>
        <div id="jupiter-swap-container" className="jupiter-swap-container" />
      </div>
    </div>
  );
}
