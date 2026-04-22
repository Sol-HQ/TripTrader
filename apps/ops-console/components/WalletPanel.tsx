'use client';

import { useState, useRef } from 'react';
import { authHeaders } from '@/lib/auth-headers';
import { findToken, shortMint, SOL_MINT } from '@/lib/tokens';
import { solscanAccount } from '@/lib/solscan';
import type { StrategySlot } from '@/components/AutopilotPanel';
import type { WalletBalance, WalletConfig, WalletDiagnostics } from '@/types/trading';

interface Props {
  prices: Record<string, { price: number; change24h: number }>;
  refreshKey?: number;
  strategies?: StrategySlot[];
  networkMode?: 'devnet' | 'mainnet';
  // Shared wallet snapshot (owned by parent page.tsx — single source of truth)
  wallets: WalletBalance[];
  config: WalletConfig | null;
  diagnostics: WalletDiagnostics | null;
  balanceError: string | null;
  loading: boolean;
  onRefresh: () => void;
}

function CopyAddr({ address, label, networkMode }: { address: string; label?: string; networkMode?: 'devnet' | 'mainnet' }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <span className="wallet-addr-actions">
      <a
        href={solscanAccount(address, networkMode)}
        target="_blank"
        rel="noopener noreferrer"
        className="wallet-addr-link"
        title={`View on Solscan: ${address}`}
      >
        {label ?? address}
      </a>
      <button className="wallet-addr-copy-btn" onClick={handleCopy} title={`Click to copy: ${address}`}>
        <span className="wallet-addr-copy-icon">{copied ? '✓' : '⎘'}</span>
      </button>
    </span>
  );
}

export default function WalletPanel({
  prices,
  strategies = [],
  networkMode = 'devnet',
  wallets,
  config,
  diagnostics,
  balanceError,
  loading,
  onRefresh,
}: Props) {
  const [error, setError] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [transferAmount, setTransferAmount] = useState('');
  const [transferDir, setTransferDir] = useState<'fund-to-trade' | 'trade-to-fund' | 'trade-to-cold' | 'external'>('fund-to-trade');
  const [externalAddr, setExternalAddr] = useState('');
  const [externalFrom, setExternalFrom] = useState<'trading' | 'funding'>('trading');
  const [pendingConfirm, setPendingConfirm] = useState<{
    from: string;
    destination: string;
    amountSol: number;
    network: string;
  } | null>(null);
  const pendingBodyRef = useRef<Record<string, unknown> | null>(null);

  const solPrice = prices[SOL_MINT]?.price ?? 0;


  const fundingWallet = wallets.find((w) => w.role === 'funding');
  const tradingWallet = wallets.find((w) => w.role === 'trading');
  const coldWallet = wallets.find((w) => w.role === 'cold');

  const totalPortfolio = wallets.reduce((sum, w) => {
    const solVal = w.solBalance * solPrice;
    const tokenVal = w.tokens.reduce((ts, t) => {
      const p = prices[t.mint]?.price ?? 0;
      return ts + t.uiAmount * p;
    }, 0);
    return sum + solVal + tokenVal;
  }, 0);

  const handleTransfer = async () => {
    const amt = parseFloat(transferAmount);
    if (!amt || amt <= 0) return;

    // Build transfer details for confirmation
    let fromLabel: string;
    let destLabel: string;
    let body: Record<string, unknown>;

    if (transferDir === 'external') {
      if (!externalAddr || externalAddr.length < 32) {
        setError('Enter a valid Solana address');
        return;
      }
      fromLabel = externalFrom === 'funding' ? 'Funding' : 'Trading';
      destLabel = `${externalAddr.slice(0, 8)}…${externalAddr.slice(-4)}`;
      body = { from: externalFrom, destination: externalAddr, amountSol: amt, network: networkMode };
    } else if (transferDir === 'fund-to-trade') {
      fromLabel = 'Funding';
      destLabel = 'Trading';
      body = { from: 'funding', destination: 'trading', amountSol: amt, network: networkMode };
    } else if (transferDir === 'trade-to-fund') {
      fromLabel = 'Trading';
      destLabel = 'Funding';
      body = { from: 'trading', destination: 'funding', amountSol: amt, network: networkMode };
    } else {
      fromLabel = 'Trading';
      destLabel = 'Cold';
      body = { from: 'trading', destination: 'cold', amountSol: amt, network: networkMode };
    }

    // Show confirmation dialog
    setPendingConfirm({ from: fromLabel, destination: destLabel, amountSol: amt, network: networkMode });
    // Store body for execution after confirmation
    pendingBodyRef.current = body;
  };

  const executeConfirmedTransfer = async () => {
    const body = pendingBodyRef.current;
    if (!body) return;
    pendingBodyRef.current = null;
    setPendingConfirm(null);
    setTransferring(true);
    setError('');
    try {
      const res = await fetch('/api/wallet/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (data.error) {
        setError(data.error);
      } else {
        setTransferAmount('');
        onRefresh();
      }
    } catch {
      setError('Transfer failed');
    } finally {
      setTransferring(false);
    }
  };

  const cancelTransfer = () => {
    setPendingConfirm(null);
    pendingBodyRef.current = null;
  };

  const fmtUsd = (v: number) => {
    if (v <= 0) return '$0.00';
    if (v < 0.01) return `$${v.toFixed(6)}`;
    return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const shortAddr = (addr: string) =>
    addr.length > 12 ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : addr;

  /** `signingHost === false` only on Vercel; omit/undefined = assume signing-capable (older API). */
  const onSigningHost = config?.signingHost !== false;
  const hostedReadonly = !!config && config.signingHost === false;

  // Find which strategies are locked to the trading wallet
  const tradingStrategies = strategies.filter((s) => s.armed && s.token_mint);
  const tradingAddr = config?.tradingAddress ?? tradingWallet?.address ?? '';

  // ── Not configured state (show only if NO env vars set at all) ──
  if (!loading && config && !config.tradingKeyConfigured && !config.fundingKeyConfigured && !config.tradingAddress && !config.fundingAddress && !error) {
    // Check if env vars ARE set but failed to decode (bad format)
    const tradingEnvSet = diagnostics?.tradingKeyEnvSet ?? false;
    const fundingEnvSet = diagnostics?.fundingKeyEnvSet ?? false;
    const hasEnvButBadFormat = tradingEnvSet || fundingEnvSet;

    return (
      <div className="wallet-panel">
        <div className="wallet-setup-notice">
          <div className="wallet-setup-title">
            {hasEnvButBadFormat ? '⚠ Wallet Key Format Error' : config.signingHost === false ? 'No wallet addresses in this environment' : 'Wallet Setup Required'}
          </div>
          {config.signingHost === false && !hasEnvButBadFormat && (
            <div className="wallet-setup-steps">
              <div className="wallet-setup-step">
                <span className="wallet-step-num">1</span>
                <span>
                  The hosted app does not store private keys. For signing and transfers, use ops-console on your trading host (e.g. TEO/Optimus) or run <code>pnpm dev</code> locally.
                </span>
              </div>
              <div className="wallet-setup-step">
                <span className="wallet-step-num">2</span>
                <span>
                  To see balances only here, set <code>TRADING_WALLET_ADDRESS</code> / <code>FUNDING_WALLET_ADDRESS</code> in Vercel (public addresses, not secrets).
                </span>
              </div>
            </div>
          )}
          {config.signingHost === false && hasEnvButBadFormat && (
            <div className="wallet-setup-steps">
              <div className="wallet-setup-step">
                <span className="wallet-step-num">!</span>
                <span>
                  {tradingEnvSet && !config.tradingKeyConfigured && 'TRADING_WALLET_PRIVATE_KEY is set but failed to decode — must be base58 (64 bytes). '}
                  {fundingEnvSet && !config.fundingKeyConfigured && 'FUNDING_WALLET_PRIVATE_KEY is set but failed to decode.'}
                </span>
              </div>
            </div>
          )}
          {config.signingHost !== false && hasEnvButBadFormat ? (
            <div className="wallet-setup-steps">
              <div className="wallet-setup-step">
                <span className="wallet-step-num">!</span>
                <span>
                  {tradingEnvSet && !config.tradingKeyConfigured && 'TRADING_WALLET_PRIVATE_KEY is set but failed to decode — must be base58 (64 bytes). '}
                  {fundingEnvSet && !config.fundingKeyConfigured && 'FUNDING_WALLET_PRIVATE_KEY is set but failed to decode.'}
                </span>
              </div>
              <div className="wallet-setup-step">
                <span className="wallet-step-num">→</span>
                <span>Export from Phantom: Settings → Security → Export Private Key → paste the base58 string</span>
              </div>
            </div>
          ) : null}
          {config.signingHost !== false && !hasEnvButBadFormat && (
            <div className="wallet-setup-steps">
              <div className="wallet-setup-step">
                <span className="wallet-step-num">1</span>
                <span>Add <code>TRADING_WALLET_PRIVATE_KEY</code> to <code>.env.local</code> (or Vercel env vars)</span>
              </div>
              <div className="wallet-setup-step">
                <span className="wallet-step-num">2</span>
                <span>Add <code>FUNDING_WALLET_PRIVATE_KEY</code> for deposit control</span>
              </div>
              <div className="wallet-setup-step">
                <span className="wallet-step-num">3</span>
                <span>Restart the dev server (or redeploy on Vercel)</span>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="wallet-panel">
      {hostedReadonly && (
        <div className="wallet-hosted-banner" title="Vercel and similar hosts never run assertCanSign; balances here are from public RPC + public addresses.">
          <span className="wallet-hosted-banner-icon">ℹ</span>
          <span>
            <strong>Hosted view:</strong> this deployment does not sign transactions. What you see below reflects addresses and balances for this app only. Server-side signing and keys live on your trading host (e.g. TEO/Optimus) or a local <code>pnpm dev</code> — not in this process.
          </span>
        </div>
      )}
      {/* ── Portfolio Bar ── */}
      <div className="wallet-portfolio-bar">
        <div className="wallet-portfolio-label">Total Portfolio</div>
        <div className="wallet-portfolio-value">{fmtUsd(totalPortfolio)}</div>
        <span className={`wallet-network-pill ${networkMode}`}>
          <span className={`wallet-network-dot ${networkMode}`} />
          {networkMode === 'mainnet' ? 'Mainnet' : 'Devnet'}
        </span>
        <span className={`wallet-rpc-pill ${diagnostics?.rpcConfigured ? 'connected' : 'disconnected'}`}>
          {diagnostics?.rpcConfigured ? 'RPC Connected' : 'No RPC'}
        </span>
        <button
          className="wallet-refresh-btn"
          onClick={onRefresh}
          disabled={loading}
          title="Refresh balances"
        >
          {loading ? '...' : '↻'}
        </button>
      </div>

      {error && <div className="wallet-error">{error}</div>}
      {balanceError && !error && <div className="wallet-error wallet-error-rpc">{balanceError}</div>}

      {/* ── Two-Column Layout: Funding | Trading ── */}
      <div className="wallet-dual-layout">
        {/* ── FUNDING WALLET ── */}
        <div className="wallet-section wallet-section-funding">
          <div className="wallet-section-header">
            <span className="wallet-role-badge wallet-badge-funding">FUNDING</span>
            <span className={`wallet-card-network ${networkMode}`}>{networkMode === 'mainnet' ? 'MAINNET' : 'DEVNET'}</span>
            <span className="wallet-section-subtitle">Deposit & hold SOL</span>
          </div>
          {fundingWallet ? (
            <>
              <div className="wallet-balance-block">
                <div className="wallet-balance-sol">{fundingWallet.solBalance.toFixed(4)} SOL</div>
                <div className="wallet-balance-usd">{fmtUsd(fundingWallet.solBalance * solPrice)}</div>
              </div>
              <div className="wallet-addr-row">
                <span className="wallet-addr-label">Address</span>
                <CopyAddr address={fundingWallet.address} label={shortAddr(fundingWallet.address)} networkMode={networkMode} />
              </div>
              {fundingWallet.tokens.length > 0 && (
                <div className="wallet-holdings-compact">
                  <div className="wallet-holdings-title">Tokens ({fundingWallet.tokens.length})</div>
                  {fundingWallet.tokens
                    .sort((a, b) => (b.uiAmount * (prices[b.mint]?.price ?? 0)) - (a.uiAmount * (prices[a.mint]?.price ?? 0)))
                    .slice(0, 5)
                    .map((t) => {
                      const info = findToken(t.mint);
                      const val = t.uiAmount * (prices[t.mint]?.price ?? 0);
                      return (
                        <div className="wallet-holding-row" key={t.mint}>
                          <span className="wallet-holding-symbol">{info?.symbol ?? shortMint(t.mint)}</span>
                          <span className="wallet-holding-balance">{t.uiAmount < 0.001 ? t.uiAmount.toFixed(6) : t.uiAmount.toLocaleString('en-US', { maximumFractionDigits: 4 })}</span>
                          <span className="wallet-holding-value">{val > 0 ? fmtUsd(val) : '—'}</span>
                        </div>
                      );
                    })}
                </div>
              )}
              <div className="wallet-status-row">
                <span
                  className={`wallet-status-dot ${
                    onSigningHost ? (config?.fundingKeyConfigured ? 'dot-green' : 'dot-yellow') : 'dot-yellow'
                  }`}
                />
                <span className="wallet-status-text">
                  {!onSigningHost
                    ? config?.fundingKeyConfigured
                      ? 'Key in env, but this deployment never signs — remove keys from hosted env; use a signing host.'
                      : 'View-only on this service — no funding private key in this process.'
                    : config?.fundingKeyConfigured
                    ? `Key loaded — can sign transfers (${networkMode})`
                    : `Address-only — read-only mode (${networkMode})`}
                </span>
              </div>
              {!config?.fundingKeyConfigured && diagnostics?.fundingKeyError && (
                <div className="wallet-key-error">⚠ {diagnostics.fundingKeyError}</div>
              )}
            </>
          ) : config?.fundingAddress ? (
            <div className="wallet-balance-block">
              <div className="wallet-balance-sol">0.0000 SOL</div>
              <div className="wallet-balance-usd">$0.00</div>
              <div className="wallet-addr-row">
                <span className="wallet-addr-label">Address</span>
                <CopyAddr address={config.fundingAddress} label={shortAddr(config.fundingAddress)} networkMode={networkMode} />
              </div>
              <div className="wallet-status-row">
                <span
                  className={`wallet-status-dot ${
                    onSigningHost ? (config.fundingKeyConfigured ? 'dot-green' : 'dot-yellow') : 'dot-yellow'
                  }`}
                />
                <span className="wallet-status-text">
                  {!onSigningHost
                    ? config.fundingKeyConfigured
                      ? 'Key in env, but this deployment never signs — remove keys from hosted env.'
                      : 'View-only on this service — no funding private key in this process.'
                    : config.fundingKeyConfigured
                    ? 'Key loaded — can transfer'
                    : 'Watch-only'}
                </span>
              </div>
            </div>
          ) : (
            <div className="wallet-empty-state">Not configured</div>
          )}
        </div>

        {/* ── TRADING WALLET ── */}
        <div className="wallet-section wallet-section-trading">
          <div className="wallet-section-header">
            <span className="wallet-role-badge wallet-badge-trading">TRADING</span>
            <span className={`wallet-card-network ${networkMode}`}>{networkMode === 'mainnet' ? 'MAINNET' : 'DEVNET'}</span>
            <span className="wallet-section-subtitle">Bot executes swaps here</span>
          </div>
          {tradingWallet ? (
            <>
              <div className="wallet-balance-block">
                <div className="wallet-balance-sol">{tradingWallet.solBalance.toFixed(4)} SOL</div>
                <div className="wallet-balance-usd">{fmtUsd(tradingWallet.solBalance * solPrice)}</div>
              </div>
              <div className="wallet-addr-row">
                <span className="wallet-addr-label">Address</span>
                <CopyAddr address={tradingWallet.address} label={shortAddr(tradingWallet.address)} networkMode={networkMode} />
              </div>
              {/* Strategy connections */}
              {tradingStrategies.length > 0 && (
                <div className="wallet-strategy-links">
                  <div className="wallet-strategy-links-title">Locked Strategies</div>
                  {tradingStrategies.map((s) => {
                    const tok = findToken(s.token_mint);
                    return (
                      <div className="wallet-strategy-link-row" key={s.id}>
                        <span className="wallet-strategy-link-dot" />
                        <span className="wallet-strategy-link-name">{s.name}</span>
                        <span className="wallet-strategy-link-token">{tok?.symbol ?? shortMint(s.token_mint)}</span>
                      </div>
                    );
                  })}
                </div>
              )}
              {tradingWallet.tokens.length > 0 && (
                <div className="wallet-holdings-compact">
                  <div className="wallet-holdings-title">Holdings ({tradingWallet.tokens.length})</div>
                  {tradingWallet.tokens
                    .sort((a, b) => (b.uiAmount * (prices[b.mint]?.price ?? 0)) - (a.uiAmount * (prices[a.mint]?.price ?? 0)))
                    .slice(0, 5)
                    .map((t) => {
                      const info = findToken(t.mint);
                      const val = t.uiAmount * (prices[t.mint]?.price ?? 0);
                      return (
                        <div className="wallet-holding-row" key={t.mint}>
                          <span className="wallet-holding-symbol">{info?.symbol ?? shortMint(t.mint)}</span>
                          <span className="wallet-holding-balance">{t.uiAmount < 0.001 ? t.uiAmount.toFixed(6) : t.uiAmount.toLocaleString('en-US', { maximumFractionDigits: 4 })}</span>
                          <span className="wallet-holding-value">{val > 0 ? fmtUsd(val) : '—'}</span>
                        </div>
                      );
                    })}
                </div>
              )}
              <div className="wallet-status-row">
                <span
                  className={`wallet-status-dot ${
                    onSigningHost
                      ? config?.tradingKeyConfigured
                        ? 'dot-green'
                        : 'dot-red'
                      : config?.tradingKeyConfigured
                      ? 'dot-yellow'
                      : 'dot-yellow'
                  }`}
                />
                <span className="wallet-status-text">
                  {!onSigningHost
                    ? config?.tradingKeyConfigured
                      ? 'Key in env, but this deployment never signs — remove keys from hosted env; use a signing host.'
                      : 'View-only on this service — private keys are not in this process (expected on Vercel).'
                    : config?.tradingKeyConfigured
                    ? `Key loaded — trades active (${networkMode})`
                    : `Key not loaded — read-only (${networkMode})`}
                </span>
              </div>
              {!config?.tradingKeyConfigured && diagnostics?.tradingKeyError && (onSigningHost || !/TRADING_WALLET_PRIVATE_KEY is not set/i.test(diagnostics.tradingKeyError)) && (
                <div className="wallet-key-error">⚠ {diagnostics.tradingKeyError}</div>
              )}
            </>
          ) : config?.tradingAddress ? (
            <div className="wallet-balance-block">
              <div className="wallet-balance-sol">0.0000 SOL</div>
              <div className="wallet-balance-usd">$0.00</div>
              <div className="wallet-addr-row">
                <span className="wallet-addr-label">Address</span>
                <CopyAddr address={config.tradingAddress} label={shortAddr(config.tradingAddress)} networkMode={networkMode} />
              </div>
              <div className="wallet-status-row">
                <span
                  className={`wallet-status-dot ${
                    onSigningHost
                      ? config.tradingKeyConfigured
                        ? 'dot-green'
                        : 'dot-red'
                      : config.tradingKeyConfigured
                      ? 'dot-yellow'
                      : 'dot-yellow'
                  }`}
                />
                <span className="wallet-status-text">
                  {!onSigningHost
                    ? config.tradingKeyConfigured
                      ? 'Key in env, but this deployment never signs — remove keys from hosted env.'
                      : 'View-only on this service — address is shown; signing is on your trading host.'
                    : config.tradingKeyConfigured
                    ? 'Key loaded — trades active'
                    : 'Address found — key not loaded (this process)'}
                </span>
              </div>
              {!config.tradingKeyConfigured && diagnostics?.tradingKeyError && (onSigningHost || !/TRADING_WALLET_PRIVATE_KEY is not set/i.test(diagnostics.tradingKeyError)) && (
                <div className="wallet-key-error">⚠ {diagnostics.tradingKeyError}</div>
              )}
            </div>
          ) : (
            <div className="wallet-empty-state">
              <div className="wallet-empty-title">Not configured</div>
              <div className="wallet-empty-hint">
                {onSigningHost ? (
                  <>
                    Set <code>TRADING_WALLET_PRIVATE_KEY</code> in .env.local (base58 secret key)
                  </>
                ) : (
                  <>Set <code>TRADING_WALLET_ADDRESS</code> for a read-only balance view here, or open ops-console on the machine that holds keys.</>
                )}
              </div>
              {diagnostics?.tradingKeyEnvSet && (
                <div className="wallet-key-error">
                  ⚠ {diagnostics.tradingKeyError ?? 'Key is set but failed to load — check format'}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Transfer Controls ── */}
      {onSigningHost && (config?.tradingKeyConfigured || config?.fundingKeyConfigured) && (
        <div className="wallet-transfer-section">
          <div className="wallet-transfer-title">Transfer SOL</div>
          <div className="wallet-transfer-row">
            <select
              className="wallet-transfer-dest"
              value={transferDir}
              onChange={(e) => setTransferDir(e.target.value as typeof transferDir)}
              title="Transfer direction"
            >
              {config?.fundingKeyConfigured && (
                <option value="fund-to-trade">Funding → Trading</option>
              )}
              {config?.tradingKeyConfigured && config?.fundingAddress && (
                <option value="trade-to-fund">Trading → Funding</option>
              )}
              {config?.tradingKeyConfigured && config?.coldAddress && (
                <option value="trade-to-cold">Trading → Treasury</option>
              )}
              {networkMode !== 'mainnet' && (
                <option value="external">Send to External Address</option>
              )}
            </select>
            {transferDir === 'external' && (
              <>
                <select
                  className="wallet-transfer-from"
                  value={externalFrom}
                  onChange={(e) => setExternalFrom(e.target.value as 'trading' | 'funding')}
                  title="Send from"
                >
                  {config?.tradingKeyConfigured && <option value="trading">From Trading</option>}
                  {config?.fundingKeyConfigured && <option value="funding">From Funding</option>}
                </select>
                <input
                  className="wallet-transfer-addr"
                  type="text"
                  placeholder="Destination address (base58)"
                  value={externalAddr}
                  onChange={(e) => setExternalAddr(e.target.value.trim())}
                />
              </>
            )}
            <input
              className="wallet-transfer-amount"
              type="number"
              step="0.001"
              min="0"
              placeholder="SOL"
              value={transferAmount}
              onChange={(e) => setTransferAmount(e.target.value)}
            />
            <button
              className="wallet-transfer-btn"
              onClick={handleTransfer}
              disabled={transferring || !transferAmount || parseFloat(transferAmount) <= 0}
            >
              {transferring ? '...' : 'Send'}
            </button>
          </div>
          {/* ── Transfer Confirmation Dialog ── */}
          {pendingConfirm && (
            <div className="wallet-confirm-overlay">
              <div className="wallet-confirm-dialog">
                <div className="wallet-confirm-title">Confirm Transfer</div>
                <div className="wallet-confirm-detail">
                  <span className="wallet-confirm-label">From:</span>
                  <span>{pendingConfirm.from}</span>
                </div>
                <div className="wallet-confirm-detail">
                  <span className="wallet-confirm-label">To:</span>
                  <span>{pendingConfirm.destination}</span>
                </div>
                <div className="wallet-confirm-detail">
                  <span className="wallet-confirm-label">Amount:</span>
                  <span>{pendingConfirm.amountSol} SOL</span>
                </div>
                <div className="wallet-confirm-detail">
                  <span className="wallet-confirm-label">Network:</span>
                  <span className={`wallet-network-pill ${pendingConfirm.network}`}>
                    {pendingConfirm.network === 'mainnet' ? 'MAINNET' : 'DEVNET'}
                  </span>
                </div>
                <div className="wallet-confirm-actions">
                  <button className="wallet-confirm-cancel" onClick={cancelTransfer}>Cancel</button>
                  <button className="wallet-confirm-send" onClick={executeConfirmedTransfer}>
                    Confirm &amp; Send
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Cold Wallet (if configured) ── */}
      {coldWallet && (
        <div className="wallet-cold-row">
          <span className="wallet-role-badge wallet-badge-cold">TREASURY</span>
          <span className="wallet-cold-balance">{coldWallet.solBalance.toFixed(4)} SOL</span>
          <span className="wallet-cold-usd">{fmtUsd(coldWallet.solBalance * solPrice)}</span>
          <CopyAddr address={coldWallet.address} label={shortAddr(coldWallet.address)} networkMode={networkMode} />
        </div>
      )}

      {/* External address sends available on devnet only. Mainnet: internal wallets only. */}
    </div>
  );
}
