'use client';

import { useEffect, useRef, useCallback, useState } from 'react';
import { useWallet } from '@solana/wallet-adapter-react';
import { authHeaders } from '@/lib/auth-headers';
import { SOL_MINT, shortMint } from '@/lib/tokens';
import { solscanTx } from '@/lib/solscan';
import type { WalletConfig } from '@/types/trading';

interface Props {
  inputMint?: string;
  outputMint?: string;
  /** Wallet selection from the header — drives which wallet is used for swaps */
  activeWallet?: 'trading' | 'funding' | 'browser' | null;
  networkMode?: 'devnet' | 'mainnet';
}

type SwapWallet = 'trading' | 'funding' | 'browser';

const JUPITER_CDN = 'https://plugin.jup.ag/plugin-v1.js';

declare global {
  interface Window {
    Jupiter?: {
      init: (config: Record<string, unknown>) => void;
      close: () => void;
      resume: () => void;
      syncProps: (props: Record<string, unknown>) => void;
      _instance?: boolean;
    };
  }
}

export default function JupiterTerminal({ inputMint, outputMint, activeWallet, networkMode = 'devnet' }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const scriptLoaded = useRef(false);
  const initialized = useRef(false);
  const [jupLoaded, setJupLoaded] = useState(false);

  // ── Solana wallet adapter (for browser wallet passthrough) ──
  const wallet = useWallet();

  // ── Wallet state — synced from parent header selector ──
  const swapWallet: SwapWallet | null = activeWallet ?? null;
  const isServerWallet = swapWallet === 'trading' || swapWallet === 'funding';
  const isBrowserWallet = swapWallet === 'browser';
  const noWalletSelected = swapWallet === null;

  // ── Wallet config (addresses + key status) ──
  const [walletConfig, setWalletConfig] = useState<WalletConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/wallet/balances?network=${networkMode}`, {
          headers: authHeaders(),
        });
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
  }, [networkMode]);

  // ── Initialize Jupiter widget ONCE with passthrough enabled ──
  const initJupiter = useCallback(() => {
    if (!window.Jupiter || !containerRef.current || initialized.current) return;
    initialized.current = true;
    setJupLoaded(true);

    window.Jupiter.init({
      displayMode: 'integrated',
      integratedTargetId: 'jupiter-swap-container',
      formProps: {
        initialInputMint: inputMint || SOL_MINT,
        initialOutputMint: outputMint || SOL_MINT,
      },
      // Passthrough mode: OUR app controls the wallet, Jupiter just uses it
      enableWalletPassthrough: true,
      passthroughWalletContextState: wallet.connected ? wallet : undefined,
      onRequestConnectWallet: () => {
        // Jupiter's "Connect Wallet" button triggers our wallet adapter
        wallet.select(wallet.wallets[0]?.adapter?.name ?? null);
        wallet.connect().catch(() => { /* user cancelled */ });
      },
      branding: {
        name: 'KnighTrader',
      },
      onSuccess: ({ txid }: { txid: string }) => {
        console.log('[KnighTrader] Jupiter swap success:', txid);
      },
      onSwapError: ({ error }: { error: string }) => {
        console.warn('[KnighTrader] Jupiter swap error:', error);
      },
    });
  }, [inputMint, outputMint, wallet]);

  // ── Load Jupiter script once, init once ──
  useEffect(() => {
    if (scriptLoaded.current) {
      if (window.Jupiter && !initialized.current) initJupiter();
      return;
    }

    const existingScript = document.querySelector(`script[src="${JUPITER_CDN}"]`);
    if (existingScript) {
      scriptLoaded.current = true;
      if (window.Jupiter) initJupiter();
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

  // ── Sync wallet state to Jupiter whenever wallet adapter state changes ──
  useEffect(() => {
    if (!window.Jupiter?.syncProps || !initialized.current) return;
    window.Jupiter.syncProps({
      passthroughWalletContextState: wallet.connected ? wallet : undefined,
    });
  }, [wallet.connected, wallet.publicKey, wallet.signTransaction, wallet.signAllTransactions]);

  // ── Resolve display info for active wallet ──
  const activeAddr: string | null = swapWallet === 'trading'
    ? walletConfig?.tradingAddress ?? null
    : swapWallet === 'funding'
    ? walletConfig?.fundingAddress ?? null
    : null;

  const proxyRemote = Boolean(walletConfig?.tradesProxiedToTradingHost);
  const keyMaterialOk = swapWallet === 'trading'
    ? (walletConfig?.tradingKeyConfigured || proxyRemote) ?? false
    : swapWallet === 'funding'
    ? (walletConfig?.fundingKeyConfigured || proxyRemote) ?? false
    : true; // Browser wallet doesn't need a server key

  const onSigningHost = walletConfig?.signingHost !== false;
  const canServerSign = isServerWallet && onSigningHost && keyMaterialOk;
  const hostedMirror = isServerWallet && walletConfig != null && walletConfig.signingHost === false;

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
          <span
            className={`jup-wallet-status-dot ${
              noWalletSelected
                ? 'disconnected'
                : isBrowserWallet
                ? 'browser'
                : hostedMirror
                ? 'mirror'
                : keyMaterialOk
                ? 'loaded'
                : 'missing'
            }`}
          />
          <span className="jup-wallet-active-label">
            {noWalletSelected ? 'NO WALLET' : `${swapWallet!.toUpperCase()} WALLET`}
          </span>
          {noWalletSelected && (
            <span className="jup-wallet-addr">Select a wallet above to swap</span>
          )}
          {isServerWallet && activeAddr && (
            <>
              <span className="jup-wallet-addr" title={activeAddr}>{shortMint(activeAddr)}</span>
              <span
                className={`jup-wallet-key-badge ${
                  canServerSign ? 'ok' : hostedMirror ? 'mirror' : 'missing'
                }`}
                title={
                  canServerSign
                    ? 'This server can sign for this wallet.'
                    : hostedMirror
                    ? 'This deploy has no signing keys. Open this app on your trading machine to server-sign, or use browser wallet.'
                    : 'Private key is not available in this server process.'
                }
              >
                {canServerSign
                  ? '🔑 Key loaded'
                  : hostedMirror
                  ? '◔ No server key here'
                  : '⚠ No key on server'}
              </span>
            </>
          )}
          {isServerWallet && !activeAddr && !configLoading && (
            <span className="jup-wallet-key-badge missing">⚠ Not configured</span>
          )}
          {isBrowserWallet && (
            <span className="jup-wallet-addr">
              {wallet.connected
                ? `${shortMint(wallet.publicKey?.toBase58() ?? '')} connected`
                : 'Connect wallet below to swap'}
            </span>
          )}
          {configLoading && !noWalletSelected && (
            <span className="jup-wallet-addr">Loading...</span>
          )}
        </div>
        <div className="jup-wallet-mode-hint">
          {noWalletSelected
            ? '⬆ Click Trading, Funding, or Browser in the header to begin'
            : hostedMirror
            ? '◔ This site’s server doesn’t hold your key — open the app on your trading box for server-signed swaps, or use browser wallet'
            : isServerWallet
            ? '🔧 Server-signed mode — Jupiter quote → your wallet key signs → Helius sends'
            : '🌐 Browser mode — Jupiter Terminal handles wallet connection + signing'}
        </div>
      </div>

      {/* ── Jupiter Terminal widget (always mounted, hidden when not in browser mode) ── */}
      <div className="jupiter-terminal-frame" ref={containerRef} hidden={!isBrowserWallet}>
        {isBrowserWallet && !jupLoaded && (
          <div className="jupiter-wallet-notice browser">
            🌐 Click &quot;Connect Wallet&quot; below to link your Phantom / Backpack
          </div>
        )}
        <div id="jupiter-swap-container" className="jupiter-swap-container" />
      </div>

      {/* ── SERVER WALLET: Server-signed swap panel ── */}
      {isServerWallet && (
        <ServerSwapPanel
          walletRole={swapWallet as 'trading' | 'funding'}
          activeAddr={activeAddr ?? null}
          keyLoaded={canServerSign}
          signingHost={onSigningHost}
          keyMaterialOk={keyMaterialOk}
          inputMint={inputMint}
          outputMint={outputMint}
          networkMode={networkMode}
        />
      )}

      {/* ── NO WALLET: prompt user to select one ── */}
      {noWalletSelected && (
        <div className="jupiter-wallet-notice">
          Select a wallet from the header to enable swaps
        </div>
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
  signingHost,
  keyMaterialOk,
  inputMint: propInputMint,
  outputMint: propOutputMint,
  networkMode = 'devnet',
}: {
  walletRole: 'trading' | 'funding';
  activeAddr: string | null;
  keyLoaded: boolean;
  /** Same process that runs assertCanSign (false on Vercel). */
  signingHost: boolean;
  /** Private key decodes in this process (may still be blocked if !signingHost). */
  keyMaterialOk: boolean;
  inputMint?: string;
  outputMint?: string;
  networkMode?: 'devnet' | 'mainnet';
}) {
  const SOL = 'So11111111111111111111111111111111111111112';
  const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');
  const [slippage, setSlippage] = useState('10');
  const [executing, setExecuting] = useState(false);
  const [result, setResult] = useState<{
    status: string;
    signature?: string;
    error?: string;
    quote?: Record<string, string>;
  } | null>(null);

  // ── Live quote state ──
  interface LiveQuote {
    inAmount: string;
    outAmount: string;
    otherAmountThreshold: string;
    priceImpactPct: string;
    slippageBps: number;
    routePlan?: { swapInfo: { label: string; inAmount: string; outAmount: string; feeAmount: string }; percent: number }[];
  }
  const [liveQuote, setLiveQuote] = useState<LiveQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState('');
  const quoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quoteAbort = useRef<AbortController | null>(null);

  // The selected token from the chart (what the user is looking at)
  const targetMint = propOutputMint || USDC;
  const targetInfo = getTokenInfo(targetMint);

  // BUY = you SPEND SOL → you GET the target token
  // SELL = you SPEND the target token → you GET SOL
  const inputMint = side === 'buy' ? SOL : targetMint;
  const outputMint = side === 'buy' ? targetMint : SOL;
  const inputInfo = getTokenInfo(inputMint);
  const outputInfo = getTokenInfo(outputMint);

  const spendLabel = inputInfo.symbol;
  const receiveLabel = outputInfo.symbol;

  // ── Auto-fetch Jupiter quote when amount/side/slippage changes ──
  useEffect(() => {
    // Clear previous timer + abort
    if (quoteTimer.current) clearTimeout(quoteTimer.current);
    if (quoteAbort.current) quoteAbort.current.abort();

    const amt = parseFloat(amount);
    if (!amt || amt <= 0 || inputMint === outputMint) {
      setLiveQuote(null);
      setQuoteError('');
      return;
    }

    setQuoteLoading(true);
    setQuoteError('');

    // Debounce 400ms
    quoteTimer.current = setTimeout(async () => {
      const controller = new AbortController();
      quoteAbort.current = controller;

      try {
        const lamports = Math.floor(amt * Math.pow(10, inputInfo.decimals));
        const url = `/api/jupiter/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${lamports}&slippageBps=${parseInt(slippage) || 10}`;
        const res = await fetch(url, { headers: authHeaders(), signal: controller.signal });
        const data = await res.json();

        if (controller.signal.aborted) return;

        if (data.error) {
          setQuoteError(data.error);
          setLiveQuote(null);
        } else {
          setLiveQuote(data);
          setQuoteError('');
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setQuoteError('Failed to fetch quote');
        setLiveQuote(null);
      } finally {
        if (!controller.signal.aborted) setQuoteLoading(false);
      }
    }, 400);

    return () => {
      if (quoteTimer.current) clearTimeout(quoteTimer.current);
      if (quoteAbort.current) quoteAbort.current.abort();
    };
  }, [amount, inputMint, outputMint, inputInfo.decimals, slippage, side]);

  // ── Execute swap (always live — no more dry run button) ──
  const handleSwap = useCallback(async () => {
    const amt = parseFloat(amount);
    if (!amt || amt <= 0 || !keyLoaded) return;
    setExecuting(true);
    setResult(null);

    try {
      const lamports = Math.floor(amt * Math.pow(10, inputInfo.decimals));

      const res = await fetch('/api/trade/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          inputMint,
          outputMint,
          amountLamports: String(lamports),
          slippageBps: parseInt(slippage) || 10,
          side,
          dryRun: false,
          botSign: true,
          signerWallet: walletRole,
          network: networkMode,
        }),
      });

      const data = await res.json();
      setResult(data);
    } catch {
      setResult({ status: 'error', error: 'Network error' });
    } finally {
      setExecuting(false);
    }
  }, [amount, keyLoaded, inputMint, outputMint, inputInfo.decimals, slippage, side, walletRole, networkMode]);

  // Computed values from live quote
  const estimatedOutput = liveQuote
    ? formatTokenAmount(liveQuote.outAmount, outputInfo.decimals)
    : null;
  const minReceived = liveQuote?.otherAmountThreshold
    ? formatTokenAmount(liveQuote.otherAmountThreshold, outputInfo.decimals)
    : null;
  const priceImpact = liveQuote?.priceImpactPct ?? null;
  const routeHops = liveQuote?.routePlan ?? [];

  // Effective rate (how much output per 1 unit of input)
  const effectiveRate = liveQuote
    ? (parseFloat(liveQuote.outAmount) / Math.pow(10, outputInfo.decimals)) /
      (parseFloat(liveQuote.inAmount) / Math.pow(10, inputInfo.decimals))
    : null;

  return (
    <div className="jup-server-panel">
      <div className="jup-server-panel-title">
        Swap via {walletRole.toUpperCase()} wallet ({shortMint(activeAddr ?? '')})
      </div>

      {/* ── Buy/Sell toggle ── */}
      <div className="jup-server-side-toggle">
        <button
          className={`jup-server-side-btn buy ${side === 'buy' ? 'active' : ''}`}
          onClick={() => { setSide('buy'); setResult(null); setLiveQuote(null); }}
        >
          Buy {targetInfo.symbol}
        </button>
        <button
          className={`jup-server-side-btn sell ${side === 'sell' ? 'active' : ''}`}
          onClick={() => { setSide('sell'); setResult(null); setLiveQuote(null); }}
        >
          Sell {targetInfo.symbol}
        </button>
      </div>

      {/* ── Swap direction ── */}
      <div className="jup-swap-summary">
        <div className="jup-swap-direction">
          <span className="jup-swap-token from">{inputInfo.symbol}</span>
          <span className="jup-swap-arrow">→</span>
          <span className="jup-swap-token to">{outputInfo.symbol}</span>
        </div>
      </div>

      {/* ── Amount input ── */}
      <div className="jup-server-input-group">
        <label className="jup-server-label">
          You spend
        </label>
        <div className="jup-input-with-unit">
          <input
            className="jup-server-input"
            type="number"
            min="0"
            step="0.001"
            placeholder="0.00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <span className="jup-input-unit">{spendLabel}</span>
        </div>
      </div>

      {/* ── LIVE ESTIMATE — the core feature ── */}
      <div className="jup-estimate-box">
        <label className="jup-server-label">You receive (estimated)</label>
        <div className={`jup-estimate-value ${quoteLoading ? 'loading' : estimatedOutput ? 'ready' : ''}`}>
          {quoteLoading && <span className="jup-estimate-spinner">⟳</span>}
          {!quoteLoading && estimatedOutput && (
            <>
              <span className="jup-estimate-amount">~{estimatedOutput}</span>
              <span className="jup-estimate-token">{receiveLabel}</span>
            </>
          )}
          {!quoteLoading && !estimatedOutput && !quoteError && (
            <span className="jup-estimate-placeholder">Enter amount above</span>
          )}
          {!quoteLoading && quoteError && (
            <span className="jup-estimate-error">{quoteError}</span>
          )}
        </div>
        {effectiveRate !== null && (
          <div className="jup-estimate-rate">
            1 {spendLabel} ≈ {effectiveRate >= 1 ? effectiveRate.toFixed(4) : effectiveRate.toFixed(8)} {receiveLabel}
          </div>
        )}
      </div>

      {/* ── Route + Fee Details (expand when quote is available) ── */}
      {liveQuote && (() => {
        const impactNum = parseFloat(priceImpact || '0');
        const impactDisplay = priceImpact
          ? (Math.abs(impactNum) < 0.0001 ? '<0.0001%' : `${impactNum >= 0 ? '' : ''}${impactNum.toFixed(4)}%`)
          : '<0.01%';
        const impactTitle = priceImpact ? `${priceImpact}%` : '<0.01%';
        return (
          <div className="jup-route-details">
            <div className="jup-route-header">Route Details</div>

            <div className="jup-route-list">
              <div className="jup-route-row">
                <span className="jup-route-label">Min received</span>
                <span className="jup-route-value" title={`${minReceived} ${receiveLabel}`}>
                  {minReceived} <span className="jup-route-unit">{receiveLabel}</span>
                </span>
              </div>
              <div className="jup-route-row">
                <span className="jup-route-label">Price impact</span>
                <span
                  className={`jup-route-value ${Math.abs(impactNum) > 1 ? 'warn' : ''}`}
                  title={impactTitle}
                >
                  {impactDisplay}
                </span>
              </div>
              <div className="jup-route-row">
                <span className="jup-route-label">Slippage tol.</span>
                <span className="jup-route-value">
                  {(parseInt(slippage) / 100).toFixed(2)}%
                </span>
              </div>
              <div className="jup-route-row">
                <span className="jup-route-label">Priority fee</span>
                <span className="jup-route-value" title="Auto — Helius staked RPC computes priority fee dynamically">Auto · Helius</span>
              </div>
            </div>

            {/* Route hops — own row, wraps cleanly */}
            {routeHops.length > 0 && (
              <div className="jup-route-hops">
                <span className="jup-route-label">Route</span>
                <div className="jup-route-hops-list">
                  {routeHops.map((hop, i) => (
                    <span key={i} className="jup-route-hop">
                      <span className="jup-route-hop-name">{hop.swapInfo.label || 'DEX'}</span>
                      {hop.percent < 100 && <span className="jup-route-pct">{hop.percent}%</span>}
                      {i < routeHops.length - 1 && <span className="jup-route-hop-arrow">→</span>}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* ── Slippage control ── */}
      <div className="jup-server-input-group jup-slippage-row">
        <label className="jup-server-label">
          Slippage
        </label>
        <div className="jup-slippage-presets">
          {['10', '25', '50', '100', '300'].map((val) => (
            <button
              key={val}
              className={`jup-slippage-btn ${slippage === val ? 'active' : ''}`}
              onClick={() => setSlippage(val)}
            >
              {(parseInt(val) / 100).toFixed(2)}%
            </button>
          ))}
          <div className="jup-input-with-unit jup-slippage-custom">
            <input
              className="jup-server-input"
              type="number"
              min="1"
              max="5000"
              step="1"
              title="Custom slippage in basis points"
              placeholder="50"
              value={slippage}
              onChange={(e) => setSlippage(e.target.value)}
            />
            <span className="jup-input-unit">bps</span>
          </div>
        </div>
      </div>

      {/* ── Execute button ── */}
      <div className="jup-server-actions">
        <button
          className="jup-server-btn live"
          onClick={handleSwap}
          disabled={executing || !keyLoaded || !amount || parseFloat(amount) <= 0 || !liveQuote}
          title={
            !signingHost
              ? 'This deployment does not sign — use ops-console on the trading host (e.g. TEO) or pnpm dev locally'
              : !keyMaterialOk
              ? 'Wallet private key is not set or failed to load in this process'
              : !keyLoaded
              ? 'Cannot sign'
              : !liveQuote
              ? 'Waiting for quote...'
              : `Swap ${amount} ${spendLabel} → ~${estimatedOutput} ${receiveLabel}`
          }
        >
          {executing
            ? 'Swapping...'
            : liveQuote
            ? `⚡ Swap ${amount || '?'} ${spendLabel} → ~${estimatedOutput} ${receiveLabel}`
            : `⚡ Swap ${spendLabel} → ${receiveLabel}`}
        </button>
      </div>

      {/* ── Execution result ── */}
      {result && (
        <div className={`jup-server-result ${result.status === 'confirmed' ? 'success' : result.status === 'simulated' ? 'sim' : 'error'}`}>
          <div className="jup-server-result-status">
            {result.status === 'confirmed' && '✅ Swap Confirmed'}
            {result.status === 'simulated' && '🧪 Simulated'}
            {(result.status === 'error' || result.status === 'failed') && '❌ Swap Failed'}
          </div>
          {result.signature && (
            <a
              className="jup-server-result-sig"
              href={solscanTx(result.signature, networkMode)}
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
                <span className="jup-quote-label">Spent:</span>
                <span className="jup-quote-value">{formatTokenAmount(result.quote.inAmount, inputInfo.decimals)} {inputInfo.symbol}</span>
              </div>
              <div className="jup-quote-line">
                <span className="jup-quote-label">Received:</span>
                <span className="jup-quote-value">{formatTokenAmount(result.quote.outAmount, outputInfo.decimals)} {outputInfo.symbol}</span>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="jup-server-info">
        Jupiter Swap V1 API · {walletRole} wallet signs · Helius staked RPC sends
      </div>
    </div>
  );
}
