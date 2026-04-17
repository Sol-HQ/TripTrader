'use client';

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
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
import ChartAnnotations from '@/components/ChartAnnotations';
import { StickyNotesSpawner, StickyNotesHost } from '@/components/StickyNotes';
import { authHeaders } from '@/lib/auth-headers';
import { useWallet } from '@solana/wallet-adapter-react';
import { requestNotificationPermission, showToast } from '@/lib/toast';
import { evaluateRules, evaluateLadder, evaluateStrategyRules, type EvalRule, type RuleFilledResult } from '@/lib/ruleEvaluator';
import { supabase } from '@/lib/supabase';
import { KNOWN_TOKENS, findToken, shortMint, SOL_MINT, type TokenInfo } from '@/lib/tokens';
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

  // Per-mint SSE state maps — supports parallel streams for active token + SOL + all armed strategy tokens.
  // Each mint has its own previous-price, wick min/max, and adaptive-fast state
  // so multiple tokens can be monitored simultaneously without cross-talk.
  const sseMapRef = useRef<Map<string, EventSource>>(new Map());
  const prevPriceMapRef = useRef<Map<string, number>>(new Map());
  const tickLowMapRef = useRef<Map<string, number>>(new Map());
  const tickHighMapRef = useRef<Map<string, number>>(new Map());
  const fastModeMapRef = useRef<Map<string, boolean>>(new Map());
  const fastModeTimerMapRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const sseRetryMapRef = useRef<Map<string, number>>(new Map());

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

  /* ─── SSE live price streams from Jupiter (per-mint manager) ──────── */

  // Request browser notification permission on mount
  useEffect(() => {
    requestNotificationPermission();
  }, []);

  const MAX_SSE_RETRIES = 10;

  /**
   * Compute the set of mints that need live price streams.
   *
   * Always includes:
   *   - SOL (the reference rail — every token price is implicitly "priced in SOL")
   *   - activeMint (the chart/display token)
   *   - token_mint of every armed+enabled strategy
   *   - target_token / trade_token / swap_to of every enabled rule in those strategies
   *
   * This means a strategy armed on SOL keeps evaluating even if the chart
   * is switched to BONK, and swap math in rule cards can always show both
   * trigger-price and live-price equivalents for every token referenced.
   */
  const mintsToStream = useMemo(() => {
    const set = new Set<string>();
    set.add(SOL_MINT);
    if (activeMint) set.add(activeMint);
    for (const s of liftedStrategies) {
      if (!s.armed || !s.enabled) continue;
      if (s.token_mint) set.add(s.token_mint);
      for (const r of s.rules) {
        if (!r.enabled) continue;
        if (r.target_token) set.add(r.target_token);
        if (r.trade_token) set.add(r.trade_token);
        if (r.swap_to) set.add(r.swap_to);
      }
    }
    return Array.from(set).sort();
  }, [activeMint, liftedStrategies]);

  // Stable string key for the effect dep so arrays-of-different-refs don't thrash
  const mintsKey = mintsToStream.join(',');

  /**
   * Check if price for THIS mint is within 2% of any armed trigger threshold
   * referencing THIS mint. Per-mint so fast-polling is targeted to the
   * token actually approaching a fire condition.
   */
  const checkAdaptivePollForMint = useCallback((mint: string, price: number): boolean => {
    for (const s of strategiesRef.current) {
      if (!s.armed || !s.enabled) continue;
      if (s.config?.adaptive_poll === false) continue;
      for (const r of s.rules) {
        if (!r.enabled || r.status === 'filled' || r.status === 'confirmed') continue;
        // Only check rules that watch THIS mint (target_token is the price-monitored mint)
        const watchedMint = r.target_token || s.token_mint;
        if (watchedMint !== mint) continue;
        const threshold = parseFloat(r.value);
        if (!threshold || threshold <= 0) continue;
        if (Math.abs(price - threshold) / threshold <= 0.02) return true;
      }
    }
    return false;
  }, []);

  // Single SSE manager effect — syncs sseMapRef to mintsToStream
  useEffect(() => {
    const targetSet = new Set(mintsToStream);
    const openFor = (mint: string, fast: boolean) => {
      const url = `/api/chart/stream?mint=${encodeURIComponent(mint)}${fast ? '&fast=true' : ''}`;
      const es = new EventSource(url);
      const tokenSym = findToken(mint)?.symbol ?? shortMint(mint);

      const reconnectFast = (shouldBeFast: boolean) => {
        const currentFast = fastModeMapRef.current.get(mint) ?? false;
        if (shouldBeFast === currentFast) return;
        fastModeMapRef.current.set(mint, shouldBeFast);
        // Close current, open new at desired speed
        sseMapRef.current.get(mint)?.close();
        sseMapRef.current.delete(mint);
        openFor(mint, shouldBeFast);
        if (shouldBeFast) {
          addLog('stream', `⚡ ${tokenSym}: fast polling (price near trigger)`);
          const prevTimer = fastModeTimerMapRef.current.get(mint);
          if (prevTimer) clearTimeout(prevTimer);
          fastModeTimerMapRef.current.set(mint, setTimeout(() => reconnectFast(false), 15_000));
        } else {
          addLog('stream', `${tokenSym}: normal polling resumed`);
        }
      };

      es.onmessage = (ev) => {
        try {
          const tick = JSON.parse(ev.data) as { price: number; change24h: number | null; ts: number };
          setIsLive(true);
          sseRetryMapRef.current.set(mint, 0);

          // Per-mint state: previous price + running wick min/max
          const prevPrice = prevPriceMapRef.current.get(mint) ?? tick.price;
          const runLow = Math.min(tickLowMapRef.current.get(mint) ?? tick.price, tick.price);
          const runHigh = Math.max(tickHighMapRef.current.get(mint) ?? tick.price, tick.price);
          prevPriceMapRef.current.set(mint, tick.price);
          // Reset wick window for next tick (keeps wick detection scoped to poll interval)
          tickLowMapRef.current.set(mint, tick.price);
          tickHighMapRef.current.set(mint, tick.price);

          setPrices((prev) => ({
            ...prev,
            [mint]: {
              price: tick.price,
              change24h: tick.change24h ?? prev[mint]?.change24h ?? 0,
            },
          }));

          // ── Evaluate legacy alert rules for THIS mint ──
          evaluateRules(
            rulesRef.current.filter((r) => r.token_mint === mint) as EvalRule[],
            {
              currentPrice: tick.price,
              previousPrice: prevPrice,
              tickLow: runLow,
              tickHigh: runHigh,
              dryRun: settingsRef.current?.dry_run ?? true,
              executionMode: settingsRef.current?.execution_mode ?? 'observe',
              maxTradeSol: settingsRef.current?.max_trade_size_sol ?? undefined,
              executionBackend: (settingsRef.current?.execution_backend ?? 'jupiter') as 'jupiter' | 'helius',
              networkMode: networkModeRef.current,
              slippageBps: settingsRef.current?.slippage_bps ?? 50,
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
              tokenSymbol: tokenSym,
            }
          );

          // ── Evaluate ladders + strategy rules scoped to THIS mint ──
          const globalMode = settingsRef.current?.execution_mode ?? 'observe';
          if (globalMode === 'autopilot') {
            const ladderStrats = strategiesRef.current.filter(
              (s) => s.armed && s.enabled && s.token_mint === mint && s.ladder_mode !== 'off' && s.ladder.length > 0
            );
            for (const strat of ladderStrats) {
              evaluateLadder({
                currentPrice: tick.price,
                tokenMint: mint,
                tokenSymbol: tokenSym,
                dryRun: settingsRef.current?.dry_run ?? true,
                maxTradeSol: strat.config?.max_trade_sol ?? settingsRef.current?.max_trade_size_sol ?? undefined,
                executionBackend: (settingsRef.current?.execution_backend ?? 'jupiter') as 'jupiter' | 'helius',
                networkMode: networkModeRef.current,
                slippageBps: strat.config?.slippage_bps ?? settingsRef.current?.slippage_bps ?? 50,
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
                      return {
                        ...s,
                        ladder_active_step: 0,
                        ladder: s.ladder.map((st) => ({ ...st, status: 'pending' as const })),
                      };
                    }
                    const updated = s.ladder.map((st, i) =>
                      i === stepIdx ? { ...st, status: 'filled' as const } : st
                    );
                    return { ...s, ladder_active_step: stepIdx + 1, ladder: updated };
                  }));
                },
                onTradeExecuted: () => setWalletRefreshKey((k) => k + 1),
              });
            }

            const ruleStrats = strategiesRef.current.filter(
              (s) => s.armed && s.enabled && s.token_mint === mint && s.rules.length > 0
            );
            for (const strat of ruleStrats) {
              evaluateStrategyRules({
                currentPrice: tick.price,
                previousPrice: prevPrice,
                tickLow: runLow,
                tickHigh: runHigh,
                tokenMint: mint,
                tokenSymbol: tokenSym,
                dryRun: settingsRef.current?.dry_run ?? true,
                maxTradeSol: strat.config?.max_trade_sol ?? settingsRef.current?.max_trade_size_sol ?? undefined,
                executionBackend: (settingsRef.current?.execution_backend ?? 'jupiter') as 'jupiter' | 'helius',
                networkMode: networkModeRef.current,
                seqMode: 'sequential',
                strategyName: strat.name,
                slippageBps: strat.config?.slippage_bps ?? settingsRef.current?.slippage_bps ?? 50,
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
                          // NOTE: In paper mode, /api/trade/execute returns status='simulated'.
                          // We intentionally map 'simulated' → 'filled' here so chained rules
                          // (dependency='prev_filled') can evaluate in dry-run. This is by design:
                          // dry-run should be able to test the full sequence, not stall after Leg A.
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

          // ── Adaptive fast-poll check for THIS mint ──
          if (checkAdaptivePollForMint(mint, tick.price)) {
            if (!(fastModeMapRef.current.get(mint) ?? false)) reconnectFast(true);
          }
        } catch { /* malformed event, skip */ }
      };

      es.onerror = () => {
        setIsLive(false);
        const retries = (sseRetryMapRef.current.get(mint) ?? 0) + 1;
        sseRetryMapRef.current.set(mint, retries);
        if (retries >= MAX_SSE_RETRIES) {
          es.close();
          sseMapRef.current.delete(mint);
          addLog('stream', `⛔ ${tokenSym}: stream disconnected after ${MAX_SSE_RETRIES} retries`);
          setBotLogs((prev) => [
            ...prev.slice(-499),
            { id: Date.now(), ts: Date.now(), level: 'error' as BotLogEntry['level'], source: 'stream', message: `${tokenSym}: SSE disconnected after ${MAX_SSE_RETRIES} retries` },
          ]);
        }
      };

      sseMapRef.current.set(mint, es);
      sseRetryMapRef.current.set(mint, 0);
      addLog('stream', `Jupiter price stream → ${tokenSym}`);
    };

    // ── Sync: close streams no longer needed, open new ones ──
    for (const mint of Array.from(sseMapRef.current.keys())) {
      if (!targetSet.has(mint)) {
        sseMapRef.current.get(mint)?.close();
        sseMapRef.current.delete(mint);
        const t = fastModeTimerMapRef.current.get(mint);
        if (t) { clearTimeout(t); fastModeTimerMapRef.current.delete(mint); }
        fastModeMapRef.current.delete(mint);
        const tokenSym = findToken(mint)?.symbol ?? shortMint(mint);
        addLog('stream', `${tokenSym}: stream stopped (no longer needed)`);
      }
    }
    for (const mint of targetSet) {
      if (!sseMapRef.current.has(mint)) {
        openFor(mint, false);
      }
    }

    return () => {
      // On unmount (full page close), tear down everything
      for (const es of sseMapRef.current.values()) es.close();
      sseMapRef.current.clear();
      for (const t of fastModeTimerMapRef.current.values()) clearTimeout(t);
      fastModeTimerMapRef.current.clear();
      fastModeMapRef.current.clear();
      setIsLive(false);
    };
  }, [mintsKey, mintsToStream, addLog, checkAdaptivePollForMint]);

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
          <span className="status-label" title={
            settings?.execution_mode === 'autopilot'
              ? (settings?.dry_run ? 'Paper mode: rules fire, fetch real quotes, log simulated fills. No SOL moves.' : 'AUTOPILOT LIVE: armed strategies will swap real SOL via Jupiter when triggered.')
              : settings?.execution_mode === 'alert'
              ? 'Notify mode: armed rules push toast/browser notifications. No trades execute.'
              : 'Observe mode: armed rules only log hits silently. No alerts, no trades, not even paper fills.'
          }>
            <span className={`status-dot ${settings?.execution_mode === 'autopilot' ? 'green' : settings?.execution_mode === 'alert' ? 'yellow' : 'red'}`} />
            {settings?.execution_mode === 'autopilot' ? (settings?.dry_run ? 'Paper' : 'AUTOPILOT') : settings?.execution_mode === 'alert' ? 'NOTIFY' : 'OBSERVING'}
          </span>
          {liftedStrategies.filter(s => s.armed && s.enabled).length > 0 && (
            <span
              className="status-label armed-count"
              title={
                settings?.execution_mode === 'observe'
                  ? 'Strategies are armed but Observe mode prevents any firing. Switch to Autopilot to fire (Paper logs simulated fills, LIVE swaps real SOL).'
                  : settings?.execution_mode === 'alert'
                  ? 'Strategies are armed and will push notifications when triggered. They will NOT trade. Switch to Autopilot to fire trades.'
                  : settings?.dry_run
                  ? 'Strategies are armed and will fire Paper trades (simulated, no SOL moves) when triggered.'
                  : 'Strategies are armed and WILL SWAP REAL SOL via Jupiter when triggered.'
              }
            >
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
          <div className="tf-separator" />
          <StickyNotesSpawner />
        </div>
        <div className="chart-wrapper">
          <EmbedChart mint={activeMint} timeframe={timeframe} provider={chartProvider} />
          <ChartAnnotations mint={activeMint} />
        </div>
      </div>
      <StickyNotesHost />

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

