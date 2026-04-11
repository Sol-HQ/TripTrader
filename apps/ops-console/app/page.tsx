'use client';

import { useEffect, useState, useCallback } from 'react';
import SettingsPanel, { type SettingsData } from '@/components/SettingsPanel';
import AutopilotPanel from '@/components/AutopilotPanel';
import EventLog, { type LogEntry } from '@/components/EventLog';
import EmbedChart, { type ChartProvider } from '@/components/EmbedChart';
import { supabase } from '@/lib/supabase';
import { KNOWN_TOKENS, findToken, shortMint, type TokenInfo } from '@/lib/tokens';

/* ─── Types ──────────────────────────────────────── */

interface WatchlistItem {
  token_mint: string;
  symbol: string;
  token_tier: string;
  auto_trade_allowed: boolean;
}

interface Rule {
  id: string;
  token_mint: string;
  mode: string;
  trigger_type: string;
  threshold: string;
  cooldown_ms: number;
  enabled: boolean;
}

const TIMEFRAMES = ['1m', '5m', '15m', '1H', '4H', '1D'] as const;
type Timeframe = typeof TIMEFRAMES[number];

const CHART_PROVIDERS: { key: ChartProvider; label: string }[] = [
  { key: 'dexscreener', label: 'DexScrn' },
  { key: 'geckoterminal', label: 'Gecko' },
];

/* ─── Main Page ──────────────────────────────────── */

export default function TerminalPage() {
  // State
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [activeMint, setActiveMint] = useState<string>(KNOWN_TOKENS[0].mint);
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);

  // Chart provider
  const [chartProvider, setChartProvider] = useState<ChartProvider>('dexscreener');

  // Sidebar tabs
  const [sidebarTab, setSidebarTab] = useState<'info' | 'tokens' | 'trade'>('info');
  // Bottom tabs
  const [bottomTab, setBottomTab] = useState<'settings' | 'autopilot' | 'logs'>('autopilot');

  // Per-token price tracking from Jupiter SSE (separate from chart iframe)
  const [prices, setPrices] = useState<Record<string, { price: number; change24h: number }>>({});
  const [isLive, setIsLive] = useState(false);

  // Clipboard copy feedback
  const [copied, setCopied] = useState(false);

  const addLog = useCallback((source: string, msg: string) => {
    const time = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setLogs((prev) => [...prev.slice(-200), { time, source, msg }]);
  }, []);

  /* ─── Derived from unified token registry ──────── */

  const activeToken: TokenInfo = findToken(activeMint) ?? KNOWN_TOKENS[0];
  const activePrice = prices[activeMint]?.price ?? 0;
  const activeChange = prices[activeMint]?.change24h ?? 0;
  const activeTier = watchlist.find((w) => w.token_mint === activeMint)?.token_tier ?? '—';

  /* ─── Switch active token ──────────────────────── */

  const switchToken = useCallback((mint: string) => {
    setActiveMint(mint);
    addLog('system', `Switched to ${findToken(mint)?.symbol ?? mint}`);
  }, [addLog]);

  /* ─── Load initial data ────────────────────────── */

  useEffect(() => {
    (async () => {
      addLog('system', 'Loading watchlist...');
      const wlRes = await fetch('/api/watchlist');
      const wl: WatchlistItem[] = await wlRes.json();
      setWatchlist(wl);
      addLog('system', `Loaded ${wl.length} token(s): ${wl.map((w) => w.symbol).join(', ')}`);

      addLog('system', `Active token: ${KNOWN_TOKENS[0].symbol}`);

      addLog('system', 'Loading settings...');
      const sRes = await fetch('/api/settings');
      const sData = await sRes.json();
      setSettings(sData);
      addLog('system', 'Settings loaded');

      addLog('system', 'Loading rules...');
      const rRes = await fetch('/api/rules');
      const rData: Rule[] = await rRes.json();
      setRules(rData);
      addLog('system', `Loaded ${rData.length} active rule(s)`);
    })();
  }, [addLog]);

  /* ─── SSE live price stream from Jupiter ──────── */

  useEffect(() => {
    if (!activeMint) return;
    setIsLive(false);

    const es = new EventSource(`/api/chart/stream?mint=${encodeURIComponent(activeMint)}`);

    es.onmessage = (ev) => {
      try {
        const tick = JSON.parse(ev.data) as { price: number; change24h: number | null; ts: number };
        setIsLive(true);
        setPrices((prev) => ({
          ...prev,
          [activeMint]: {
            price: tick.price,
            change24h: tick.change24h ?? prev[activeMint]?.change24h ?? 0,
          },
        }));
      } catch { /* malformed event, skip */ }
    };

    es.onerror = () => {
      setIsLive(false);
    };

    addLog('stream', `Jupiter price stream → ${activeToken.symbol}`);

    return () => {
      es.close();
      setIsLive(false);
    };
  }, [activeMint, addLog, activeToken.symbol]);

  /* ─── Realtime subscription for incidents/alerts ──── */

  useEffect(() => {
    const channel = supabase
      .channel('incidents-live')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'incident_log' },
        (payload) => {
          const row = payload.new as { severity: string; title: string };
          addLog('alert', `[${row.severity}] ${row.title}`);
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [addLog]);

  /* ─── Settings save handler ────────────────────── */

  const handleSettingSave = useCallback(async (key: string, value: unknown) => {
    await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, value }),
    });
    addLog('system', `Setting updated: ${key}`);
  }, [addLog]);

  /* ─── Copy mint address ────────────────────────── */

  const copyMint = useCallback(() => {
    navigator.clipboard.writeText(activeMint).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }, [activeMint]);

  /* ─── Format price for display ─────────────────── */

  const fmtPrice = (price: number) => {
    if (price <= 0) return '—';
    if (price < 0.01) return price.toFixed(8);
    if (price < 1) return price.toFixed(6);
    if (price < 100) return price.toFixed(4);
    return price.toFixed(2);
  };

  /* ─── Render ───────────────────────────────────── */

  return (
    <div className="terminal-root">
      {/* ── Header ──────────────────────────────── */}
      <header className="terminal-header">
        <div className="header-brand">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 2L2 7l10 5 10-5-10-5z" />
            <path d="M2 17l10 5 10-5" />
            <path d="M2 12l10 5 10-5" />
          </svg>
          TripTrader
        </div>

        {/* ── Token Selector: pill buttons for each known token ── */}
        <div className="header-token-selector">
          {KNOWN_TOKENS.map((t) => (
            <button
              key={t.mint}
              className={`token-pill ${activeMint === t.mint ? 'active' : ''}`}
              onClick={() => switchToken(t.mint)}
              title={`${t.name} (${t.mint})`}
            >
              {t.symbol}
            </button>
          ))}
        </div>

        {/* ── Active token price block ── */}
        <div className="header-token">
          <span className="header-token-symbol">{activeToken.symbol}</span>
          <span className="header-token-name">{activeToken.name}</span>
          <span className="header-token-price">${fmtPrice(activePrice)}</span>
          {activeChange !== 0 && (
            <span className={`header-token-change ${activeChange >= 0 ? 'positive' : 'negative'}`}>
              {activeChange >= 0 ? '+' : ''}{activeChange.toFixed(2)}%
            </span>
          )}
        </div>

        <div className="header-status">
          {isLive && (
            <span className="status-label live-indicator">
              <span className="status-dot live-pulse" /> LIVE
            </span>
          )}
          <span className="status-label">
            <span className="status-dot green" /> Bot
          </span>
          <span className="status-label">
            <span className={`status-dot ${settings?.execution_mode === 'auto' ? 'green' : settings?.execution_mode === 'alert' ? 'yellow' : 'red'}`} />
            {settings?.execution_mode === 'auto' ? (settings?.dry_run ? 'Dry Run' : 'LIVE') : settings?.execution_mode ?? 'observe'}
          </span>
        </div>
      </header>

      {/* ── Chart Area ──────────────────────────── */}
      <div className="terminal-chart">
        <div className="tf-bar">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              className={`tf-btn ${timeframe === tf ? 'active' : ''}`}
              onClick={() => setTimeframe(tf)}
            >
              {tf}
            </button>
          ))}
          <div className="tf-separator" />
          {CHART_PROVIDERS.map((p) => (
            <button
              key={p.key}
              className={`tf-btn provider-btn ${chartProvider === p.key ? 'active' : ''}`}
              onClick={() => setChartProvider(p.key)}
              title={`Switch chart to ${p.label}`}
            >
              {p.label}
            </button>
          ))}
          <div className="tf-separator" />
          <span className="tf-token-label">{activeToken.symbol} / USD</span>
        </div>
        <div className="chart-wrapper">
          <EmbedChart mint={activeMint} timeframe={timeframe} provider={chartProvider} />
        </div>
      </div>

      {/* ── Sidebar ─────────────────────────────── */}
      <div className="terminal-sidebar">
        <div className="sidebar-tabs">
          <button className={`sidebar-tab ${sidebarTab === 'info' ? 'active' : ''}`} onClick={() => setSidebarTab('info')}>Info</button>
          <button className={`sidebar-tab ${sidebarTab === 'tokens' ? 'active' : ''}`} onClick={() => setSidebarTab('tokens')}>Tokens</button>
          <button className={`sidebar-tab ${sidebarTab === 'trade' ? 'active' : ''}`} onClick={() => setSidebarTab('trade')}>Trade</button>
        </div>

        <div className="sidebar-content">
          {/* ── Info Tab ── */}
          {sidebarTab === 'info' && (
            <>
              <div className="info-identity">
                <div className="info-identity-symbol">{activeToken.symbol}</div>
                <div className="info-identity-name">{activeToken.name}</div>
                <button className="info-mint-btn" onClick={copyMint} title="Copy mint address">
                  {copied ? 'Copied!' : shortMint(activeMint)}
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="9" y="9" width="13" height="13" rx="2" />
                    <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                  </svg>
                </button>
              </div>

              <div className="token-info-grid">
                <div className="info-cell">
                  <div className="info-label">Price</div>
                  <div className="info-value">${fmtPrice(activePrice)}</div>
                </div>
                <div className="info-cell">
                  <div className="info-label">24h Change</div>
                  <div className={`info-value ${activeChange >= 0 ? 'green' : 'red'}`}>
                    {activeChange >= 0 ? '+' : ''}{activeChange.toFixed(2)}%
                  </div>
                </div>
                <div className="info-cell">
                  <div className="info-label">Tier</div>
                  <div className="info-value"><span className={`watchlist-tier ${activeTier}`}>{activeTier}</span></div>
                </div>
                <div className="info-cell">
                  <div className="info-label">Mode</div>
                  <div className="info-value"><span className={`badge ${settings?.execution_mode ?? 'observe'}`}>{settings?.execution_mode ?? 'observe'}</span></div>
                </div>
              </div>

              <div className="info-sources">
                <div className="info-source-row">
                  <span className="info-source-label">Price Source</span>
                  <span className="info-source-value">Jupiter Price API</span>
                </div>
                <div className="info-source-row">
                  <span className="info-source-label">Chart</span>
                  <span className="info-source-value">{chartProvider === 'dexscreener' ? 'DexScreener' : 'GeckoTerminal'}</span>
                </div>
                <div className="info-source-row">
                  <span className="info-source-label">Execution</span>
                  <span className="info-source-value">Jupiter Swap API</span>
                </div>
                <div className="info-source-row">
                  <span className="info-source-label">Decimals</span>
                  <span className="info-source-value">{activeToken.decimals}</span>
                </div>
              </div>
            </>
          )}

          {/* ── Tokens Tab ── */}
          {sidebarTab === 'tokens' && (
            <div>
              <div className="tokens-section-title">Known Tokens</div>
              {KNOWN_TOKENS.map((t) => {
                const wlEntry = watchlist.find((w) => w.token_mint === t.mint);
                const tier = wlEntry?.token_tier ?? '—';
                const tokenPrice = prices[t.mint]?.price ?? 0;
                const tokenChange = prices[t.mint]?.change24h ?? 0;
                const isActive = t.mint === activeMint;

                return (
                  <div
                    key={t.mint}
                    className={`token-list-item ${isActive ? 'active' : ''}`}
                    onClick={() => switchToken(t.mint)}
                  >
                    <div className="token-list-left">
                      <span className="token-list-symbol">{t.symbol}</span>
                      <span className="token-list-name">{t.name}</span>
                    </div>
                    <div className="token-list-right">
                      <span className="token-list-price">
                        {tokenPrice > 0 ? `$${fmtPrice(tokenPrice)}` : '—'}
                      </span>
                      {tokenChange !== 0 && (
                        <span className={`token-list-change ${tokenChange >= 0 ? 'positive' : 'negative'}`}>
                          {tokenChange >= 0 ? '+' : ''}{tokenChange.toFixed(2)}%
                        </span>
                      )}
                      <span className={`watchlist-tier ${tier}`}>{tier}</span>
                    </div>
                  </div>
                );
              })}

              {watchlist
                .filter((w) => !KNOWN_TOKENS.some((t) => t.mint === w.token_mint))
                .map((w) => (
                  <div
                    key={w.token_mint}
                    className={`token-list-item ${w.token_mint === activeMint ? 'active' : ''}`}
                    onClick={() => switchToken(w.token_mint)}
                  >
                    <div className="token-list-left">
                      <span className="token-list-symbol">{w.symbol}</span>
                      <span className="token-list-name">{shortMint(w.token_mint)}</span>
                    </div>
                    <div className="token-list-right">
                      <span className={`watchlist-tier ${w.token_tier}`}>{w.token_tier}</span>
                    </div>
                  </div>
                ))}

              {KNOWN_TOKENS.length === 0 && watchlist.length === 0 && (
                <div className="empty-state">No tokens configured</div>
              )}
            </div>
          )}

          {/* ── Trade Tab ── */}
          {sidebarTab === 'trade' && (
            <OrderPanel
              dryRun={settings?.dry_run ?? true}
              maxSize={settings?.max_trade_size_sol ?? 0.1}
              slippage={settings?.slippage_bps ?? 50}
              symbol={activeToken.symbol}
              price={activePrice}
              fmtPrice={fmtPrice}
            />
          )}
        </div>
      </div>

      {/* ── Bottom Panel ────────────────────────── */}
      <div className="terminal-bottom">
        <div className="bottom-tabs">
          <button className={`bottom-tab ${bottomTab === 'autopilot' ? 'active' : ''}`} onClick={() => setBottomTab('autopilot')}>
            Agent Autopilot
          </button>
          <button className={`bottom-tab ${bottomTab === 'settings' ? 'active' : ''}`} onClick={() => setBottomTab('settings')}>
            Bot Settings
          </button>
          <button className={`bottom-tab ${bottomTab === 'logs' ? 'active' : ''}`} onClick={() => setBottomTab('logs')}>
            Event Log ({logs.length})
          </button>
        </div>
        <div className="bottom-content">
          {bottomTab === 'autopilot' && (
            <AutopilotPanel
              executionMode={settings?.execution_mode ?? 'observe'}
              dryRun={settings?.dry_run ?? true}
              rules={rules}
              onModeChange={(mode) => {
                setSettings((s) => s ? { ...s, execution_mode: mode } : s);
                handleSettingSave('execution_mode', mode);
              }}
              onDryRunToggle={() => {
                const next = !(settings?.dry_run ?? true);
                setSettings((s) => s ? { ...s, dry_run: next } : s);
                handleSettingSave('dry_run', next);
              }}
            />
          )}
          {bottomTab === 'settings' && settings && (
            <SettingsPanel settings={settings} onSave={handleSettingSave} />
          )}
          {bottomTab === 'logs' && (
            <EventLog logs={logs} />
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Order Panel (inline) ───────────────────────── */

function OrderPanel({ dryRun, maxSize, slippage, symbol, price, fmtPrice }: {
  dryRun: boolean;
  maxSize: number;
  slippage: number;
  symbol: string;
  price: number;
  fmtPrice: (p: number) => string;
}) {
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');

  const estimatedValue = Number(amount) * price;

  return (
    <div className="order-panel">
      <div className="order-token-header">
        <span className="order-token-symbol">{symbol}</span>
        <span className="order-token-price">${fmtPrice(price)}</span>
      </div>

      <div className="order-side-toggle">
        <button className={`order-side-btn buy ${side === 'buy' ? 'active' : ''}`} onClick={() => setSide('buy')}>Buy</button>
        <button className={`order-side-btn sell ${side === 'sell' ? 'active' : ''}`} onClick={() => setSide('sell')}>Sell</button>
      </div>

      <div className="order-input-group">
        <span className="order-input-label">Amount (SOL)</span>
        <input
          className="order-input"
          type="number"
          min={0}
          max={maxSize}
          step={0.01}
          placeholder={`Max: ${maxSize}`}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>

      {Number(amount) > 0 && price > 0 && (
        <div className="order-estimate">
          ≈ ${fmtPrice(estimatedValue)} USD
        </div>
      )}

      <div className="order-input-group">
        <span className="order-input-label">Slippage</span>
        <input
          className="order-input"
          type="text"
          title="Slippage tolerance"
          value={`${slippage} bps (${(slippage / 100).toFixed(1)}%)`}
          disabled
        />
      </div>

      {dryRun && (
        <div className="order-dry-run-notice">
          Dry Run mode — no real trades will execute
        </div>
      )}

      <button
        className={`order-submit ${side}`}
        disabled={!amount || Number(amount) <= 0}
      >
        {dryRun ? `Simulate ${side.toUpperCase()}` : side.toUpperCase()} {symbol}
      </button>
    </div>
  );
}
