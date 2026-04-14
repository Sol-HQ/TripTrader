'use client';

import { useState, useEffect, useCallback } from 'react';
import { findToken, shortMint } from '@/lib/tokens';
import type { StrategySlot } from '@/components/AutopilotPanel';

interface TokenBalance {
  mint: string;
  amount: string;
  decimals: number;
  uiAmount: number;
}

interface WalletBalance {
  address: string;
  role: 'trading' | 'funding' | 'cold';
  solLamports: number;
  solBalance: number;
  tokens: TokenBalance[];
  totalTokenAccounts: number;
}

interface WalletConfig {
  tradingAddress: string | null;
  fundingAddress: string | null;
  coldAddress: string | null;
  tradingKeyConfigured: boolean;
  fundingKeyConfigured: boolean;
}

interface Props {
  prices: Record<string, { price: number; change24h: number }>;
  refreshKey?: number;
  strategies?: StrategySlot[];
}

const SOL_MINT = 'So11111111111111111111111111111111111111112';

function CopyAddr({ address, label }: { address: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <button className="wallet-addr-copy-btn" onClick={handleCopy} title={`Click to copy: ${address}`}>
      <span className="wallet-addr-text">{label ?? address}</span>
      <span className="wallet-addr-copy-icon">{copied ? '✓' : '⎘'}</span>
    </button>
  );
}

export default function WalletPanel({ prices, refreshKey, strategies = [] }: Props) {
  const [config, setConfig] = useState<WalletConfig | null>(null);
  const [wallets, setWallets] = useState<WalletBalance[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [transferAmount, setTransferAmount] = useState('');
  const [transferDir, setTransferDir] = useState<'fund-to-trade' | 'trade-to-fund' | 'trade-to-cold'>('fund-to-trade');
  // Devnet external send state
  const [sendDest, setSendDest] = useState('');
  const [sendAmount, setSendAmount] = useState('');
  const [sendFrom, setSendFrom] = useState<'trading' | 'funding'>('trading');
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState('');
  // Scheduled send state
  const [schedDest, setSchedDest] = useState('');
  const [schedAmount, setSchedAmount] = useState('');
  const [schedFrom, setSchedFrom] = useState<'trading' | 'funding'>('trading');
  const [schedTime, setSchedTime] = useState('');
  const [scheduled, setScheduled] = useState<Array<{ id: string; dest: string; amount: string; from: string; time: string; status: 'pending' | 'sent' | 'failed' }>>([]);

  const fetchWallets = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/wallet/balances');
      const data = await res.json();
      if (data.error) {
        setError(data.error);
        return;
      }
      setConfig(data.config ?? null);
      setWallets(Array.isArray(data.wallets) ? data.wallets : []);
    } catch {
      setError('Failed to fetch wallet data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchWallets();
    const iv = setInterval(fetchWallets, 30_000);
    return () => clearInterval(iv);
  }, [fetchWallets, refreshKey]);

  const solPrice = prices[SOL_MINT]?.price ?? 0;

  // ── External SOL send (devnet/mainnet — relies on server wallet config) ──
  const handleExternalSend = async () => {
    const amt = parseFloat(sendAmount);
    if (!amt || amt <= 0 || !sendDest || sendDest.length < 32) return;
    setSending(true);
    setSendResult('');
    setError('');
    try {
      const res = await fetch('/api/wallet/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: sendFrom, destination: sendDest, amountSol: amt }),
      });
      const data = await res.json();
      if (data.error) {
        setError(data.error);
      } else {
        setSendResult(`Sent ${amt} SOL → tx: ${(data.signature ?? 'pending').slice(0, 16)}...`);
        setSendAmount('');
        setSendDest('');
        fetchWallets();
      }
    } catch {
      setError('Send failed — network error');
    } finally {
      setSending(false);
    }
  };

  // ── Scheduled send: queue a SOL transfer for a future time ──
  const handleScheduleSend = () => {
    const amt = parseFloat(schedAmount);
    if (!amt || amt <= 0 || !schedDest || schedDest.length < 32 || !schedTime) return;
    const id = `sched-${Date.now()}`;
    setScheduled((prev) => [...prev, {
      id, dest: schedDest, amount: schedAmount, from: schedFrom, time: schedTime, status: 'pending',
    }]);
    setSchedDest('');
    setSchedAmount('');
    setSchedTime('');
  };

  // Timer: check if any scheduled sends are due
  useEffect(() => {
    if (scheduled.filter((s) => s.status === 'pending').length === 0) return;
    const iv = setInterval(async () => {
      const now = Date.now();
      for (const sched of scheduled) {
        if (sched.status !== 'pending') continue;
        const targetTime = new Date(sched.time).getTime();
        if (isNaN(targetTime) || now < targetTime) continue;
        // Fire the send
        setScheduled((prev) => prev.map((s) => s.id === sched.id ? { ...s, status: 'sent' as const } : s));
        try {
          const res = await fetch('/api/wallet/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: sched.from, destination: sched.dest, amountSol: parseFloat(sched.amount) }),
          });
          const data = await res.json();
          if (data.error) {
            setScheduled((prev) => prev.map((s) => s.id === sched.id ? { ...s, status: 'failed' as const } : s));
          }
          fetchWallets();
        } catch {
          setScheduled((prev) => prev.map((s) => s.id === sched.id ? { ...s, status: 'failed' as const } : s));
        }
      }
    }, 5_000);
    return () => clearInterval(iv);
  }, [scheduled, fetchWallets]);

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
    setTransferring(true);
    setError('');
    try {
      const body = transferDir === 'fund-to-trade'
        ? { from: 'funding', destination: 'trading', amountSol: amt }
        : transferDir === 'trade-to-fund'
        ? { from: 'trading', destination: 'funding', amountSol: amt }
        : { from: 'trading', destination: 'cold', amountSol: amt };

      const res = await fetch('/api/wallet/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (data.error) {
        setError(data.error);
      } else {
        setTransferAmount('');
        fetchWallets();
      }
    } catch {
      setError('Transfer failed');
    } finally {
      setTransferring(false);
    }
  };

  const fmtUsd = (v: number) => {
    if (v <= 0) return '$0.00';
    if (v < 0.01) return `$${v.toFixed(6)}`;
    return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const shortAddr = (addr: string) =>
    addr.length > 12 ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : addr;

  // Find which strategies are locked to the trading wallet
  const tradingStrategies = strategies.filter((s) => s.armed && s.token_mint);
  const tradingAddr = config?.tradingAddress ?? tradingWallet?.address ?? '';

  // ── Not configured state (show only if config confirms no keys) ──
  if (!loading && config && !config.tradingKeyConfigured && !config.fundingKeyConfigured && !error) {
    return (
      <div className="wallet-panel">
        <div className="wallet-setup-notice">
          <div className="wallet-setup-title">Wallet Setup Required</div>
          <div className="wallet-setup-steps">
            <div className="wallet-setup-step">
              <span className="wallet-step-num">1</span>
              <span>Add <code>TRADING_WALLET_PRIVATE_KEY</code> to <code>.env.local</code></span>
            </div>
            <div className="wallet-setup-step">
              <span className="wallet-step-num">2</span>
              <span>Add <code>FUNDING_WALLET_PRIVATE_KEY</code> for deposit control</span>
            </div>
            <div className="wallet-setup-step">
              <span className="wallet-step-num">3</span>
              <span>Restart the dev server</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="wallet-panel">
      {/* ── Portfolio Bar ── */}
      <div className="wallet-portfolio-bar">
        <div className="wallet-portfolio-label">Total Portfolio</div>
        <div className="wallet-portfolio-value">{fmtUsd(totalPortfolio)}</div>
        <button
          className="wallet-refresh-btn"
          onClick={fetchWallets}
          disabled={loading}
          title="Refresh balances"
        >
          {loading ? '...' : '↻'}
        </button>
      </div>

      {error && <div className="wallet-error">{error}</div>}

      {/* ── Two-Column Layout: Funding | Trading ── */}
      <div className="wallet-dual-layout">
        {/* ── FUNDING WALLET ── */}
        <div className="wallet-section wallet-section-funding">
          <div className="wallet-section-header">
            <span className="wallet-role-badge wallet-badge-funding">FUNDING</span>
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
                <CopyAddr address={fundingWallet.address} label={shortAddr(fundingWallet.address)} />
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
                <span className={`wallet-status-dot ${config?.fundingKeyConfigured ? 'dot-green' : 'dot-yellow'}`} />
                <span className="wallet-status-text">
                  {config?.fundingKeyConfigured ? 'Key loaded — can transfer' : 'Watch-only'}
                </span>
              </div>
            </>
          ) : config?.fundingAddress ? (
            <div className="wallet-balance-block">
              <div className="wallet-balance-sol">0.0000 SOL</div>
              <div className="wallet-balance-usd">$0.00</div>
              <div className="wallet-addr-row">
                <span className="wallet-addr-label">Address</span>
                <CopyAddr address={config.fundingAddress} label={shortAddr(config.fundingAddress)} />
              </div>
              <div className="wallet-status-row">
                <span className={`wallet-status-dot ${config.fundingKeyConfigured ? 'dot-green' : 'dot-yellow'}`} />
                <span className="wallet-status-text">
                  {config.fundingKeyConfigured ? 'Key loaded — can transfer' : 'Watch-only'}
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
                <CopyAddr address={tradingWallet.address} label={shortAddr(tradingWallet.address)} />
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
                <span className={`wallet-status-dot ${config?.tradingKeyConfigured ? 'dot-green' : 'dot-red'}`} />
                <span className="wallet-status-text">
                  {config?.tradingKeyConfigured ? 'Key loaded — trades active' : 'Not configured'}
                </span>
              </div>
            </>
          ) : config?.tradingAddress ? (
            <div className="wallet-balance-block">
              <div className="wallet-balance-sol">0.0000 SOL</div>
              <div className="wallet-balance-usd">$0.00</div>
              <div className="wallet-addr-row">
                <span className="wallet-addr-label">Address</span>
                <CopyAddr address={config.tradingAddress} label={shortAddr(config.tradingAddress)} />
              </div>
              <div className="wallet-status-row">
                <span className={`wallet-status-dot ${config.tradingKeyConfigured ? 'dot-green' : 'dot-red'}`} />
                <span className="wallet-status-text">
                  {config.tradingKeyConfigured ? 'Key loaded — trades active' : 'Not configured'}
                </span>
              </div>
            </div>
          ) : (
            <div className="wallet-empty-state">Not configured</div>
          )}
        </div>
      </div>

      {/* ── Transfer Controls ── */}
      {(config?.tradingKeyConfigured || config?.fundingKeyConfigured) && (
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
            </select>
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
        </div>
      )}

      {/* ── Cold Wallet (if configured) ── */}
      {coldWallet && (
        <div className="wallet-cold-row">
          <span className="wallet-role-badge wallet-badge-cold">TREASURY</span>
          <span className="wallet-cold-balance">{coldWallet.solBalance.toFixed(4)} SOL</span>
          <span className="wallet-cold-usd">{fmtUsd(coldWallet.solBalance * solPrice)}</span>
          <CopyAddr address={coldWallet.address} label={shortAddr(coldWallet.address)} />
        </div>
      )}

      {/* ── Send to External Address ── */}
      {(config?.tradingKeyConfigured || config?.fundingKeyConfigured) && (
        <div className="wallet-transfer-section">
          <div className="wallet-transfer-title">Send SOL to Address</div>
          <div className="wallet-transfer-row wallet-transfer-row-wrap">
            <select className="wallet-transfer-dest wallet-send-from-select" value={sendFrom}
              onChange={(e) => setSendFrom(e.target.value as 'trading' | 'funding')}
              title="Send from which wallet">
              {config?.tradingKeyConfigured && <option value="trading">Trading</option>}
              {config?.fundingKeyConfigured && <option value="funding">Funding</option>}
            </select>
            <input className="wallet-transfer-amount wallet-send-dest-input" type="text" placeholder="Destination address"
              value={sendDest} onChange={(e) => setSendDest(e.target.value)} />
            <input className="wallet-transfer-amount wallet-send-sol-input" type="number" step="0.001" min="0"
              placeholder="SOL" value={sendAmount} onChange={(e) => setSendAmount(e.target.value)} />
            <button className="wallet-transfer-btn" onClick={handleExternalSend}
              disabled={sending || !sendAmount || parseFloat(sendAmount) <= 0 || !sendDest || sendDest.length < 32}>
              {sending ? '...' : 'Send'}
            </button>
          </div>
          {sendResult && <div className="wallet-send-result">{sendResult}</div>}
        </div>
      )}

      {/* ── Scheduled Sends ── */}
      {(config?.tradingKeyConfigured || config?.fundingKeyConfigured) && (
        <div className="wallet-transfer-section">
          <div className="wallet-transfer-title">Schedule Send</div>
          <div className="wallet-transfer-row wallet-transfer-row-wrap">
            <select className="wallet-transfer-dest wallet-send-from-select" value={schedFrom}
              onChange={(e) => setSchedFrom(e.target.value as 'trading' | 'funding')}
              title="Send from which wallet">
              {config?.tradingKeyConfigured && <option value="trading">Trading</option>}
              {config?.fundingKeyConfigured && <option value="funding">Funding</option>}
            </select>
            <input className="wallet-transfer-amount wallet-send-dest-input" type="text" placeholder="Destination address"
              value={schedDest} onChange={(e) => setSchedDest(e.target.value)} />
            <input className="wallet-transfer-amount wallet-send-sol-input" type="number" step="0.001" min="0"
              placeholder="SOL" value={schedAmount} onChange={(e) => setSchedAmount(e.target.value)} />
            <input className="wallet-transfer-amount wallet-sched-time-input" type="datetime-local"
              value={schedTime} onChange={(e) => setSchedTime(e.target.value)}
              title="When to send" />
            <button className="wallet-transfer-btn" onClick={handleScheduleSend}
              disabled={!schedAmount || parseFloat(schedAmount) <= 0 || !schedDest || schedDest.length < 32 || !schedTime}>
              Schedule
            </button>
          </div>
          {scheduled.length > 0 && (
            <div className="wallet-scheduled-list">
              {scheduled.map((s) => (
                <div className={`wallet-scheduled-row status-${s.status}`} key={s.id}>
                  <span className="wallet-scheduled-time">{new Date(s.time).toLocaleString()}</span>
                  <span className="wallet-scheduled-amount">{s.amount} SOL</span>
                  <span className="wallet-scheduled-dest">{s.dest.slice(0, 8)}...{s.dest.slice(-4)}</span>
                  <span className={`wallet-scheduled-status ${s.status}`}>{s.status}</span>
                  {s.status === 'pending' && (
                    <button className="wallet-scheduled-cancel"
                      onClick={() => setScheduled((prev) => prev.filter((x) => x.id !== s.id))}
                      title="Cancel scheduled send">✕</button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
