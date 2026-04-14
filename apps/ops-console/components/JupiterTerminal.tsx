'use client';

import { useEffect, useRef, useCallback, useState } from 'react';

interface Props {
  inputMint?: string;
  outputMint?: string;
  /** Wallet selection from the header — drives which wallet is used for swaps */
  activeWallet?: 'trading' | 'funding' | 'browser' | null;
}

type SwapWallet = 'trading' | 'funding' | 'browser';

interface WalletConfigData {
  tradingAddress: string | null;
  fundingAddress: string | null;
  coldAddress: string | null;
  tradingKeyConfigured: boolean;
  fundingKeyConfigured: boolean;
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

export default function JupiterTerminal({ inputMint, outputMint, activeWallet }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const scriptLoaded = useRef(false);
  const initialized = useRef(false);
  const [jupLoaded, setJupLoaded] = useState(false);

  // ── Wallet state — synced from parent header selector ──
  const swapWallet: SwapWallet = activeWallet ?? 'browser';
  const isServerWallet = swapWallet === 'trading' || swapWallet === 'funding';
  const isBrowserWallet = swapWallet === 'browser';

  // ── Wallet config (addresses + key status) ──
  const [walletConfig, setWalletConfig] = useState<WalletConfigData | null>(null);
  const [configLoading, setConfigLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/wallet/balances');
        if (!res.ok) throw new Error('Failed');
        const data = await res.json();
        if (!cancelled && data.config) setWalletConfig(data.config);
      } catch {
        // silent — config will be null
      } finally {
        if (!cancelled) setConfigLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const shortAddr = (addr: string | null | undefined) =>
    addr && addr.length > 12 ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : addr ?? '—';

  // ── Initialize Jupiter widget (ONLY for browser wallet mode) ──
  const initJupiter = useCallback(() => {
    if (!window.Jupiter || !containerRef.current || initialized.current) return;
    if (!isBrowserWallet) return; // Jupiter widget only for browser wallets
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
      // Let Jupiter handle wallet connection internally (Phantom, Backpack, etc.)
      // We have no wallet adapter provider, so passthrough must be false
      enableWalletPassthrough: false,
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

  // Re-init Jupiter when wallet mode changes
  useEffect(() => {
    if (window.Jupiter?.close) {
      try { window.Jupiter.close(); } catch { /* ignore */ }
    }
    initialized.current = false;

    if (!isBrowserWallet) return; // Don't load Jupiter widget for server wallets

    if (scriptLoaded.current) {
      if (window.Jupiter) initJupiter();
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
  }, [initJupiter, isBrowserWallet]);

  // ── Resolve display info for active wallet ──
  const activeAddr: string | null = swapWallet === 'trading'
    ? walletConfig?.tradingAddress ?? null
    : swapWallet === 'funding'
    ? walletConfig?.fundingAddress ?? null
    : null;

  const activeKeyLoaded = swapWallet === 'trading'
    ? walletConfig?.tradingKeyConfigured ?? false
    : swapWallet === 'funding'
    ? walletConfig?.fundingKeyConfigured ?? false
    : true; // Browser wallet doesn't need a server key

  return (
    <div className="jupiter-terminal">
      {/* ── Header ── */}
      <div className="jupiter-terminal-header">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <path d="M8 12h8M12 8l4 4-4 4" />
        </svg>
        Jupiter Swap
        <span className="jup-manual-badge">MANUAL</span>
      </div>
      <div className="jup-panel-hint">
        One-off swaps only · For automated trading → Autopilot tab below
      </div>

      {/* ── Active Wallet Display (driven by header selector) ── */}
      <div className="jup-wallet-selector">
        <div className="jup-wallet-active-display">
          <span className={`jup-wallet-status-dot ${isBrowserWallet ? 'browser' : activeKeyLoaded ? 'loaded' : 'missing'}`} />
          <span className="jup-wallet-active-label">
            {swapWallet.toUpperCase()} WALLET
          </span>
          {isServerWallet && activeAddr && (
            <>
              <span className="jup-wallet-addr" title={activeAddr}>{shortAddr(activeAddr)}</span>
              <span className={`jup-wallet-key-badge ${activeKeyLoaded ? 'ok' : 'missing'}`}>
                {activeKeyLoaded ? '🔑 Key loaded' : '⚠ No key'}
              </span>
            </>
          )}
          {isServerWallet && !activeAddr && !configLoading && (
            <span className="jup-wallet-key-badge missing">⚠ Not configured</span>
          )}
          {isBrowserWallet && (
            <span className="jup-wallet-addr">Connect wallet below to swap</span>
          )}
          {configLoading && (
            <span className="jup-wallet-addr">Loading...</span>
          )}
        </div>
        <div className="jup-wallet-mode-hint">
          {isServerWallet
            ? '🔧 Server-signed mode — Jupiter quote → your wallet key signs → Helius sends'
            : '🌐 Browser mode — Jupiter Terminal handles wallet connection + signing'}
        </div>
      </div>

      {/* ── BROWSER WALLET: Jupiter Terminal widget ── */}
      {isBrowserWallet && (
        <>
          {!jupLoaded && (
            <div className="jupiter-wallet-notice browser">
              🌐 Click &quot;Connect Wallet&quot; below to link your Phantom / Backpack
            </div>
          )}
          <div className="jupiter-terminal-frame" ref={containerRef}>
            <div id="jupiter-swap-container" className="jupiter-swap-container" />
          </div>
        </>
      )}

      {/* ── SERVER WALLET: Server-signed swap panel ── */}
      {isServerWallet && (
        <ServerSwapPanel
          walletRole={swapWallet as 'trading' | 'funding'}
          activeAddr={activeAddr ?? null}
          keyLoaded={activeKeyLoaded}
          inputMint={inputMint}
          outputMint={outputMint}
        />
      )}
    </div>
  );
}

/* ─── Server-Signed Swap Panel ──────────────────────────────────── */

/** Known token metadata for display + correct decimal conversion */
const TOKEN_META: Record<string, { symbol: string; name: string; decimals: number }> = {
  'So11111111111111111111111111111111111111112': { symbol: 'SOL', name: 'Solana', decimals: 9 },
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v': { symbol: 'USDC', name: 'USD Coin', decimals: 6 },
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB': { symbol: 'USDT', name: 'Tether', decimals: 6 },
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN': { symbol: 'JUP', name: 'Jupiter', decimals: 6 },
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263': { symbol: 'BONK', name: 'Bonk', decimals: 5 },
  'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof': { symbol: 'RENDER', name: 'Render', decimals: 8 },
  'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL': { symbol: 'JTO', name: 'Jito', decimals: 9 },
  'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3': { symbol: 'PYTH', name: 'Pyth', decimals: 6 },
};

function getTokenInfo(mint: string) {
  return TOKEN_META[mint] ?? { symbol: mint.slice(0, 6) + '...', name: 'Unknown', decimals: 9 };
}

/** Format raw lamports/smallest-unit to human-readable amount */
function formatTokenAmount(raw: string | number, decimals: number): string {
  const n = typeof raw === 'string' ? parseFloat(raw) : raw;
  if (isNaN(n)) return '0';
  const val = n / Math.pow(10, decimals);
  if (val >= 1) return val.toFixed(4);
  if (val >= 0.01) return val.toFixed(6);
  return val.toFixed(8);
}

function ServerSwapPanel({
  walletRole,
  activeAddr,
  keyLoaded,
  inputMint: propInputMint,
  outputMint: propOutputMint,
}: {
  walletRole: 'trading' | 'funding';
  activeAddr: string | null;
  keyLoaded: boolean;
  inputMint?: string;
  outputMint?: string;
}) {
  const SOL = 'So11111111111111111111111111111111111111112';
  const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');
  const [slippage, setSlippage] = useState('50');
  const [executing, setExecuting] = useState(false);
  const [result, setResult] = useState<{ status: string; signature?: string; error?: string; quote?: Record<string, string> } | null>(null);

  // The selected token from the chart (what the user is looking at)
  const targetMint = propOutputMint || USDC;
  const targetInfo = getTokenInfo(targetMint);

  // BUY = you SPEND SOL → you GET the target token
  // SELL = you SPEND the target token → you GET SOL
  const inputMint = side === 'buy' ? SOL : targetMint;
  const outputMint = side === 'buy' ? targetMint : SOL;
  const inputInfo = getTokenInfo(inputMint);
  const outputInfo = getTokenInfo(outputMint);

  // Human-readable descriptions
  const spendLabel = inputInfo.symbol;
  const receiveLabel = outputInfo.symbol;

  const handleSwap = useCallback(async (dryRun: boolean) => {
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) return;
    if (!dryRun && !keyLoaded) return;
    setExecuting(true);
    setResult(null);

    try {
      // Use CORRECT decimals for the INPUT token
      const lamports = Math.floor(amt * Math.pow(10, inputInfo.decimals));

      const res = await fetch('/api/trade/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputMint,
          outputMint,
          amountLamports: String(lamports),
          slippageBps: parseInt(slippage) || 50,
          side,
          dryRun,
          botSign: !dryRun,
          signerWallet: walletRole,
        }),
      });

      const data = await res.json();
      setResult(data);
    } catch {
      setResult({ status: 'error', error: 'Network error' });
    } finally {
      setExecuting(false);
    }
  }, [amount, keyLoaded, inputMint, outputMint, inputInfo.decimals, slippage, side, walletRole]);

  const shortAddr = (addr: string | null | undefined) =>
    addr && addr.length > 12 ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : addr ?? '—';

  return (
    <div className="jup-server-panel">
      <div className="jup-server-panel-title">
        Swap via {walletRole.toUpperCase()} wallet ({shortAddr(activeAddr)})
      </div>

      {/* ── Buy/Sell toggle ── */}
      <div className="jup-server-side-toggle">
        <button className={`jup-server-side-btn buy ${side === 'buy' ? 'active' : ''}`} onClick={() => { setSide('buy'); setResult(null); }}>
          Buy {targetInfo.symbol}
        </button>
        <button className={`jup-server-side-btn sell ${side === 'sell' ? 'active' : ''}`} onClick={() => { setSide('sell'); setResult(null); }}>
          Sell {targetInfo.symbol}
        </button>
      </div>

      {/* ── Clear swap direction summary ── */}
      <div className="jup-swap-summary">
        <div className="jup-swap-summary-line">
          {side === 'buy'
            ? <>Spending <strong>{spendLabel}</strong> to buy <strong>{receiveLabel}</strong></>
            : <>Selling <strong>{spendLabel}</strong> to receive <strong>{receiveLabel}</strong></>}
        </div>
        <div className="jup-swap-direction">
          <span className="jup-swap-token from">{inputInfo.symbol}</span>
          <span className="jup-swap-arrow">→</span>
          <span className="jup-swap-token to">{outputInfo.symbol}</span>
        </div>
      </div>

      {/* ── Amount input — clearly labeled ── */}
      <div className="jup-server-input-group">
        <label className="jup-server-label">
          Amount of {spendLabel} to spend
        </label>
        <div className="jup-input-with-unit">
          <input
            className="jup-server-input"
            type="number"
            min="0"
            step="0.001"
            placeholder={`0.00 ${spendLabel}`}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <span className="jup-input-unit">{spendLabel}</span>
        </div>
      </div>

      {/* ── Slippage ── */}
      <div className="jup-server-input-group">
        <label className="jup-server-label">
          Max slippage ({parseInt(slippage) ? (parseInt(slippage) / 100).toFixed(2) : '0.50'}%)
        </label>
        <input
          className="jup-server-input"
          type="number"
          min="1"
          max="5000"
          step="1"
          placeholder="50"
          value={slippage}
          onChange={(e) => setSlippage(e.target.value)}
        />
      </div>

      {/* ── Actions ── */}
      <div className="jup-server-actions">
        <button
          className="jup-server-btn dry"
          onClick={() => handleSwap(true)}
          disabled={executing || !amount || parseFloat(amount) <= 0}
        >
          {executing ? '...' : `Preview: ${amount || '?'} ${spendLabel} → ? ${receiveLabel}`}
        </button>
        <button
          className="jup-server-btn live"
          onClick={() => handleSwap(false)}
          disabled={executing || !keyLoaded || !amount || parseFloat(amount) <= 0}
          title={!keyLoaded ? 'Wallet key not loaded — cannot sign' : `Execute swap: ${spendLabel} → ${receiveLabel}`}
        >
          {executing ? '...' : `⚡ Swap ${amount || '?'} ${spendLabel} → ${receiveLabel}`}
        </button>
      </div>

      {/* ── Result display with formatted amounts ── */}
      {result && (
        <div className={`jup-server-result ${result.status === 'confirmed' ? 'success' : result.status === 'simulated' ? 'sim' : 'error'}`}>
          <div className="jup-server-result-status">
            {result.status === 'confirmed' && '✅ Swap Confirmed'}
            {result.status === 'simulated' && '🧪 Quote Preview (not executed)'}
            {(result.status === 'error' || result.status === 'failed') && '❌ Swap Failed'}
          </div>
          {result.signature && (
            <a
              className="jup-server-result-sig"
              href={`https://solscan.io/tx/${result.signature}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              View on Solscan: {result.signature.slice(0, 12)}...{result.signature.slice(-8)}
            </a>
          )}
          {result.error && <div className="jup-server-result-error">{result.error}</div>}
          {result.quote && (
            <div className="jup-server-result-quote">
              <div className="jup-quote-line">
                <span className="jup-quote-label">You spend:</span>
                <span className="jup-quote-value">{formatTokenAmount(result.quote.inAmount, inputInfo.decimals)} {inputInfo.symbol}</span>
              </div>
              <div className="jup-quote-line">
                <span className="jup-quote-label">You receive:</span>
                <span className="jup-quote-value">{formatTokenAmount(result.quote.outAmount, outputInfo.decimals)} {outputInfo.symbol}</span>
              </div>
              {result.quote.priceImpactPct && (
                <div className="jup-quote-line">
                  <span className="jup-quote-label">Price impact:</span>
                  <span className="jup-quote-value">{result.quote.priceImpactPct}%</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="jup-server-info">
        Route: Jupiter API · Signer: {walletRole} wallet · Sender: Helius staked connections
      </div>
    </div>
  );
}
