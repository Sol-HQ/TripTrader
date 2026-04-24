'use client';

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import SettingsPanel, { type SettingsData } from '@/components/SettingsPanel';
import AutopilotPanel, { type ApRunLogEntry, type BotLogEntry, type StrategySlot } from '@/components/AutopilotPanel';
import PositionsPanel, { type Position } from '@/components/PositionsPanel';
import EventLog, { type LogEntry } from '@/components/EventLog';
import EmbedChart, { type ChartProvider } from '@/components/EmbedChart';
import WalletPanel from '@/components/WalletPanel';
import RuleBuilder from '@/components/RuleBuilder';
import ToastContainer from '@/components/ToastContainer';
import UserAlertsPanel, { type UserAlert } from '@/components/UserAlertsPanel';
import JupiterTerminal from '@/components/JupiterTerminal';
import AgentChat from '@/components/AgentChat';
import NotificationPermissionBar from '@/components/NotificationPermissionBar';
import ChartAnnotations from '@/components/ChartAnnotations';
import MasterClock from '@/components/MasterClock';
import TradingInMotionBanner from '@/components/TradingInMotionBanner';
import KillSwitchBanner from '@/components/KillSwitchBanner';
import DeployButton from '@/components/DeployButton';
import { useClockTimers } from '@/lib/clock-timers';
import AddTokenForm, { readCachedMeta } from '@/components/AddTokenForm';
import { StickyNotesSpawner, StickyNotesHost } from '@/components/StickyNotes';
import { authHeaders } from '@/lib/auth-headers';
import { useWallet } from '@solana/wallet-adapter-react';
import { showToast, syncNotificationPermissionFromBrowser } from '@/lib/toast';
import { evaluateRules, evaluateLadder, evaluateStrategyRules, type EvalRule, type RuleFilledResult } from '@/lib/ruleEvaluator';
import { supabase } from '@/lib/supabase';
import { resolveMaxTradeSol } from '@/lib/execution-limits';
import {
  KNOWN_TOKENS,
  findToken,
  shortMint,
  SOL_MINT,
  registerRuntimeTokens,
  type TokenInfo,
} from '@/lib/tokens';
import { useTokenRegistry } from '@/lib/use-token-registry';
import type { Rule, WalletBalance, WalletConfig, WalletDiagnostics } from '@/types/trading';

/* ─── Types ──────────────────────────────────────── */

interface WatchlistItem {
  token_mint: string;
  symbol: string;
  token_tier: string;
  auto_trade_allowed: boolean;
  // Metadata columns introduced by migration 017. All optional for
  // back-compat with databases that haven't run the migration yet.
  name?: string | null;
  decimals?: number | null;
  logo_uri?: string | null;
  metadata_source?: string | null;
  updated_at?: string | null;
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
  const [apRunLogs, setApRunLogs] = useState<ApRunLogEntry[]>([]);
  const logApRef = useRef<(level: string, source: string, message: string, detail?: Record<string, unknown>) => void>(
    () => { /* set below */ },
  );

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

  // Status legend popover
  const [legendOpen, setLegendOpen] = useState(false);

  // Clock timers (same store as User Pilot / Autopilot → Timers) — surface in header
  const { timers: clockTimers } = useClockTimers();
  const activeClockTimerCount = clockTimers.filter((t) => t.enabled).length;

  // Live token info (DexScreener-backed: liquidity, volume, priceChange at multiple timeframes, txns, fdv, mcap)
  interface TokenMeta {
    found: boolean;
    priceUsd?: number | null;
    priceChange?: { m5: number | null; h1: number | null; h6: number | null; h24: number | null };
    volume?: { h24: number; h1: number | null; m5: number | null };
    liquidity?: { usd: number; primaryUsd: number | null };
    txns24h?: { buys: number; sells: number; total: number };
    fdv?: number | null;
    marketCap?: number | null;
    pairCount?: number;
    topDex?: string | null;
    updatedAt?: number;
  }
  const [tokenMeta, setTokenMeta] = useState<TokenMeta | null>(null);
  const [tokenMetaLoading, setTokenMetaLoading] = useState(false);

  useEffect(() => {
    if (!activeMint) return;
    let cancelled = false;
    setTokenMetaLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/token/info?mint=${activeMint}`, { headers: authHeaders() });
        if (!res.ok) { if (!cancelled) setTokenMeta({ found: false }); return; }
        const data = await res.json();
        if (!cancelled) setTokenMeta(data);
      } catch {
        if (!cancelled) setTokenMeta({ found: false });
      } finally {
        if (!cancelled) setTokenMetaLoading(false);
      }
    })();
    // Poll every 30s so liquidity/volume stay fresh
    const iv = setInterval(async () => {
      try {
        const res = await fetch(`/api/token/info?mint=${activeMint}`, { headers: authHeaders() });
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setTokenMeta(data);
        }
      } catch { /* ignore transient */ }
    }, 30_000);
    return () => { cancelled = true; clearInterval(iv); };
  }, [activeMint]);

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
    /** ms epoch of the last successful blockhash refresh (null = never). */
    blockhashTs: number | null;
  }
  const [headerWallet, setHeaderWallet] = useState<HeaderWalletInfo>({
    tradingSol: 0, fundingSol: 0, coldSol: 0, recentBlockhash: null, blockhashTs: null,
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

  const appendApRunLog = useCallback(
    (level: string, source: string, message: string, detail?: Record<string, unknown>) => {
      if (settingsRef.current?.execution_mode !== 'autopilot') return;
      const id = Date.now() + Math.floor(Math.random() * 1e6);
      const entry: ApRunLogEntry = { id, ts: Date.now(), level, source, message, detail };
      setApRunLogs((prev) => [...prev.slice(-499), entry]);
      if (process.env.NODE_ENV === 'development') {
        // eslint-disable-next-line no-console
        console.log('[AP]', { ...entry, tsIso: new Date(entry.ts).toISOString() });
      }
    },
    [],
  );

  /** Rolling 1h window of live (non-paper) execution completions for circuit breaker. */
  const liveTradeStampsRef = useRef<number[]>([]);
  const registerLiveExecutionRef = useRef<() => void>(() => {});

  const addLog = useCallback(
    (source: string, msg: string) => {
      const time = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setLogs((prev) => [...prev.slice(-200), { time, source, msg }]);
      // A.P. Run: mirror dedicated price/SSE lines (not mixed into global Event log semantics)
      if (source === 'stream' && settingsRef.current?.execution_mode === 'autopilot') {
        appendApRunLog('info', 'stream', msg);
      }
    },
    [appendApRunLog],
  );

  /* ─── Derived from unified token registry ──────── */

  /**
   * Push the watchlist into the runtime token registry so every downstream
   * consumer (Autopilot dropdowns, UserAlertsPanel, RuleBuilder, header
   * pills, agent `get_prices`) sees custom tokens without touching the
   * hardcoded `KNOWN_TOKENS` seed list.
   *
   * The cached metadata from `/api/tokens/resolve` (via `readCachedMeta`)
   * supplies the `name` and `decimals` — without this, dropdowns would
   * show only the symbol and swap quotes would use decimals=0 and blow
   * up in ruleEvaluator.
   */
  useEffect(() => {
    const runtimeTokens: TokenInfo[] = watchlist.map((w) => {
      // Resolution order for each field:
      //   1. Supabase row (authoritative once migration 017 has run)
      //   2. localStorage cache from a prior Quick-Add on this device
      //   3. Derived fallback (short mint / symbol / Solana default 9)
      // Decimals specifically must be correct — a 9-vs-6 mismatch
      // silently inflates or shrinks trade amounts by 1000x.
      const cached = readCachedMeta(w.token_mint);
      const dbDecimals =
        typeof w.decimals === 'number' && w.decimals >= 0 ? w.decimals : null;
      const cacheDecimals =
        typeof cached?.decimals === 'number' && cached.decimals >= 0 ? cached.decimals : null;
      return {
        mint: w.token_mint,
        symbol: w.symbol || cached?.symbol || shortMint(w.token_mint),
        name:
          (w.name ?? '').trim() ||
          cached?.name ||
          w.symbol ||
          shortMint(w.token_mint),
        decimals: dbDecimals ?? cacheDecimals ?? 9,
        coingeckoId: '',
        tier: (w.token_tier as 'A' | 'B' | 'C') || 'C',
      };
    });
    registerRuntimeTokens(runtimeTokens);
  }, [watchlist]);

  /** Merged list used by the header pill row (seeds + watchlist). */
  const allTokens = useTokenRegistry();

  // Active token resolution order:
  //   1. Registry (seeds + runtime watchlist merge)
  //   2. Watchlist row (carries at least a symbol)
  //   3. localStorage cache of resolved metadata from Quick-Add
  //   4. Fallback to SOL so the UI never crashes
  const activeToken: TokenInfo = useMemo(() => {
    const fromRegistry = findToken(activeMint);
    if (fromRegistry) return fromRegistry;
    const wlRow = watchlist.find((w) => w.token_mint === activeMint);
    const cached = readCachedMeta(activeMint);
    if (wlRow || cached) {
      const dbDecimals =
        typeof wlRow?.decimals === 'number' && wlRow.decimals >= 0
          ? wlRow.decimals
          : null;
      const cacheDecimals =
        typeof cached?.decimals === 'number' && cached.decimals >= 0
          ? cached.decimals
          : null;
      return {
        mint: activeMint,
        symbol: wlRow?.symbol ?? cached?.symbol ?? shortMint(activeMint),
        name:
          (wlRow?.name ?? '').trim() ||
          cached?.name ||
          wlRow?.symbol ||
          shortMint(activeMint),
        decimals: dbDecimals ?? cacheDecimals ?? 9,
        coingeckoId: '',
      };
    }
    return KNOWN_TOKENS[0];
  }, [activeMint, watchlist]);
  const activePrice = prices[activeMint]?.price ?? 0;
  const activeChange = prices[activeMint]?.change24h ?? 0;
  const activeTier = watchlist.find((w) => w.token_mint === activeMint)?.token_tier ?? '—';

  /**
   * Refetch the watchlist from the server — called after Quick-Add / delete.
   * Declared as a stable useCallback so passing it to children doesn't rerender.
   */
  const reloadWatchlist = useCallback(async () => {
    try {
      const res = await fetch('/api/watchlist', { headers: authHeaders() });
      if (!res.ok) return;
      const wl: WatchlistItem[] = await res.json();
      setWatchlist(wl);
    } catch {
      // Swallow — the event log already surfaces load errors on boot.
    }
  }, []);

  /**
   * Remove a token from the watchlist. Guards against deleting SOL client-side
   * to match the server-side guard in /api/watchlist/[mint]/route.ts.
   */
  const handleDeleteToken = useCallback(
    async (mint: string, symbol: string) => {
      if (mint === SOL_MINT) return;
      const confirmed = window.confirm(`Remove ${symbol} from watchlist?`);
      if (!confirmed) return;
      try {
        const res = await fetch(`/api/watchlist/${encodeURIComponent(mint)}`, {
          method: 'DELETE',
          headers: authHeaders(),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
          addLog('error', `Delete failed: ${j?.error ?? res.status}`);
          return;
        }
        addLog('system', `Removed ${symbol} from watchlist`);
        if (activeMint === mint) setActiveMint(KNOWN_TOKENS[0].mint);
        await reloadWatchlist();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        addLog('error', `Delete failed: ${msg}`);
      }
    },
    [activeMint, addLog, reloadWatchlist],
  );

  /* ─── Autopilot system status (lock-in gating, notify mix, readiness) ──────── */
  // These power the header traffic lights. A strategy is "fully locked in"
  // only when: armed + enabled + locked + has at least one enabled+locked rule
  // with a watched/target token. Only then does the OBSERVE light go green.
  const systemStatus = useMemo(() => {
    const armedEnabled = liftedStrategies.filter((s) => s.armed && s.enabled);

    const lockedIn = armedEnabled.filter((s) =>
      s.locked && s.rules.some((r) => r.enabled && r.locked && (r.trade_token || r.target_token)),
    );

    // All firing-eligible rules across locked-in strategies
    const firingRules = lockedIn.flatMap((s) => s.rules.filter((r) => r.enabled && r.locked));
    const notifyOnCount = firingRules.filter((r) => r.notify_user).length;

    let notifyMix: 'all' | 'some' | 'none' | 'na' = 'na';
    if (firingRules.length > 0) {
      notifyMix = notifyOnCount === 0 ? 'none'
        : notifyOnCount === firingRules.length ? 'all'
        : 'some';
    }

    const mode = settings?.execution_mode ?? 'observe';
    const isLockedIn = lockedIn.length > 0;
    // Observing light: green only when mode≠autopilot AND something is locked-in
    const observeLight: 'green' | 'gray' = (mode !== 'autopilot' && isLockedIn) ? 'green' : 'gray';
    // Autopilot readiness
    const hasWallet = headerWallet.tradingSol > 0;
    let autopilotLight: 'green' | 'amber' | 'red' | 'gray' = 'gray';
    if (mode === 'autopilot') {
      if (!isLockedIn) autopilotLight = 'red';
      else if (!hasWallet) autopilotLight = 'amber';
      else autopilotLight = 'green';
    }

    // User pilot (independent of autopilot)
    const userAlertRules = rules.filter((r) => r.mode === 'alert');
    const userAlertsArmed = userAlertRules.filter((r) => r.enabled).length;
    const userAlertsFired = userAlerts.length;

    return {
      armedEnabled: armedEnabled.length,
      lockedIn: lockedIn.length,
      firingRules: firingRules.length,
      notifyMix,
      notifyOnCount,
      observeLight,
      autopilotLight,
      mode,
      isLockedIn,
      hasWallet,
      userAlertsArmed,
      userAlertsFired,
      userAlertRulesTotal: userAlertRules.length,
    };
  }, [liftedStrategies, settings?.execution_mode, headerWallet.tradingSol, rules, userAlerts.length]);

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
        const wlRes = await fetch('/api/watchlist', { headers: authHeaders() });
        const wl: WatchlistItem[] = await wlRes.json();
        setWatchlist(wl);
        addLog('system', `Loaded ${wl.length} token(s): ${wl.map((w) => w.symbol).join(', ')}`);
      } catch { addLog('error', 'Failed to load watchlist'); }

      addLog('system', `Active token: ${KNOWN_TOKENS[0].symbol}`);

      try {
        addLog('system', 'Loading settings...');
        const sRes = await fetch('/api/settings', { headers: authHeaders() });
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
        const pRes = await fetch('/api/positions', { headers: authHeaders() });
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
        setHeaderWallet((prev) => {
          const nextBh = data.recentBlockhash ?? null;
          return {
            tradingSol: wallets.find((w) => w.role === 'trading')?.solBalance ?? 0,
            fundingSol: wallets.find((w) => w.role === 'funding')?.solBalance ?? 0,
            coldSol: wallets.find((w) => w.role === 'cold')?.solBalance ?? 0,
            recentBlockhash: nextBh,
            blockhashTs: nextBh ? Date.now() : prev.blockhashTs,
          };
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

  const copyBlockhash = useCallback(async () => {
    const h = headerWallet.recentBlockhash;
    if (!h) {
      showToast('warning', 'No blockhash yet', 'RPC will return one on the next wallet poll (~30s).');
      return;
    }
    try {
      await navigator.clipboard.writeText(h);
      showToast('success', 'Blockhash copied', `${h.slice(0, 12)}…${h.slice(-8)}`);
    } catch {
      showToast('alert', 'Copy failed', 'Browser blocked clipboard — select the hash in DevTools or try again over HTTPS.');
    }
  }, [headerWallet.recentBlockhash]);

  // Align in-memory notification flag with browser (e.g. already granted last session)
  useEffect(() => {
    syncNotificationPermissionFromBrowser();
  }, []);

  /* ─── SSE live price streams from Jupiter (per-mint manager) ──────── */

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

          const sTick = settingsRef.current;
          const dryTick = sTick?.dry_run ?? true;
          const gSlip = Number(sTick?.slippage_bps) || 50;
          const gMaxPri = Math.max(0, Number(sTick?.max_priority_fee_lamports) || 0);
          /** Kill switch blocks only LIVE. CB blocks only LIVE. Paper always runs for rehearsal. */
          const autopilotExecutionBlocked =
            ((sTick?.trading_halted ?? false) && !dryTick) || ((sTick?.circuit_breaker_tripped ?? false) && !dryTick);

          const mkAddBotLog = (level: string, source: string, message: string) => {
            setBotLogs((prev) => [
              ...prev.slice(-499),
              { id: Date.now(), ts: Date.now(), level: level as BotLogEntry['level'], source, message },
            ]);
            logApRef.current(level, source, message);
          };

          // ── Evaluate legacy alert rules for THIS mint ──
          evaluateRules(
            rulesRef.current.filter((r) => r.token_mint === mint) as EvalRule[],
            {
              currentPrice: tick.price,
              previousPrice: prevPrice,
              tickLow: runLow,
              tickHigh: runHigh,
              dryRun: dryTick,
              executionMode: sTick?.execution_mode ?? 'observe',
              maxTradeSol: sTick?.max_trade_size_sol ?? undefined,
              executionBackend: (sTick?.execution_backend ?? 'jupiter') as 'jupiter' | 'helius',
              networkMode: networkModeRef.current,
              slippageBps: sTick?.slippage_bps ?? 50,
              autopilotExecutionBlocked,
              addLog,
              addUserAlert: (alert) => {
                setUserAlerts((prev) => [
                  ...prev.slice(-499),
                  { ...alert, id: Date.now(), ts: Date.now() },
                ]);
              },
              addBotLog: mkAddBotLog,
              onTradeExecuted: () => registerLiveExecutionRef.current(),
              tokenSymbol: tokenSym,
            }
          );

          // ── Evaluate ladders + strategy rules scoped to THIS mint ──
          const globalMode = sTick?.execution_mode ?? 'observe';
          if (globalMode === 'autopilot') {
            const ladderStrats = strategiesRef.current.filter(
              // started_at is the per-strategy GO clock — nothing fires until the user pulls the trigger
              // even when global execution_mode is 'autopilot'. Set in AutopilotPanel via startStrategy().
              (s) => s.armed && s.enabled && s.token_mint === mint && s.ladder_mode !== 'off' && s.ladder.length > 0 && s.started_at != null
            );
            for (const strat of ladderStrats) {
              evaluateLadder({
                currentPrice: tick.price,
                tokenMint: mint,
                tokenSymbol: tokenSym,
                dryRun: dryTick,
                maxTradeSol: resolveMaxTradeSol(
                  sTick?.max_trade_size_sol != null ? Number(sTick.max_trade_size_sol) : undefined,
                  strat.config?.max_trade_sol,
                  // Override the global cap only when the operator explicitly opted in
                  // AND the strategy is fully armed + GO'd (3-locks + arm + GO = consent).
                  Boolean(strat.config?.override_global_caps && strat.armed && strat.enabled && strat.started_at != null),
                ),
                executionBackend: (sTick?.execution_backend ?? 'jupiter') as 'jupiter' | 'helius',
                networkMode: networkModeRef.current,
                slippageBps: strat.config?.slippage_bps ?? gSlip,
                limits: { maxSlippageBps: gSlip, maxPriorityFeeLamports: gMaxPri },
                priorityFeeLamports: strat.config?.priority_fee_lamports ?? 0,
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
                autopilotExecutionBlocked,
                addBotLog: mkAddBotLog,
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
                onTradeExecuted: () => registerLiveExecutionRef.current(),
              });
            }

            const ruleStrats = strategiesRef.current.filter(
              // Same per-strategy GO gate as ladder above — see startStrategy() in AutopilotPanel.
              (s) => s.armed && s.enabled && s.token_mint === mint && s.rules.length > 0 && s.started_at != null
            );
            for (const strat of ruleStrats) {
              evaluateStrategyRules({
                currentPrice: tick.price,
                previousPrice: prevPrice,
                tickLow: runLow,
                tickHigh: runHigh,
                tokenMint: mint,
                tokenSymbol: tokenSym,
                dryRun: dryTick,
                maxTradeSol: resolveMaxTradeSol(
                  sTick?.max_trade_size_sol != null ? Number(sTick.max_trade_size_sol) : undefined,
                  strat.config?.max_trade_sol,
                  // Same override gate as the ladder branch above — keep them in sync.
                  Boolean(strat.config?.override_global_caps && strat.armed && strat.enabled && strat.started_at != null),
                ),
                executionBackend: (sTick?.execution_backend ?? 'jupiter') as 'jupiter' | 'helius',
                networkMode: networkModeRef.current,
                seqMode: 'sequential',
                strategyName: strat.name,
                slippageBps: strat.config?.slippage_bps ?? gSlip,
                priorityFeeLamports: strat.config?.priority_fee_lamports ?? 0,
                limits: { maxSlippageBps: gSlip, maxPriorityFeeLamports: gMaxPri },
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
                autopilotExecutionBlocked,
                addBotLog: mkAddBotLog,
                onSettingsPatch: (key, value) => {
                  setSettings((s) => (s ? { ...s, [key]: value } as typeof s : s));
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
                onTradeExecuted: () => registerLiveExecutionRef.current(),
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

  useEffect(() => {
    try {
      const raw = localStorage.getItem('kt-live-exec-stamps');
      if (!raw) return;
      const arr = JSON.parse(raw) as unknown;
      if (!Array.isArray(arr)) return;
      const now = Date.now();
      liveTradeStampsRef.current = arr.filter(
        (t) => typeof t === 'number' && now - t < 3_600_000,
      );
    } catch { /* ignore */ }
  }, []);

  const registerLiveExecution = useCallback(() => {
    setWalletRefreshKey((k) => k + 1);
    const s = settingsRef.current;
    if (!s || s.dry_run) return;
    const maxH = s.cb_max_trades_per_hour ?? 0;
    if (maxH <= 0) return;
    const now = Date.now();
    const windowMs = 3_600_000;
    const stamps = liveTradeStampsRef.current.filter((t) => now - t < windowMs);
    stamps.push(now);
    liveTradeStampsRef.current = stamps;
    try {
      localStorage.setItem('kt-live-exec-stamps', JSON.stringify(stamps));
    } catch { /* ignore */ }
    if (stamps.length >= maxH && !s.circuit_breaker_tripped) {
      setBotLogs((prev) => [
        ...prev.slice(-499),
        {
          id: Date.now(),
          ts: Date.now(),
          level: 'warn',
          source: 'circuit-breaker',
          message: `Circuit breaker TRIPPED: ${stamps.length} live execution(s) in the last hour (limit ${maxH}). Live trading blocked — clear in Autopilot → Safety after review.`,
        },
      ]);
      void handleSettingSave('circuit_breaker_tripped', true);
    }
  }, [handleSettingSave]);

  useEffect(() => {
    registerLiveExecutionRef.current = registerLiveExecution;
  }, [registerLiveExecution]);

  useEffect(() => {
    logApRef.current = appendApRunLog;
  }, [appendApRunLog]);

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

  const fmtUsd = (n: number | null | undefined): string => {
    if (n == null || !Number.isFinite(n) || n <= 0) return '—';
    if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(2)}K`;
    return `$${n.toFixed(2)}`;
  };

  /* ─── Render ───────────────────────────────────── */

  return (
    <div className="terminal-root" style={{ '--bottom-h': `${bottomHeight}px` } as React.CSSProperties}>
      <ToastContainer />
      {legendOpen && (
        <>
          <div className="status-legend-backdrop" onClick={() => setLegendOpen(false)} />
          <div className="status-legend-popover" role="dialog" aria-label="Status light legend">
            <div className="status-legend-header">
              <span>Status &amp; mode colors</span>
              <button onClick={() => setLegendOpen(false)} title="Close">×</button>
            </div>
            <p className="status-legend-intro">Same classes are reused across the header and Autopilot so a color always means the same job.</p>

            <div className="status-legend-section">
              <div className="status-legend-section-title">Network switch (header)</div>
              <div className="status-legend-kicker">Pulsing dot + pill border = what you are connected to. Boss control — the whole app obeys this RPC unless disarmed to switch.</div>
              <div className="status-legend-row"><span className="network-toggle-dot mainnet" /><span><strong>Mainnet</strong> — green dot, green pill. Live cluster RPC.</span></div>
              <div className="status-legend-row"><span className="network-toggle-dot devnet" /><span><strong>Devnet</strong> — purple dot, purple-tinted pill. Test cluster.</span></div>
              <div className="status-legend-row"><span>🔒</span><span><strong>Locked</strong> — switch disabled while a strategy is armed. Disarm first, then the ⇄ control returns.</span></div>
            </div>

            <div className="status-legend-section">
              <div className="status-legend-section-title">Autopilot · execution row (WATCH / TRADE / SIMULATE)</div>
              <div className="status-legend-kicker">These three are the &quot;streetlight&quot; for how the bot may act. Only one of WATCH or TRADE is active at a time. SIMULATE vs LIVE is orthogonal (signing &amp; chain risk).</div>
              <div className="status-legend-row"><span className="autopilot-legend-swatch watch active" /><span><strong>WATCH</strong> (highlighted, blue) — global mode is Observe/Notify: no auto-trades. Use Silent vs Notify to choose logging-only vs toasts.</span></div>
              <div className="status-legend-row"><span className="autopilot-legend-swatch trade active" /><span><strong>TRADE</strong> (highlighted, green) — global mode is Autopilot: rules may execute via Jupiter when armed &amp; locked-in.</span></div>
              <div className="status-legend-row"><span className="autopilot-legend-swatch sim on" /><span><strong>SIMULATE</strong> (cyan / &quot;paper&quot;) — server uses quotes; no real signed swap. Safe rehearsal.</span></div>
              <div className="status-legend-row"><span className="autopilot-legend-swatch sim off" /><span><strong>LIVE</strong> (red accent) — real signed execution path when Autopilot fires (host must have keys; never the only safety).</span></div>
            </div>

            <div className="status-legend-section">
              <div className="status-legend-section-title">Autopilot cluster (AUTO) — status strip</div>
              <div className="status-legend-row"><span className="status-dot gray" /><span>Not armed / idle — no strategy armed.</span></div>
              <div className="status-legend-row"><span className="status-dot amber" /><span>Armed but not locked-in — still missing lock/token/rule.</span></div>
              <div className="status-legend-row"><span className="status-dot green" /><span>Locked-in — ready to evaluate and act per mode.</span></div>
              <div className="status-legend-row"><span className="status-dot gray" /><span>Observe (idle) — watch mode but nothing locked-in yet.</span></div>
              <div className="status-legend-row"><span className="status-dot green" /><span>Observing — logging hits, no toasts, no trades.</span></div>
              <div className="status-legend-row"><span className="status-dot green" /><span>Notify N/M — all firing rules have user notifications on.</span></div>
              <div className="status-legend-row"><span className="status-dot amber" /><span>Notify mixed — some rules on, some off.</span></div>
              <div className="status-legend-row"><span className="status-dot red" /><span>Notify off for all firing rules — no toasts for those.</span></div>
              <div className="status-legend-row"><span className="status-dot green" /><span>Autopilot path ready — paper (simulate) or live per SIMULATE button.</span></div>
              <div className="status-legend-row"><span className="status-dot amber" /><span>Autopilot but trading wallet empty.</span></div>
              <div className="status-legend-row"><span className="status-dot red" /><span>Autopilot but nothing locked-in — cannot fire.</span></div>
            </div>

            <div className="status-legend-section">
              <div className="status-legend-section-title">User Pilot (USER) — independent</div>
              <div className="status-legend-row"><span className="status-dot gray" /><span>No user price alerts armed.</span></div>
              <div className="status-legend-row"><span className="status-dot blue" /><span>User alerts armed (never trades).</span></div>
              <div className="status-legend-row"><span className="status-dot blue pulse" /><span>At least one user alert fired since last clear.</span></div>
            </div>

            <div className="status-legend-section">
              <div className="status-legend-section-title">Feed, wallets, header info</div>
              <div className="status-legend-row"><span className="status-dot live-pulse" /><span><strong>Bot / LIVE</strong> — same green family as mainnet: SSE price stream is healthy.</span></div>
              <div className="status-legend-row"><span className="status-dot gray" /><span>Bot dim — stream or evaluator not live yet.</span></div>
              <div className="status-legend-row"><span className="header-wallet-dot connected" /><span>Trading / Funding / Browser — lit = that selection active.</span></div>
              <div className="status-legend-row"><span className="header-wallet-dot disconnected" /><span>Dim — wallet not selected for that slot.</span></div>
              <div className="status-legend-row"><span className="status-legend-swatch-mint" /><span><strong>Token (CA / mint)</strong> — mono pill next to the price; green border when a mint is set; click copies the full address.</span></div>
              <div className="status-legend-row"><span className="status-legend-swatch-bh" /><span>Recent <strong>block hash</strong> — sits to the right of the token pill; green border when RPC returned a hash; dim/amber when still waiting; click copies.</span></div>
            </div>

            <div className="status-legend-section status-legend-crossmap">
              <div className="status-legend-section-title">Color cross-map</div>
              <p><strong>Green (neon / #44cc44 family)</strong> — &quot;good &amp; hot&quot;: mainnet, live stream, healthy locked-in, all-notify, observing actively, live trading path when intended.</p>
              <p><strong>Purple / indigo</strong> — devnet (different cluster, not an error).</p>
              <p><strong>Amber / yellow</strong> — caution: partial state, waiting RPC, mixed notifies, or low funds.</p>
              <p><strong>Red</strong> — blocked path, off notifications, or LIVE trading accent (intentional danger signal).</p>
              <p><strong>Blue</strong> — user-pilot-only surfaces (independent of Autopilot).</p>
              <p><strong>Gray</strong> — idle, unarmed, or not applicable.</p>
            </div>

            <div className="status-legend-footer">
              User Pilot alerts are <strong>independent</strong> of Autopilot: their lights do not control strategy trades, and Autopilot does not fire user alerts.
            </div>
          </div>
        </>
      )}
      {/* ── Header ──────────────────────────────── */}
      {/* Kill switch banner — pinned ABOVE everything (including the trading-in-motion
          banner) so a stuck halt is impossible to miss after a UI restart. Provides
          one-click hold-to-clear so the operator does not need to dig into Safety. */}
      <KillSwitchBanner
        tradingHalted={Boolean(settings?.trading_halted)}
        circuitBreakerTripped={Boolean(settings?.circuit_breaker_tripped)}
        haltedAt={settings?.trading_halted_at ?? null}
        haltedBy={settings?.trading_halted_by ?? null}
        onCleared={(key) => {
          setSettings((s) => (s ? { ...s, [key]: false, ...(key === 'trading_halted' ? { trading_halted_at: null, trading_halted_by: null } : {}) } as typeof s : s));
        }}
      />
      {/* Trading-in-motion banner — pinned above header, only visible while at least
          one strategy has been GO'd in TRADE mode. Traffic-light state mirrors hard-stop. */}
      <TradingInMotionBanner
        strategies={liftedStrategies}
        executionMode={settings?.execution_mode}
        dryRun={Boolean(settings?.dry_run)}
        tradingHalted={Boolean(settings?.trading_halted)}
        circuitBreakerTripped={Boolean(settings?.circuit_breaker_tripped)}
        globalMaxTradeSol={settings?.max_trade_size_sol != null ? Number(settings.max_trade_size_sol) : undefined}
        botLogs={botLogs}
      />
      <header className="terminal-header">
        <div className="header-notification-nudge" aria-hidden={false}>
          <NotificationPermissionBar />
        </div>
        <div className="header-brand">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 2L2 7l10 5 10-5-10-5z" />
            <path d="M2 17l10 5 10-5" />
            <path d="M2 12l10 5 10-5" />
          </svg>
          KnighTrader
        </div>

        {/* ── Token Selector: pill buttons, seeds + watchlist merged ── */}
        <div className="header-token-selector">
          {allTokens.map((t) => (
            <button
              key={t.mint}
              className={`token-pill ${activeMint === t.mint ? 'active' : ''} ${t.custom ? 'custom' : ''}`}
              onClick={() => switchToken(t.mint)}
              title={`${t.name} (${t.mint})${t.custom ? ` · watchlist tier ${t.tier ?? 'C'}` : ''}`}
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
          <div className="header-token-identity" title="Active mint (left) and latest block hash from wallet poll (right)">
            <button
              type="button"
              className={`header-mint-addr ${activeMint ? 'live' : 'pending'}`}
              onClick={copyMint}
              title={
                activeMint
                  ? `Click to copy full token mint (CA) to clipboard\n${activeMint}\n(Active symbol: ${activeToken.symbol})`
                  : 'No mint selected'
              }
            >
              <span className="header-mint-addr-label">Token</span>
              <span className="header-mint-addr-ellipsis">
                {activeMint
                  ? `${activeMint.slice(0, 8)}…${activeMint.slice(-4)}`
                  : '— — — — — —'}
              </span>
            </button>
            <button
              type="button"
              className={`header-blockhash ${headerWallet.recentBlockhash ? 'live' : 'pending'}`}
              onClick={copyBlockhash}
              title={
                headerWallet.recentBlockhash
                  ? `Click to copy full blockhash to clipboard\n${headerWallet.recentBlockhash}\nLast refresh: ${headerWallet.blockhashTs ? new Date(headerWallet.blockhashTs).toLocaleTimeString('en-US', { hour12: false }) : '—'}\n(Optimus/TEO runs signing RPC; this hash is from the poll above.)`
                  : 'No blockhash yet — click still copies once RPC returns (wallet poll every 30s). Check HELIUS_*_RPC_URL if stuck.'
              }
            >
              <span className="header-blockhash-label">Block</span>
              <span className="header-blockhash-ellipsis">
                {headerWallet.recentBlockhash
                  ? `${headerWallet.recentBlockhash.slice(0, 8)}…${headerWallet.recentBlockhash.slice(-4)}`
                  : '— — — — — —'}
              </span>
            </button>
          </div>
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
          <span className="status-label" title="Price feed + rule evaluator are running. Gray = idle.">
            <span className={`status-dot ${isLive ? 'green' : 'gray'}`} /> Bot
          </span>

          {/* ── Autopilot cluster ───────────────────────── */}
          <div className="status-cluster autopilot" title="Autopilot / bot strategy traffic lights">
            <span className="status-cluster-label">AUTO</span>

            {/* Locked-in light — green only when strategy is truly locked-in */}
            <span
              className="status-label"
              title={
                systemStatus.isLockedIn
                  ? `${systemStatus.lockedIn} strategy${systemStatus.lockedIn === 1 ? '' : 'ies'} fully locked-in (armed + rules locked + tokens set). ${systemStatus.firingRules} rule${systemStatus.firingRules === 1 ? '' : 's'} ready to fire.`
                  : systemStatus.armedEnabled > 0
                    ? `${systemStatus.armedEnabled} armed but NOT locked-in. Lock the strategy + at least one rule with a token set to go green.`
                    : 'No strategies armed. Go to Autopilot tab → Lock a strategy to arm.'
              }
            >
              <span className={`status-dot ${systemStatus.isLockedIn ? 'green' : systemStatus.armedEnabled > 0 ? 'amber' : 'gray'}`} />
              {systemStatus.isLockedIn
                ? `Locked-in ${systemStatus.lockedIn}`
                : systemStatus.armedEnabled > 0
                  ? `Armed ${systemStatus.armedEnabled} · not locked`
                  : 'Not armed'}
            </span>

            {/* Observe light — green only when mode=observe AND locked-in */}
            {systemStatus.mode === 'observe' && (
              <span
                className="status-label"
                title={
                  systemStatus.observeLight === 'green'
                    ? 'OBSERVING: locked-in strategies are tracking prices and logging rule hits silently. No alerts, no trades.'
                    : 'Observe mode set but NOTHING is locked-in yet. Light is gray until a strategy is fully locked with a token + rule.'
                }
              >
                <span className={`status-dot ${systemStatus.observeLight}`} />
                {systemStatus.observeLight === 'green' ? 'Observing' : 'Observe (idle)'}
              </span>
            )}

            {/* Notify light — color-coded by mix of notify_user across firing rules */}
            {(systemStatus.mode === 'alert' || systemStatus.mode === 'autopilot') && (
              <span
                className="status-label"
                title={
                  systemStatus.notifyMix === 'all'
                    ? `Notify: ALL ${systemStatus.firingRules} firing rules have notifications ON.`
                    : systemStatus.notifyMix === 'some'
                      ? `Notify: MIXED — ${systemStatus.notifyOnCount} of ${systemStatus.firingRules} firing rules have notifications ON. Tap rule rows to toggle the rest.`
                      : systemStatus.notifyMix === 'none'
                        ? `Notify: OFF for all ${systemStatus.firingRules} firing rules. You will NOT receive toasts/push when they trigger.`
                        : 'Notify: no firing rules yet. Lock a rule to enable notifications.'
                }
              >
                <span className={`status-dot ${
                  systemStatus.notifyMix === 'all' ? 'green' :
                  systemStatus.notifyMix === 'some' ? 'amber' :
                  systemStatus.notifyMix === 'none' ? 'red' : 'gray'
                }`} />
                Notify {systemStatus.notifyMix === 'na' ? '—' : `${systemStatus.notifyOnCount}/${systemStatus.firingRules}`}
              </span>
            )}

            {/* Autopilot light — readiness */}
            {systemStatus.mode === 'autopilot' && (
              <span
                className="status-label"
                title={
                  systemStatus.autopilotLight === 'green'
                    ? (settings?.dry_run
                        ? 'AUTOPILOT · Paper — rules fire, fetch real Jupiter quotes, log simulated fills. No SOL moves.'
                        : 'AUTOPILOT · LIVE — armed strategies WILL SWAP REAL SOL via Jupiter when rules trigger.')
                    : systemStatus.autopilotLight === 'amber'
                      ? 'AUTOPILOT set but Trading wallet has 0 SOL. Fund the trading wallet or switch to Paper.'
                      : systemStatus.autopilotLight === 'red'
                        ? 'AUTOPILOT set but nothing is locked-in. Lock a strategy + rules to enable firing.'
                        : 'AUTOPILOT idle.'
                }
              >
                <span className={`status-dot ${systemStatus.autopilotLight}`} />
                {settings?.dry_run ? 'Paper' : 'LIVE'}
              </span>
            )}
          </div>

          {/* ── User Pilot cluster (independent of Autopilot) ─── */}
          <div className="status-cluster userpilot" title="User Pilot price alerts — completely independent of Autopilot/bot strategies">
            <span className="status-cluster-label">USER</span>
            <span
              className="status-label"
              title={
                systemStatus.userAlertsArmed > 0
                  ? `${systemStatus.userAlertsArmed} user price alert${systemStatus.userAlertsArmed === 1 ? '' : 's'} armed. These push toasts when price thresholds cross — they do NOT trade and are NOT part of any Autopilot strategy.`
                  : systemStatus.userAlertRulesTotal > 0
                    ? `${systemStatus.userAlertRulesTotal} user alert${systemStatus.userAlertRulesTotal === 1 ? '' : 's'} defined but all disabled.`
                    : 'No user alerts. Create one under the User Pilot tab.'
              }
            >
              <span className={`status-dot ${systemStatus.userAlertsArmed > 0 ? 'blue' : 'gray'}`} />
              Alerts {systemStatus.userAlertsArmed}
            </span>
            {systemStatus.userAlertsFired > 0 && (
              <span
                className="status-label"
                title={`${systemStatus.userAlertsFired} user alert${systemStatus.userAlertsFired === 1 ? '' : 's'} fired since last clear. Click User Pilot tab → History to review.`}
              >
                <span className="status-dot blue pulse" />
                Fired {systemStatus.userAlertsFired}
              </span>
            )}
            <span
              className="status-label"
              title={
                activeClockTimerCount > 0
                  ? `${activeClockTimerCount} clock timer${activeClockTimerCount === 1 ? '' : 's'} armed. Open User Pilot or Autopilot → ⏰ Timers to view or edit. Fires as toasts + browser notifications when due.`
                  : 'No clock timers armed. Add under User Pilot or Autopilot → ⏰ Timers.'
              }
            >
              <span className={`status-dot ${activeClockTimerCount > 0 ? 'blue' : 'gray'}`} />
              Timers {activeClockTimerCount}
            </span>
          </div>

          {/* ── Legend trigger ─────────────────────── */}
          <button
            className="status-legend-btn"
            onClick={() => setLegendOpen((v) => !v)}
            title="Show color legend — what every dot and pill means"
          >
            ?
          </button>
        </div>

        {/* ── Wallet Selector (manual trading target) ── */}
        <div className="header-wallet-selector">
          {/* Trading Wallet */}
          <div className={`header-wallet-card ${activeWalletType === 'trading' ? 'active' : ''}`}>
            <button
              className="header-wallet-card-btn"
              onClick={() => setActiveWalletType(activeWalletType === 'trading' ? null : 'trading')}
              title={activeWalletType === 'trading' ? 'Deselect Trading' : 'Use Trading wallet for manual swaps (server)'}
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
              title={activeWalletType === 'funding' ? 'Deselect Funding' : 'Use Funding wallet for manual swaps (server)'}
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
        {/* Rail 0.D — manual deploy trigger + live log */}
        <DeployButton />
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
      {/* top-left, under brand — never bottom-right; deploy must match for UI parity */}
      <MasterClock corner="top-left" />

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

              {/* Multi-timeframe price change */}
              {tokenMeta?.found && tokenMeta.priceChange && (
                <div className="info-section">
                  <div className="info-section-title">Price Change</div>
                  <div className="info-pct-row">
                    {(['m5', 'h1', 'h6', 'h24'] as const).map((tf) => {
                      const v = tokenMeta.priceChange?.[tf];
                      const label = { m5: '5m', h1: '1h', h6: '6h', h24: '24h' }[tf];
                      return (
                        <div key={tf} className="info-pct-cell">
                          <div className="info-pct-label">{label}</div>
                          <div className={`info-pct-value ${v == null ? 'muted' : v >= 0 ? 'green' : 'red'}`}>
                            {v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Liquidity & volume */}
              {tokenMeta?.found && (
                <div className="info-section">
                  <div className="info-section-title">Liquidity & Volume</div>
                  <div className="info-kv-grid">
                    <div className="info-kv"><span className="info-kv-label">Liquidity (total)</span><span className="info-kv-value">{fmtUsd(tokenMeta.liquidity?.usd)}</span></div>
                    <div className="info-kv"><span className="info-kv-label">Top pair liq</span><span className="info-kv-value">{fmtUsd(tokenMeta.liquidity?.primaryUsd)}</span></div>
                    <div className="info-kv"><span className="info-kv-label">24h Volume</span><span className="info-kv-value">{fmtUsd(tokenMeta.volume?.h24)}</span></div>
                    <div className="info-kv"><span className="info-kv-label">24h Txns</span><span className="info-kv-value">{tokenMeta.txns24h?.total.toLocaleString() ?? '—'}</span></div>
                    <div className="info-kv"><span className="info-kv-label">Buys / Sells</span><span className="info-kv-value"><span className="info-buys">{tokenMeta.txns24h?.buys ?? 0}</span> / <span className="info-sells">{tokenMeta.txns24h?.sells ?? 0}</span></span></div>
                    <div className="info-kv"><span className="info-kv-label">Market Cap</span><span className="info-kv-value">{fmtUsd(tokenMeta.marketCap)}</span></div>
                    <div className="info-kv"><span className="info-kv-label">FDV</span><span className="info-kv-value">{fmtUsd(tokenMeta.fdv)}</span></div>
                    <div className="info-kv"><span className="info-kv-label">Pairs</span><span className="info-kv-value">{tokenMeta.pairCount ?? 0}</span></div>
                  </div>
                </div>
              )}

              {tokenMetaLoading && !tokenMeta && (
                <div className="info-section info-meta-loading">Loading market data…</div>
              )}
              {tokenMeta && !tokenMeta.found && (
                <div className="info-section info-meta-empty">No DexScreener data for this token (may be pre-launch or devnet-only).</div>
              )}

              <div className="info-sources">
                <div className="info-source-row">
                  <span className="info-source-label">Price Source</span>
                  <span className="info-source-value">Jupiter Price API</span>
                </div>
                <div className="info-source-row">
                  <span className="info-source-label">Market Data</span>
                  <span className="info-source-value">DexScreener{tokenMeta?.topDex ? ` · top: ${tokenMeta.topDex}` : ''}</span>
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
              <AddTokenForm
                onAdded={async (item) => {
                  await reloadWatchlist();
                  setActiveMint(item.token_mint);
                  addLog('system', `Added ${item.symbol} to watchlist`);
                }}
                existingMints={[
                  ...KNOWN_TOKENS.map((t) => t.mint),
                  ...watchlist.map((w) => w.token_mint),
                ]}
              />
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
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteToken(w.token_mint, w.symbol);
                        }}
                        title={`Remove ${w.symbol} from watchlist`}
                        aria-label={`Remove ${w.symbol}`}
                        style={{
                          marginLeft: 6,
                          background: 'transparent',
                          border: '1px solid rgba(248,113,113,0.35)',
                          color: '#f87171',
                          borderRadius: 4,
                          padding: '0 6px',
                          fontSize: 11,
                          lineHeight: '16px',
                          cursor: 'pointer',
                        }}
                      >
                        ×
                      </button>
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
              apRunLogs={apRunLogs}
              onClearApRunLogs={() => setApRunLogs([])}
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

