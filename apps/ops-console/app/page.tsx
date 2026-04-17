'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import SettingsPanel, { type SettingsData } from '@/components/SettingsPanel';
import AutopilotPanel, { type BotLogEntry, type StrategySlot } from '@/components/AutopilotPanel';
import PositionsPanel, { type Position } from '@/components/PositionsPanel';
import EventLog, { type LogEntry } from '@/components/EventLog';
import EmbedChart, { type ChartProvider } from '@/components/EmbedChart';
import WalletPanel from '@/components/WalletPanel';
import RuleBuilder from '@/components/RuleBuilder';
import ToastContainer from '@/components/ToastContainer';
import UserAlertsPanel, { type UserAlert } from '@/components/UserAlertsPanel';
import JupiterTerminal from '@/components/JupiterTerminal';
import AgentChat from '@/components/AgentChat';
import { authHeaders } from '@/lib/auth-headers';
import { useWallet } from '@solana/wallet-adapter-react';
import { requestNotificationPermission, showToast } from '@/lib/toast';
import { evaluateRules, evaluateLadder, evaluateStrategyRules, type EvalRule, type RuleFilledResult } from '@/lib/ruleEvaluator';
import { supabase } from '@/lib/supabase';
import { KNOWN_TOKENS, findToken, shortMint, type TokenInfo } from '@/lib/tokens';
import type { Rule, WalletBalance, WalletConfig, WalletDiagnostics } from '@/types/trading';

/* ─── Types ──────────────────────────────────────── */

interface WatchlistItem {
  token_mint: string;
  symbol: string;
  token_tier: string;
  auto_trade_allowed: boolean;
}

const TIMEFRAMES = ['1m', '5m', '15m', '1H', '4H', '1D'] as const;
type Timeframe = typeof TIMEFRAMES[number];

const CHART_PROVIDERS: { key: ChartProvider; label: string }[] = [
  { key: 'birdeye', label: 'Birdeye' },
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
  const [positions, setPositions] = useState<Position[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [userAlerts, setUserAlerts] = useState<UserAlert[]>([]);
  const [botLogs, setBotLogs] = useState<BotLogEntry[]>([]);

  // Solana wallet adapter (for browser wallet sync with Jupiter)
  const browserWallet = useWallet();

  // Chart provider
  const [chartProvider, setChartProvider] = useState<ChartProvider>('birdeye');

  // Sidebar tabs
  const [sidebarTab, setSidebarTab] = useState<'info' | 'tokens' | 'trade'>('info');
  // Bottom tabs
  const [bottomTab, setBottomTab] = useState<'autopilot' | 'userpilot' | 'rules' | 'wallet' | 'positions' | 'settings' | 'logs' | 'agent'>('rules');

  // Per-token price tracking from Jupiter SSE (separate from chart iframe)
  const [prices, setPrices] = useState<Record<string, { price: number; change24h: number }>>({});
  const [isLive, setIsLive] = useState(false);

  // Clipboard copy feedback
  const [copied, setCopied] = useState(false);

  // Wallet refresh counter — incremented after trades/transfers to trigger WalletPanel refetch
  const [walletRefreshKey, setWalletRefreshKey] = useState(0);

  // Previous price for rule evaluation
  const prevPriceRef = useRef<number>(0);
  // Running min/max between ticks — catches wicks that cross thresholds between poll intervals
  const tickLowRef = useRef<number>(Infinity);
  const tickHighRef = useRef<number>(-Infinity);

  // Strategies from AutopilotPanel (lifted for WalletPanel cross-reference)
  const [liftedStrategies, setLiftedStrategies] = useState<StrategySlot[]>([]);

  // Active wallet for manual trades (trading / funding / browser / null = disconnected)
  const [activeWalletType, setActiveWalletType] = useState<'trading' | 'funding' | 'browser' | null>('trading');

  // Header wallet balances (SOL) + recent blockhash — fetched periodically
  interface HeaderWalletInfo {
    tradingSol: number;
    fundingSol: number;
    coldSol: number;
    recentBlockhash: string | null;
  }
  const [headerWallet, setHeaderWallet] = useState<HeaderWalletInfo>({
    tradingSol: 0, fundingSol: 0, coldSol: 0, recentBlockhash: null,
  });

  // Full wallet snapshot (single source of truth, shared with WalletPanel)
  interface WalletSnapshot {
    wallets: WalletBalance[];
    config: WalletConfig | null;
    diagnostics: WalletDiagnostics | null;
    balanceError: string | null;
    loading: boolean;
    lastFetch: number;
  }
  const [walletSnapshot, setWalletSnapshot] = useState<WalletSnapshot>({
    wallets: [], config: null, diagnostics: null, balanceError: null,
    loading: true, lastFetch: 0,
  });

  // Network mode — toggleable (persisted in localStorage, env var is default)
  const [networkMode, setNetworkMode] = useState<'devnet' | 'mainnet'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('kt-network-mode');
      if (saved === 'mainnet' || saved === 'devnet') return saved;
    }
    return (process.env.NEXT_PUBLIC_NETWORK_MODE === 'mainnet' ? 'mainnet' : 'devnet');
  });
  const [networkGuardMsg, setNetworkGuardMsg] = useState<string | null>(null);
  const toggleNetwork = useCallback(() => {
    // Block network toggle if any strategy is armed — prevents killing live trades
    const armedStrategies = liftedStrategies.filter((s) => s.armed && s.enabled);
    if (armedStrategies.length > 0) {
      setNetworkGuardMsg(`Cannot switch networks — ${armedStrategies.length} strategy(s) armed. Disarm all strategies first.`);
      return;
    }
    setNetworkGuardMsg(null);
    setNetworkMode((prev) => {
      const next = prev === 'devnet' ? 'mainnet' : 'devnet';
      localStorage.setItem('kt-network-mode', next);
      // Notify WalletProviderWrapper (same-tab; storage event only fires cross-tab)
      window.dispatchEvent(new Event('kt-network-change'));
      return next;
    });
  }, [liftedStrategies]);

  // Auto-clear network guard message
  useEffect(() => {
    if (!networkGuardMsg) return;
    const t = setTimeout(() => setNetworkGuardMsg(null), 4000);
    return () => clearTimeout(t);
  }, [networkGuardMsg]);

  // Resizable bottom panel — smooth, throttled, iframe-safe, touch-enabled
  const [bottomHeight, setBottomHeight] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('kt-bottom-height');
      return saved ? Math.max(180, Math.min(window.innerHeight - 200, parseInt(saved, 10))) : 320;
    }
    return 320;
  });
  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef({ active: false, startY: 0, startH: 320 });
  const rafRef = useRef<number>(0);
  const bottomHeightRef = useRef(bottomHeight);
  bottomHeightRef.current = bottomHeight;

  useEffect(() => {
    const calcNext = (clientY: number) => {
      const delta = dragStateRef.current.startY - clientY;
      return Math.max(180, Math.min(window.innerHeight - 200, dragStateRef.current.startH + delta));
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragStateRef.current.active) return;
      e.preventDefault();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        setBottomHeight(calcNext(e.clientY));
      });
    };
    const handleTouchMove = (e: TouchEvent) => {
      if (!dragStateRef.current.active) return;
      e.preventDefault();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        setBottomHeight(calcNext(e.touches[0].clientY));
      });
    };
    const endDrag = () => {
      if (!dragStateRef.current.active) return;
      dragStateRef.current.active = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      setIsDragging(false);
      document.body.style.cursor = '';
      document.body.classList.remove('is-resizing');
      localStorage.setItem('kt-bottom-height', String(Math.round(bottomHeightRef.current)));
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', endDrag);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', endDrag);
    window.addEventListener('touchcancel', endDrag);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', endDrag);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', endDrag);
      window.removeEventListener('touchcancel', endDrag);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleResizeStart = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    setIsDragging(true);
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    dragStateRef.current = { active: true, startY: clientY, startH: bottomHeightRef.current };
    document.body.style.cursor = 'row-resize';
    document.body.classList.add('is-resizing');
  }, []);

  // Refs for rules/settings so the SSE callback always reads the latest values
  // without restarting the EventSource connection
  const rulesRef = useRef<Rule[]>(rules);
  rulesRef.current = rules;
  const settingsRef = useRef<SettingsData | null>(settings);
  settingsRef.current = settings;
  const networkModeRef = useRef(networkMode);
  networkModeRef.current = networkMode;
  const strategiesRef = useRef<StrategySlot[]>(liftedStrategies);
  strategiesRef.current = liftedStrategies;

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
      try {
        addLog('system', 'Loading watchlist...');
        const wlRes = await fetch('/api/watchlist');
        const wl: WatchlistItem[] = await wlRes.json();
        setWatchlist(wl);
        addLog('system', `Loaded ${wl.length} token(s): ${wl.map((w) => w.symbol).join(', ')}`);
      } catch { addLog('error', 'Failed to load watchlist'); }

      addLog('system', `Active token: ${KNOWN_TOKENS[0].symbol}`);

      try {
        addLog('system', 'Loading settings...');
        const sRes = await fetch('/api/settings');
        const sData = await sRes.json();
        setSettings(sData);
        addLog('system', 'Settings loaded');
      } catch { addLog('error', 'Failed to load settings'); }

      try {
        addLog('system', 'Loading rules...');
        const rRes = await fetch('/api/rules', { headers: authHeaders() });
        const rData: Rule[] = await rRes.json();
        setRules(rData);
        addLog('system', `Loaded ${rData.length} active rule(s)`);
      } catch { addLog('error', 'Failed to load rules'); }

      try {
        addLog('system', 'Loading positions...');
        const pRes = await fetch('/api/positions');
        const pData = await pRes.json();
        const posArr: Position[] = Array.isArray(pData) ? pData : [];
        setPositions(posArr);
        addLog('system', `Loaded ${posArr.filter((p) => p.status === 'open').length} open position(s)`);
      } catch { addLog('error', 'Failed to load positions'); }
    })();
  }, [addLog]);

  /* ─── Wallet balances + blockhash (30s poll, visibility-aware) ─
     Single source of truth for header + WalletPanel.
     Strategy (to keep Helius calls lean):
       • 30s base interval when tab is visible
       • Paused entirely when tab is hidden (0 calls/min)
       • Immediate refetch on tab-return (visibilitychange) or window focus
       • Immediate refetch on network toggle or manual refresh (walletRefreshKey)
     Net effect vs. previous duplicated polling: ~75% fewer calls while
     visible + 100% savings while hidden + instant freshness on return. */

  useEffect(() => {
    let cancelled = false;
    let iv: ReturnType<typeof setInterval> | null = null;
    let inFlight = false;

    const fetchWalletData = async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        const res = await fetch(`/api/wallet/balances?network=${networkMode}`, { headers: authHeaders() });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled) return;
        const wallets: WalletBalance[] = Array.isArray(data.wallets) ? data.wallets : [];
        setHeaderWallet({
          tradingSol: wallets.find((w) => w.role === 'trading')?.solBalance ?? 0,
          fundingSol: wallets.find((w) => w.role === 'funding')?.solBalance ?? 0,
          coldSol: wallets.find((w) => w.role === 'cold')?.solBalance ?? 0,
          recentBlockhash: data.recentBlockhash ?? null,
        });
        setWalletSnapshot({
          wallets,
          config: data.config ?? null,
          diagnostics: data.diagnostics ?? null,
          balanceError: data.balanceError ?? null,
          loading: false,
          lastFetch: Date.now(),
        });
      } catch { /* silent — balances are non-critical for UI paint */ }
      finally { inFlight = false; }
    };

    const startInterval = () => {
      if (iv) return;
      iv = setInterval(fetchWalletData, 30_000);
    };
    const stopInterval = () => {
      if (iv) { clearInterval(iv); iv = null; }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        stopInterval();
      } else {
        fetchWalletData();
        startInterval();
      }
    };
    const handleFocus = () => { fetchWalletData(); };

    // Initial fetch + start polling if page is visible
    fetchWalletData();
    if (!document.hidden) startInterval();

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      cancelled = true;
      stopInterval();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [walletRefreshKey, networkMode]);

  // Manual refresh trigger (passed to WalletPanel refresh button + post-transfer)
  const refreshWalletSnapshot = useCallback(() => {
    setWalletRefreshKey((k) => k + 1);
  }, []);

  /* ─── SSE live price stream from Jupiter ──────── */

  // Request browser notification permission on mount
  useEffect(() => {
    requestNotificationPermission();
  }, []);

  // Adaptive polling: track whether we're in fast mode
  const fastModeRef = useRef(false);
  const fastModeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sseRetryCountRef = useRef(0);
  const MAX_SSE_RETRIES = 10;

  /**
   * Check if current price is within 2% of any armed strategy trigger threshold.
   * If so, activate fast polling (250ms) for 10 seconds, then recheck.
   */
  const checkAdaptivePoll = useCallback((price: number) => {
    const strats = strategiesRef.current.filter(
      (s) => s.armed && s.enabled && s.token_mint === activeMint && s.config?.adaptive_poll !== false
    );
    let nearTrigger = false;
    for (const strat of strats) {
      for (const rule of strat.rules) {
        if (!rule.enabled || rule.status === 'filled') continue;
        const threshold = parseFloat(rule.value);
        if (!threshold || threshold <= 0) continue;
        const pctAway = Math.abs(price - threshold) / threshold;
        if (pctAway <= 0.02) { // within 2%
          nearTrigger = true;
          break;
        }
      }
      if (nearTrigger) break;
    }
    return nearTrigger;
  }, [activeMint]);

  useEffect(() => {
    if (!activeMint) return;
    setIsLive(false);

    let currentFast = false;
    let es = new EventSource(`/api/chart/stream?mint=${encodeURIComponent(activeMint)}`);

    const reconnectFast = (shouldBeFast: boolean) => {
      if (shouldBeFast === currentFast) return;
      currentFast = shouldBeFast;
      fastModeRef.current = shouldBeFast;
      es.close();
      const url = `/api/chart/stream?mint=${encodeURIComponent(activeMint)}${shouldBeFast ? '&fast=true' : ''}`;
      es = new EventSource(url);
      es.onmessage = handleMessage;
      es.onerror = handleError;
      if (shouldBeFast) {
        addLog('stream', `⚡ Adaptive: fast polling activated (price near trigger)`);
        // Auto-downgrade after 15 seconds to avoid excessive API calls
        if (fastModeTimerRef.current) clearTimeout(fastModeTimerRef.current);
        fastModeTimerRef.current = setTimeout(() => reconnectFast(false), 15_000);
      } else {
        addLog('stream', `Normal polling resumed`);
      }
    };

    const handleMessage = (ev: MessageEvent) => {
      try {
        const tick = JSON.parse(ev.data) as { price: number; change24h: number | null; ts: number };
        setIsLive(true);
        sseRetryCountRef.current = 0; // reset on successful message
        const prevPrice = prevPriceRef.current;
        // Track running min/max for wick detection, then reset after evaluation
        tickLowRef.current = Math.min(tickLowRef.current, tick.price);
        tickHighRef.current = Math.max(tickHighRef.current, tick.price);
        const tickLow = tickLowRef.current;
        const tickHigh = tickHighRef.current;
        prevPriceRef.current = tick.price;
        // Reset running min/max for next interval
        tickLowRef.current = tick.price;
        tickHighRef.current = tick.price;

        setPrices((prev) => ({
          ...prev,
          [activeMint]: {
            price: tick.price,
            change24h: tick.change24h ?? prev[activeMint]?.change24h ?? 0,
          },
        }));

        // Evaluate rules on each price tick — cheap, no extra API calls
        // Using refs to always read the latest rules/settings without reconnecting SSE
        evaluateRules(
          rulesRef.current.filter((r) => r.token_mint === activeMint) as EvalRule[],
          {
            currentPrice: tick.price,
            previousPrice: prevPrice,
            tickLow,
            tickHigh,
            dryRun: settingsRef.current?.dry_run ?? true,
            executionMode: settingsRef.current?.execution_mode ?? 'observe',
            maxTradeSol: settingsRef.current?.max_trade_size_sol ?? undefined,
            executionBackend: (settingsRef.current?.execution_backend ?? 'jupiter') as 'jupiter' | 'helius',
            networkMode: networkModeRef.current,
            addLog,
            addUserAlert: (alert) => {
              setUserAlerts((prev) => [
                ...prev.slice(-499),
                { ...alert, id: Date.now(), ts: Date.now() },
              ]);
            },
            addBotLog: (level, source, message) => {
              setBotLogs((prev) => [
                ...prev.slice(-499),
                { id: Date.now(), ts: Date.now(), level: level as BotLogEntry['level'], source, message },
              ]);
            },
            onTradeExecuted: () => setWalletRefreshKey((k) => k + 1),
            tokenSymbol: activeToken.symbol,
          }
        );

        // Evaluate price ladders for active strategies on this token
        const globalMode = settingsRef.current?.execution_mode ?? 'observe';
        if (globalMode === 'autopilot') {
          const matchingStrats = strategiesRef.current.filter(
            (s) => s.armed && s.enabled && s.token_mint === activeMint && s.ladder_mode !== 'off' && s.ladder.length > 0
          );
          for (const strat of matchingStrats) {
            evaluateLadder({
              currentPrice: tick.price,
              tokenMint: activeMint,
              tokenSymbol: activeToken.symbol,
              dryRun: settingsRef.current?.dry_run ?? true,
              maxTradeSol: strat.config?.max_trade_sol ?? settingsRef.current?.max_trade_size_sol ?? undefined,
              executionBackend: (settingsRef.current?.execution_backend ?? 'jupiter') as 'jupiter' | 'helius',
              networkMode: networkModeRef.current,
              ladderMode: strat.ladder_mode,
              activeStep: strat.ladder_active_step,
              steps: strat.ladder.map((s) => ({
                id: s.id,
                action: s.action,
                price: s.price,
                amount_sol: s.amount_sol,
                status: s.status,
              })),
              addLog,
              addBotLog: (level, source, message) => {
                setBotLogs((prev) => [
                  ...prev.slice(-499),
                  { id: Date.now(), ts: Date.now(), level: level as BotLogEntry['level'], source, message },
                ]);
              },
              onStepFilled: (stepIdx, looped) => {
                setLiftedStrategies((prev) => prev.map((s) => {
                  if (s.id !== strat.id) return s;
                  if (looped) {
                    // Reset all steps for loop
                    return {
                      ...s,
                      ladder_active_step: 0,
                      ladder: s.ladder.map((st) => ({ ...st, status: 'pending' as const })),
                    };
                  }
                  // Mark step filled, advance active step
                  const updated = s.ladder.map((st, i) =>
                    i === stepIdx ? { ...st, status: 'filled' as const } : st
                  );
                  return {
                    ...s,
                    ladder_active_step: stepIdx + 1,
                    ladder: updated,
                  };
                }));
              },
              onTradeExecuted: () => setWalletRefreshKey((k) => k + 1),
            });
          }

          // Evaluate strategy rules (parallel or sequential)
          const ruleBotStrats = strategiesRef.current.filter(
            (s) => s.armed && s.enabled && s.token_mint === activeMint && s.rules.length > 0
          );
          for (const strat of ruleBotStrats) {
            evaluateStrategyRules({
              currentPrice: tick.price,
              previousPrice: prevPriceRef.current,
              tickLow,
              tickHigh,
              tokenMint: activeMint,
              tokenSymbol: activeToken.symbol,
              dryRun: settingsRef.current?.dry_run ?? true,
              maxTradeSol: strat.config?.max_trade_sol ?? settingsRef.current?.max_trade_size_sol ?? undefined,
              executionBackend: (settingsRef.current?.execution_backend ?? 'jupiter') as 'jupiter' | 'helius',
              networkMode: networkModeRef.current,
              seqMode: 'sequential',
              strategyName: strat.name,
              slippageBps: strat.config?.slippage_bps ?? 10,
              priorityFeeLamports: strat.config?.priority_fee_lamports ?? 0,
              confirmBeforeTrade: strat.config?.confirm_before_trade ?? true,
              rules: strat.rules.map((r) => ({
                id: r.id,
                trigger: r.trigger,
                action: r.action,
                value: r.value,
                amount_sol: r.amount_sol,
                enabled: r.enabled,
                status: r.status ?? 'pending',
                slippage_bps: r.slippage_bps ?? 0,
                dependency: r.dependency ?? 'none',
                wallet_from: r.wallet_from,
                wallet_to: r.wallet_to,
                trade_token: r.trade_token,
                swap_to: r.swap_to,
                amount_source: r.amount_source ?? 'fixed',
                filled_output: r.filled_output,
              })),
              addLog,
              addBotLog: (level, source, message) => {
                setBotLogs((prev) => [
                  ...prev.slice(-499),
                  { id: Date.now(), ts: Date.now(), level: level as BotLogEntry['level'], source, message },
                ]);
              },
              onRuleFilled: (result: RuleFilledResult) => {
                setLiftedStrategies((prev) => prev.map((s) => {
                  if (s.id !== strat.id) return s;
                  return {
                    ...s,
                    rules: s.rules.map((r) =>
                      r.id === result.ruleId ? {
                        ...r,
                        status: (result.status === 'simulated' ? 'filled' : result.status === 'failed' ? r.status : result.status) as typeof r.status,
                        fired_at: Date.now(),
                        tx_signature: result.tx_signature ?? r.tx_signature,
                        filled_output: result.quote?.outAmount ?? r.filled_output,
                      } : r
                    ),
                  };
                }));
              },
              onTradeExecuted: () => setWalletRefreshKey((k) => k + 1),
            });
          }
        }

        // ── Adaptive polling: check proximity to trigger thresholds ──
        const nearTrigger = checkAdaptivePoll(tick.price);
        if (nearTrigger && !currentFast) {
          reconnectFast(true);
        }
      } catch { /* malformed event, skip */ }
    };

    const handleError = () => {
      setIsLive(false);
      sseRetryCountRef.current += 1;
      if (sseRetryCountRef.current >= MAX_SSE_RETRIES) {
        es.close();
        addLog('stream', `⛔ Price stream disconnected after ${MAX_SSE_RETRIES} retries — refresh to reconnect`);
        setBotLogs((prev) => [
          ...prev.slice(-499),
          { id: Date.now(), ts: Date.now(), level: 'error' as BotLogEntry['level'], source: 'stream', message: `SSE disconnected after ${MAX_SSE_RETRIES} retries` },
        ]);
      }
    };

    es.onmessage = handleMessage;
    es.onerror = handleError;

    addLog('stream', `Jupiter price stream → ${activeToken.symbol}`);
    sseRetryCountRef.current = 0; // reset on fresh connection

    return () => {
      es.close();
      setIsLive(false);
      if (fastModeTimerRef.current) clearTimeout(fastModeTimerRef.current);
    };
  }, [activeMint, addLog, activeToken.symbol, checkAdaptivePoll]);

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
          showToast(
            row.severity === 'critical' || row.severity === 'error' ? 'alert' : 'warning',
            row.title,
          );
          // Route incidents to bot log
          setBotLogs((prev) => [
            ...prev.slice(-499),
            {
              id: Date.now(),
              ts: Date.now(),
              level: row.severity === 'critical' ? 'error' : row.severity === 'error' ? 'error' : 'warn',
              source: 'incident',
              message: row.title,
            },
          ]);
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [addLog]);

  /* ─── Settings save handler ────────────────────── */

  const handleSettingSave = useCallback(async (key: string, value: unknown) => {
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ key, value }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        addLog('error', `Setting rejected: ${key} — ${err.error ?? res.statusText}`);
        return;
      }
      // Optimistic local update so the UI reflects the server's accepted value
      // immediately without waiting for the next settings poll/realtime push.
      setSettings((s) => (s ? { ...s, [key]: value } as typeof s : s));
      addLog('system', `Setting updated: ${key}`);
    } catch (e) {
      addLog('error', `Setting save failed: ${key} — ${(e as Error).message}`);
    }
  }, [addLog]);

  /* ─── Rule CRUD handlers (shared by Rules tab + User Alerts) ── */

  const handleCreateRule = useCallback(async (rule: { token_mint: string; trigger_type: string; threshold: string; mode: string; cooldown_ms: number }) => {
    const res = await fetch('/api/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(rule),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error ?? 'Failed to create rule');
    }
    const newRule = await res.json();
    setRules((prev) => [newRule, ...prev]);
  }, []);

  const handleDeleteRule = useCallback(async (ruleId: string) => {
    await fetch(`/api/rules?id=${ruleId}`, { method: 'DELETE', headers: authHeaders() });
    setRules((prev) => prev.filter((r) => r.id !== ruleId));
    addLog('rule', 'Deleted rule');
  }, [addLog]);

  const handleToggleRule = useCallback(async (ruleId: string, enabled: boolean) => {
    await fetch('/api/rules', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ id: ruleId, enabled }),
    });
    setRules((prev) => prev.map((r) => r.id === ruleId ? { ...r, enabled } : r));
  }, []);

  /* ─── Copy mint address ────────────────────────── */

  /* ─── Browser wallet toggle (connect/disconnect via adapter) ── */

  const handleBrowserWalletToggle = useCallback(async () => {
    if (activeWalletType === 'browser') {
      // Disconnect: first disconnect the wallet adapter, then deselect in header
      try {
        await browserWallet.disconnect();
      } catch { /* ignore */ }
      // Sync Jupiter widget to clear passthrough state
      if (typeof window !== 'undefined') {
        const w = window as unknown as Record<string, unknown>;
        if (w.Jupiter) {
          (w.Jupiter as { syncProps?: (p: Record<string, unknown>) => void }).syncProps?.({
            passthroughWalletContextState: undefined,
          });
        }
      }
      setActiveWalletType(null);
    } else {
      // Connect: select browser in header, then trigger wallet adapter connection
      setActiveWalletType('browser');
      if (!browserWallet.connected) {
        // If a wallet is already selected (Phantom installed), connect it
        if (browserWallet.wallet) {
          browserWallet.connect().catch(() => { /* user cancelled */ });
        } else if (browserWallet.wallets.length > 0) {
          // Auto-select the first available wallet (usually Phantom)
          browserWallet.select(browserWallet.wallets[0].adapter.name);
        }
      }
    }
  }, [activeWalletType, browserWallet]);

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
    <div className="terminal-root" style={{ '--bottom-h': `${bottomHeight}px` } as React.CSSProperties}>
      <ToastContainer />
      {/* ── Header ──────────────────────────────── */}
      <header className="terminal-header">
        <div className="header-brand">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 2L2 7l10 5 10-5-10-5z" />
            <path d="M2 17l10 5 10-5" />
            <path d="M2 12l10 5 10-5" />
          </svg>
          KnighTrader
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
          {headerWallet.recentBlockhash && (
            <span className="header-blockhash" title={headerWallet.recentBlockhash}>
              Block: {headerWallet.recentBlockhash.slice(0, 8)}…{headerWallet.recentBlockhash.slice(-4)}
            </span>
          )}
        </div>

        <div className="header-status">
          <div className="network-toggle-container">
            <button
              className={`network-toggle ${networkMode} ${liftedStrategies.some((s) => s.armed && s.enabled) ? 'guard-locked' : ''}`}
              onClick={toggleNetwork}
              title={liftedStrategies.some((s) => s.armed && s.enabled)
                ? 'Network locked — armed strategies must be disarmed first'
                : `Click to switch to ${networkMode === 'devnet' ? 'Mainnet' : 'Devnet'}`}
            >
              <span className={`network-toggle-dot ${networkMode}`} />
              {networkMode === 'mainnet' ? 'MAINNET' : 'DEVNET'}
              {liftedStrategies.some((s) => s.armed && s.enabled) ? <span className="network-toggle-lock">🔒</span> : <span className="network-toggle-arrow">⇄</span>}
            </button>
            {networkGuardMsg && (
              <div className="network-guard-toast">{networkGuardMsg}</div>
            )}
          </div>
          {isLive && (
            <span className="status-label live-indicator">
              <span className="status-dot live-pulse" /> LIVE
            </span>
          )}
          <span className="status-label">
            <span className="status-dot green" /> Bot
          </span>
          <span className="status-label">
            <span className={`status-dot ${settings?.execution_mode === 'autopilot' ? 'green' : settings?.execution_mode === 'alert' ? 'yellow' : 'red'}`} />
            {settings?.execution_mode === 'autopilot' ? (settings?.dry_run ? 'Paper' : 'AUTOPILOT') : settings?.execution_mode === 'alert' ? 'NOTIFY' : 'OBSERVING'}
          </span>
          {liftedStrategies.filter(s => s.armed && s.enabled).length > 0 && (
            <span className="status-label armed-count">
              <span className="status-dot yellow" />
              {liftedStrategies.filter(s => s.armed && s.enabled).length} armed
            </span>
          )}
        </div>

        {/* ── Wallet Selector (manual trading target) ── */}
        <div className="header-wallet-selector">
          {/* Trading Wallet */}
          <div className={`header-wallet-card ${activeWalletType === 'trading' ? 'active' : ''}`}>
            <button
              className="header-wallet-card-btn"
              onClick={() => setActiveWalletType(activeWalletType === 'trading' ? null : 'trading')}
              title={activeWalletType === 'trading' ? 'Click to disconnect trading wallet' : 'Click to connect trading wallet'}
            >
              <span className={`header-wallet-dot ${activeWalletType === 'trading' ? 'connected' : 'disconnected'}`} />
              <span className="header-wallet-name">Trading</span>
              <span className={`header-wallet-net ${networkMode}`}>{networkMode === 'mainnet' ? 'M' : 'D'}</span>
            </button>
            <span className="header-wallet-balance">
              {`${headerWallet.tradingSol.toFixed(4)} SOL`}
            </span>
          </div>

          {/* Funding Wallet */}
          <div className={`header-wallet-card ${activeWalletType === 'funding' ? 'active' : ''}`}>
            <button
              className="header-wallet-card-btn"
              onClick={() => setActiveWalletType(activeWalletType === 'funding' ? null : 'funding')}
              title={activeWalletType === 'funding' ? 'Click to disconnect funding wallet' : 'Click to connect funding wallet'}
            >
              <span className={`header-wallet-dot ${activeWalletType === 'funding' ? 'connected' : 'disconnected'}`} />
              <span className="header-wallet-name">Funding</span>
              <span className={`header-wallet-net ${networkMode}`}>{networkMode === 'mainnet' ? 'M' : 'D'}</span>
            </button>
            <span className="header-wallet-balance">
              {`${headerWallet.fundingSol.toFixed(4)} SOL`}
            </span>
          </div>

          {/* Browser Wallet */}
          <div className={`header-wallet-card ${activeWalletType === 'browser' ? 'active' : ''}`}>
            <button
              className="header-wallet-card-btn"
              onClick={handleBrowserWalletToggle}
              title={activeWalletType === 'browser' ? 'Click to disconnect browser wallet' : 'Click to connect browser wallet (Phantom/Backpack)'}
            >
              <span className={`header-wallet-dot ${activeWalletType === 'browser' && browserWallet.connected ? 'connected' : 'disconnected'}`} />
              <span className="header-wallet-name">Browser</span>
              <span className={`header-wallet-net ${networkMode}`}>{networkMode === 'mainnet' ? 'M' : 'D'}</span>
            </button>
            <span className="header-wallet-balance">
              {activeWalletType === 'browser'
                ? (browserWallet.connected
                    ? `${browserWallet.publicKey?.toBase58().slice(0, 4)}…${browserWallet.publicKey?.toBase58().slice(-4)}`
                    : 'Connecting…')
                : 'Off'}
            </span>
          </div>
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
                  <span className="info-source-value">{chartProvider === 'birdeye' ? 'Birdeye' : 'GeckoTerminal'}</span>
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
            <>
              <div className="jupiter-mainnet-banner">
                ⚠ Jupiter swaps are mainnet-only — devnet tokens cannot be swapped here
              </div>
              <JupiterTerminal activeWallet={activeWalletType} networkMode={networkMode} inputMint={activeMint === 'So11111111111111111111111111111111111111112' ? undefined : 'So11111111111111111111111111111111111111112'} outputMint={activeMint === 'So11111111111111111111111111111111111111112' ? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' : activeMint} />
            </>
          )}
        </div>
      </div>

      {/* ── Resize Handle ───────────────────── */}
      <div
        className={`resize-handle ${isDragging ? 'dragging' : ''}`}
        onMouseDown={handleResizeStart}
        onTouchStart={handleResizeStart}
        title="Drag to resize"
      />

      {/* ── Bottom Panel ────────────────────────── */}
      <div className="terminal-bottom">
        <div className="bottom-tabs">
          <button className={`bottom-tab ${bottomTab === 'autopilot' ? 'active' : ''}`} onClick={() => setBottomTab('autopilot')}>
            Autopilot
            {settings?.execution_mode === 'autopilot' && !settings?.dry_run && <span className="tab-badge tab-badge-live">LIVE</span>}
          </button>
          <button className={`bottom-tab ${bottomTab === 'userpilot' ? 'active' : ''}`} onClick={() => setBottomTab('userpilot')}>
            User Pilot {userAlerts.length > 0 && <span className="tab-badge">{userAlerts.length}</span>}
          </button>
          <button className={`bottom-tab ${bottomTab === 'rules' ? 'active' : ''}`} onClick={() => setBottomTab('rules')}>
            Rules ({rules.length})
          </button>
          <button className={`bottom-tab ${bottomTab === 'wallet' ? 'active' : ''}`} onClick={() => setBottomTab('wallet')}>
            Wallet
          </button>
          <button className={`bottom-tab ${bottomTab === 'positions' ? 'active' : ''}`} onClick={() => setBottomTab('positions')}>
            Positions ({(positions ?? []).filter((p) => p.status === 'open').length})
          </button>
          <button className={`bottom-tab ${bottomTab === 'settings' ? 'active' : ''}`} onClick={() => setBottomTab('settings')}>
            Settings
          </button>
          <button className={`bottom-tab ${bottomTab === 'logs' ? 'active' : ''}`} onClick={() => setBottomTab('logs')}>
            Event Log ({logs.length})
          </button>
          <button className={`bottom-tab ${bottomTab === 'agent' ? 'active' : ''}`} onClick={() => setBottomTab('agent')}>
            ⚔ Agent
          </button>
        </div>
        <div className="bottom-content">
          {bottomTab === 'autopilot' && settings && (
            <AutopilotPanel
              executionMode={settings.execution_mode}
              dryRun={settings.dry_run}
              rules={rules}
              botLogs={botLogs}
              settings={settings}
              prices={prices}
              networkMode={networkMode}
              onModeChange={(mode) => {
                setSettings((s) => s ? { ...s, execution_mode: mode } : s);
                handleSettingSave('execution_mode', mode);
              }}
              onDryRunToggle={() => {
                const next = !(settings?.dry_run ?? true);
                setSettings((s) => s ? { ...s, dry_run: next } : s);
                handleSettingSave('dry_run', next);
              }}
              onClearBotLogs={() => setBotLogs([])}
              onSettingChange={(key, value) => {
                setSettings((s) => s ? { ...s, [key]: value } : s);
                handleSettingSave(key, value);
              }}
              onStrategiesChange={setLiftedStrategies}
            />
          )}
          {bottomTab === 'rules' && (
            <RuleBuilder
              rules={rules}
              activeMint={activeMint}
              onRulesChange={setRules}
              addLog={addLog}
              armedStrategies={liftedStrategies.filter((s) => s.armed && s.enabled && s.rules.length > 0)}
            />
          )}
          {bottomTab === 'wallet' && (
            <WalletPanel
              prices={prices}
              refreshKey={walletRefreshKey}
              strategies={liftedStrategies}
              networkMode={networkMode}
              wallets={walletSnapshot.wallets}
              config={walletSnapshot.config}
              diagnostics={walletSnapshot.diagnostics}
              balanceError={walletSnapshot.balanceError}
              loading={walletSnapshot.loading}
              onRefresh={refreshWalletSnapshot}
            />
          )}
          {bottomTab === 'positions' && (
            <PositionsPanel positions={positions} prices={prices} />
          )}
          {bottomTab === 'userpilot' && (
            <UserAlertsPanel
              alerts={userAlerts}
              rules={rules}
              activeMint={activeMint}
              onClear={() => setUserAlerts([])}
              onCreateRule={handleCreateRule}
              onDeleteRule={handleDeleteRule}
              onToggleRule={handleToggleRule}
              addLog={addLog}
            />
          )}
          {bottomTab === 'settings' && settings && (
            <SettingsPanel settings={settings} onSave={handleSettingSave} networkMode={networkMode} onNetworkToggle={toggleNetwork} />
          )}
          {bottomTab === 'logs' && (
            <EventLog logs={logs} />
          )}
          {bottomTab === 'agent' && (
            <AgentChat
              contextSummary={[
                `Token: ${activeToken.symbol} (${activeMint})`,
                `Price: ${fmtPrice(activePrice)}`,
                `Paper mode: ${settings?.dry_run ?? true}`,
                `Mode: ${settings?.execution_mode ?? 'manual'}`,
                `Rules: ${rules.length} loaded, ${rules.filter(r => r.enabled).length} enabled`,
                `Open positions: ${(positions ?? []).filter(p => p.status === 'open').length}`,
              ].join(' | ')}
            />
          )}
        </div>
      </div>
    </div>
  );
}

