'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { findToken, shortMint, SOL_MINT } from '@/lib/tokens';
import { useTokenRegistry } from '@/lib/use-token-registry';
import { authHeaders } from '@/lib/auth-headers';
import { formatLaunchpadRuleFullLine, resolveRuleUnits } from '@/lib/ruleLabels';
import { solscanTx } from '@/lib/solscan';
import { showToast } from '@/lib/toast';
import type { SettingsData } from '@/components/SettingsPanel';
import type { Rule } from '@/types/trading';
import ClockTimers from '@/components/ClockTimers';
import { useClockTimers } from '@/lib/clock-timers';
import { useMasterClock, formatCompactDuration } from '@/lib/master-clock';
import {
  clampSlippageBps,
  resolveEffectiveSlippageBps,
  resolvePriorityFeeLamportsForRequest,
} from '@/lib/execution-limits';

const SequenceSimulator = dynamic(() => import('./SequenceSimulator'), { ssr: false });

/* ─── Inline Tooltip ─────────────────────────────── */
function Tip({ text }: { text: string }) {
  return <span className="setting-tip" title={text}>ⓘ</span>;
}

/** Live USD (+ SOL equivalent) for a mint — uses the same `prices` map as the chart stream. */
function LiveTokenHint({
  mint,
  prices,
  variant = 'full',
}: {
  mint: string;
  prices: Record<string, { price: number; change24h: number }>;
  variant?: 'full' | 'compact';
}) {
  if (!mint) return null;
  const usd = prices[mint]?.price;
  const solUsd = prices[SOL_MINT]?.price;
  if (usd == null || !Number.isFinite(usd) || usd <= 0) {
    if (variant === 'compact') {
      return <span className="slot-live-pill slot-live-miss" title="Waiting for live quote">·</span>;
    }
    return (
      <span className="sr-live-hint sr-live-miss" title="Waiting for live quote (price stream)">· live —</span>
    );
  }
  const solEq = solUsd && solUsd > 0 ? usd / solUsd : null;
  const usdStr = usd < 0.01 ? usd.toFixed(6) : usd.toFixed(4);
  const tip = solEq != null
    ? `$${usdStr} USD · ≈ ${solEq.toFixed(4)} SOL (at live SOL $${solUsd!.toFixed(2)})`
    : `$${usdStr} USD`;
  if (variant === 'compact') {
    return (
      <span className="slot-live-pill" title={tip}>${usdStr}</span>
    );
  }
  return (
    <span className="sr-live-hint" title={tip}>
      · live ${usdStr} USD
      {solEq != null && <span> · ≈{solEq.toFixed(4)} SOL</span>}
    </span>
  );
}

/** Plain-English result for Safety → “Signing check” (API still returns the same JSON for tools). */
function SigningCheckSimple({ data }: { data: Record<string, unknown> | null }) {
  if (!data) return null;
  if (data.error) {
    return (
      <p className="signing-check-err" style={{ marginTop: 12, fontSize: 13, color: 'var(--error, #e55)' }}>
        Check failed: {String(data.error)}
        {data.hint != null && <span> — {String(data.hint)}</span>}
      </p>
    );
  }
  const ok = data.preflightOk === true;
  const halted = data.tradingHalted === true;
  const cb = data.circuit_breaker_tripped === true;
  const w = data.wallet as { tradingKeyConfigured?: boolean; tradingSol?: number | null; ok?: boolean } | undefined;
  const remote = data.proxied === true || data.source === 'teo-ops-console';
  return (
    <div className="signing-check-simple" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.45 }}>
      <p style={{ fontWeight: 600, color: ok ? 'var(--accent-green, #0c6)' : 'var(--error, #e55)' }}>
        {ok
          ? '✓ LIVE signing OK (kill / breaker off).'
          : '✗ LIVE signing not available from this check.'}
      </p>
      {remote && data.teoBase != null && String(data.teoBase).length > 0 && (
        <p style={{ fontSize: 12, opacity: 0.85, marginTop: 4 }}>From <code>{String(data.teoBase)}</code></p>
      )}
      <ul style={{ margin: '8px 0 0', paddingLeft: 18, opacity: 0.9 }}>
        <li>Kill switch: {halted ? 'on' : 'off'}</li>
        <li>Circuit breaker: {cb ? 'tripped' : 'ok'}</li>
        <li>
          Key on this server: {w?.tradingKeyConfigured ? 'yes' : 'no'}
          {w?.tradingSol != null && ` · ≈${Number(w.tradingSol).toFixed(4)} SOL`}
        </li>
      </ul>
      <details style={{ marginTop: 10, fontSize: 11, opacity: 0.75 }}>
        <summary style={{ cursor: 'pointer' }}>Technical details</summary>
        <pre
          style={{
            marginTop: 8,
            padding: 10,
            background: 'var(--bg-muted, #1a1a1f)',
            borderRadius: 6,
            overflow: 'auto',
            maxHeight: 160,
            fontSize: 10,
          }}
        >
          {JSON.stringify(data, null, 2)}
        </pre>
      </details>
    </div>
  );
}

export interface BotLogEntry {
  id: number;
  ts: number;
  level: 'info' | 'warn' | 'error' | 'trade' | 'system';
  source: string;
  message: string;
  strategyId?: number;
}

/** Autopilot-only run log (separate from global Event log / generic bot log). */
export interface ApRunLogEntry {
  id: number;
  ts: number;
  level: string;
  source: string;
  message: string;
  detail?: Record<string, unknown>;
}

/* ─── Strategy Slot ──────────────────────────────── */

export interface StrategySlot {
  id: number;
  name: string;
  token_mint: string;
  armed: boolean;
  enabled: boolean;           // master on/off for this strategy slot
  wallet_address: string; // locked wallet (empty = default trading wallet)
  denomination: 'SOL' | 'USD'; // SOL = amounts in SOL, USD = amounts in USD (converted at execution)
  rules: StrategyRule[];
  inter_actions: InterRuleAction[]; // swap actions between rules
  seq_mode: 'parallel' | 'sequential'; // parallel = all rules fire independently, sequential = top→bottom in order
  ladder: LadderStep[];       // sequential price ladder
  ladder_mode: 'off' | 'once' | 'loop'; // off = use rules, once = run ladder once, loop = repeat
  ladder_active_step: number; // index of current step (0-based, -1 = not started)
  locked: boolean;            // locked = no edits allowed, must unlock to modify
  locked_network?: 'devnet' | 'mainnet'; // snapshot of network mode when strategy was armed
  /** GO timestamp (ms). null/undefined = clock not running. Set by per-strategy GO button; cleared on STOP/disarm/reset. Session-only — not persisted to Supabase. */
  started_at?: number;
  config: StrategyConfig;
}

export interface StrategyRule {
  id: string;
  trigger: 'price_above' | 'price_below' | 'immediate'; // immediate = swap/send (no price trigger)
  action: 'swap' | 'send' | 'trip_circuit' | 'trip_kill'; // trip_* = fire Safety tab actions when trigger hits
  value: string;
  amount_sol: string;
  enabled: boolean;
  locked: boolean;        // per-rule lock — must be ON + locked to fire
  status: 'pending' | 'active' | 'filled' | 'confirmed'; // confirmed = tx landed on-chain
  fired_at?: number;     // timestamp of last fill
  /** When this rule first became eligible to fire in current run (set by evaluator on first tick after strategy GO). Used for per-rule stopwatch. */
  evaluation_started_at?: number;
  tx_signature?: string; // on-chain signature once confirmed
  // Per-rule denomination & token
  denomination: 'SOL' | 'USD' | 'token'; // what the amount is denominated in
  trade_token: string;   // mint of token to SWAP FROM (empty = strategy default)
  swap_to: string;       // mint of token to SWAP TO (empty = hold as-is)
  target_token: string;  // mint of token being price-monitored (for price_above/price_below triggers)
  amount_mode: 'spend' | 'receive'; // spend = amount is in FROM token, receive = amount is in TO token
  amount_source: 'fixed' | 'prev_output'; // fixed = manual entry, prev_output = use output from previous filled rule
  filled_output?: string; // outAmount from filled trade (smallest units) — set by evaluator on fill
  // Per-rule wallet selection
  wallet_from: string;   // wallet to execute FROM (empty = strategy default wallet)
  wallet_to: string;     // wallet to SEND TO (for send action — address or 'funding'/'cold')
  // Dependency on previous rule (fork logic)
  dependency: 'none' | 'prev_filled' | 'prev_not_filled' | 'any_above_filled' | 'all_above_filled'; // fork logic: fire if previous filled, fire if previous did NOT fill, fire if any above filled, fire only if ALL above filled
  // Execution tuning
  slippage_bps: number;  // per-rule slippage tolerance in basis points (0 = use strategy default)
  // Rule classification
  rule_type: 'user' | 'autopilot'; // who created it
  // Alert / ping system for User Pilot mode
  alert_mode: 'linear' | 'continuous'; // linear = fire max times then stop forever; continuous = re-arm on price cross-back
  alert_max_fires: number;  // max pings per alert event (1-3, default 2)
  alert_cooldown_ms: number; // ms between pings (default 10000 = 10s)
  alert_fire_count: number;  // runtime: how many times fired in current event
  alert_event_count: number; // runtime: total crossing events (continuous mode)
  // Per-rule user notification
  notify_user: boolean;      // send toast/push notification when this rule fires, fills, or confirms
  // Independent trigger lock — lock the watched token + price before locking the whole rule
  target_locked: boolean;    // lock the price trigger settings (token, direction, price) independently
  // Independent quote token lock — lock FROM/TO token pair before locking the whole rule
  tokens_locked: boolean;    // lock the FROM/TO token pair (trade_token + swap_to) independently
  /** Lock spend/receive/prev-output amount mode and fixed amount — third gate before full rule lock */
  amount_locked: boolean;
  // Chain swap grouping — rules with the same chain_group ID form one "Chain Swap" unit
  chain_group?: string;      // shared ID linking paired rules (e.g., USDC→SOL + SOL→USDC)
  chain_leg?: 'A' | 'B';    // which leg of the chain this rule is (A = first, B = return)
}

/** Swap action inserted between rules — converts holdings between trades */
export interface InterRuleAction {
  id: string;
  after_rule_id: string; // fires after this rule completes
  action_type: 'swap';
  from_token: string;    // mint to swap FROM
  to_token: string;      // mint to swap TO
  amount: string;        // amount or 'all'
  amount_type: 'fixed' | 'percent' | 'all';
  enabled: boolean;
  condition: 'always' | 'if_previous_fired' | 'every_n_trades';
  every_n?: number;      // for every_n_trades pattern
}

/** A single step in a price ladder (sequential buy/sell at exact prices) */
export interface LadderStep {
  id: string;
  action: 'buy' | 'sell';
  price: string;       // trigger price in USD
  amount_sol: string;   // how much SOL to trade
  status: 'pending' | 'active' | 'filled' | 'skipped';
}

interface StrategyConfig {
  slippage_bps: number;
  max_trade_sol: number;
  max_positions: number;
  stop_loss_pct: number;
  take_profit_pct: number;
  trailing_stop_pct: number;
  dca_enabled: boolean;
  dca_interval_min: number;
  dca_amount_sol: number;
  priority_fee_lamports: number;  // 0 = auto; else max lamports for Jupiter tx priority (capped by global)
  adaptive_poll: boolean;         // speed up SSE polling when price nears a trigger threshold
  confirm_before_trade: boolean;  // re-check price after trigger fires, before submitting tx
  /**
   * Opt-in escape hatch. When true AND the strategy is armed + locked + GO'd,
   * this strategy's `max_trade_sol` / `slippage_bps` / `priority_fee_lamports`
   * REPLACE the global Settings ceilings instead of being clamped down to them.
   * This is how an operator legitimately runs e.g. a 1 SOL send from a strategy
   * while the global cap stays at 0.1 SOL for everything else. The active
   * override is surfaced as a yellow chip on the TRADING IN MOTION banner so
   * it is impossible to forget about.
   */
  override_global_caps?: boolean;
}

const DEFAULT_CONFIG: StrategyConfig = {
  slippage_bps: 10,
  max_trade_sol: 0.1,
  max_positions: 2,
  stop_loss_pct: 0,
  take_profit_pct: 0,
  trailing_stop_pct: 0,
  dca_enabled: false,
  dca_interval_min: 5,
  dca_amount_sol: 0.01,
  priority_fee_lamports: 0,
  adaptive_poll: true,
  confirm_before_trade: true,
};

const EMPTY_STRATEGY = (id: number): StrategySlot => ({
  id,
  name: `Strategy ${id}`,
  token_mint: '',
  armed: false,
  enabled: true,
  wallet_address: '',
  denomination: 'SOL',
  rules: [],
  inter_actions: [],
  seq_mode: 'sequential',
  ladder: [],
  ladder_mode: 'off',
  ladder_active_step: -1,
  locked: false,
  config: { ...DEFAULT_CONFIG },
});

const MAX_SLOTS = 5;

/* ─── Swap Math Preview ──────────────────────────── */

/** Stablecoin mints — always treated as $1.00 per unit in swap estimation */
const STABLE_MINTS = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',  // USDT
]);

/** Wrapped SOL mint — price of SOL is the reference rail for SOL-equivalent display */
const SOL_MINT_LOCAL = 'So11111111111111111111111111111111111111112';

interface SwapEstimate {
  in_amount: number;    // input amount (from field or prev rule output)
  out_amount: number;   // estimated output at trigger price
  in_sym: string;
  out_sym: string;
  trigger_price: number;
  live_price: number;   // current live price of the watch token
  live_out: number;     // estimated output at live (non-trigger) price
  has_trigger: boolean; // trigger price is set and non-zero
  has_live: boolean;    // live prices available for both tokens
  // Dual denomination (always computed at trigger price when available)
  out_usd: number;      // output value in USD
  out_sol: number;      // output value in SOL (0 if SOL price unknown)
  has_dual: boolean;    // both USD and SOL equivalents available
}

/** Format a token amount with smart precision based on magnitude and token type */
function fmtAmt(amount: number, symbol: string): string {
  if (!amount || amount <= 0) return '0';
  if (['USDC', 'USDT'].includes(symbol))
    return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (amount >= 1000) return amount.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (amount >= 1) return amount.toFixed(4);
  if (amount >= 0.001) return amount.toFixed(6);
  return amount.toExponential(3);
}

/**
 * Compute estimated swap output for a rule.
 *
 * Math: out = in × (from_usd / to_usd)
 *   - Stablecoins always $1.00
 *   - Watch token uses TRIGGER price (what the rule is set to fire at)
 *   - All other tokens use live price from SSE stream
 *   - prevEstOut: if set, overrides the amount field (chain-swap piping)
 */
function computeSwapEstimate(
  r: StrategyRule,
  prices: Record<string, { price: number; change24h: number }>,
  prevEstOut?: number,
): SwapEstimate | null {
  const fromMint = r.trade_token;
  const toMint = r.swap_to;
  const watchMint = r.target_token;
  if (!fromMint || !toMint) return null;

  const fromTok = findToken(fromMint);
  const toTok = findToken(toMint);
  if (!fromTok || !toTok) return null;

  const triggerPrice = parseFloat(r.value || '0');
  const liveWatchPrice = watchMint ? (prices[watchMint]?.price ?? 0) : 0;
  const amtMode = r.amount_mode ?? 'spend';

  // Input: use prev rule's estimated output when chaining, otherwise read field
  const inputAmt = r.amount_source === 'prev_output' && prevEstOut && prevEstOut > 0
    ? prevEstOut
    : parseFloat(r.amount_sol || '0');
  if (inputAmt <= 0) return null;

  // Resolve USD price for a token
  //  - Stable → $1.00
  //  - Watch token + useTrigger → trigger price
  //  - Anything else → live SSE price
  const usdP = (mint: string, useTrigger: boolean): number => {
    if (STABLE_MINTS.has(mint)) return 1.0;
    if (useTrigger && watchMint && mint === watchMint && triggerPrice > 0) return triggerPrice;
    return prices[mint]?.price ?? 0;
  };

  const fromP  = usdP(fromMint, true);
  const toP    = usdP(toMint, true);
  const fromPL = usdP(fromMint, false);
  const toPL   = usdP(toMint, false);

  if (fromP <= 0 || toP <= 0) return null;

  // spend: input fixed, compute output
  // receive: output fixed (desired), compute needed input
  const outAmt = amtMode === 'spend' ? inputAmt * fromP / toP : inputAmt;
  const inAmt  = amtMode === 'spend' ? inputAmt : inputAmt * toP / fromP;
  const liveOut = (fromPL > 0 && toPL > 0 && amtMode === 'spend')
    ? inAmt * fromPL / toPL : 0;

  // ── Dual-denomination display: USD + SOL equivalents of the OUTPUT ──
  // USD = out_amount × to_token_usd_price (toP)
  // SOL = USD / sol_usd_price  (live SOL price from the always-on SOL stream)
  const solPrice = prices[SOL_MINT_LOCAL]?.price ?? 0;
  const outUsd = outAmt * toP;
  const outSol = solPrice > 0 ? outUsd / solPrice : 0;
  const hasDual = outUsd > 0 && solPrice > 0;

  return {
    in_amount: inAmt,
    out_amount: outAmt,
    in_sym: fromTok.symbol,
    out_sym: toTok.symbol,
    trigger_price: triggerPrice,
    live_price: liveWatchPrice,
    live_out: liveOut,
    has_trigger: triggerPrice > 0,
    has_live: liveWatchPrice > 0 && fromPL > 0 && toPL > 0,
    out_usd: outUsd,
    out_sol: outSol,
    has_dual: hasDual,
  };
}

/* ─── Props ──────────────────────────────────────── */

interface Props {
  executionMode: string;
  dryRun: boolean;
  rules: Rule[];
  botLogs: BotLogEntry[];
  apRunLogs: ApRunLogEntry[];
  onClearApRunLogs: () => void;
  networkMode: 'devnet' | 'mainnet';
  settings: SettingsData;
  prices: Record<string, { price: number; change24h: number }>;
  walletBalances?: Record<string, number>; // wallet label → SOL balance (for readiness checks)
  onModeChange: (mode: string) => void;
  onDryRunToggle: () => void;
  onClearBotLogs: () => void;
  onSettingChange: (key: string, value: unknown) => void;
  onStrategiesChange?: (strategies: StrategySlot[]) => void;
}

type SubView = 'slots' | 'botlog' | 'aplog' | 'launchpad' | 'simulator' | 'timers' | 'safety';

const LEVEL_LABELS: Record<string, string> = {
  info: 'INFO', warn: 'WARN', error: 'ERR', trade: 'TRADE', system: 'SYS',
};
const LEVEL_CLASSES: Record<string, string> = {
  info: 'log-info', warn: 'log-warn', error: 'log-error', trade: 'log-trade', system: 'log-system',
};

/* ─── Component ──────────────────────────────────── */

export default function AutopilotPanel({
  executionMode, dryRun, rules, botLogs, apRunLogs, settings, prices, walletBalances,
  networkMode = 'devnet',
  onModeChange, onDryRunToggle, onClearBotLogs, onClearApRunLogs, onSettingChange, onStrategiesChange,
}: Props) {
  const [subView, setSubView] = useState<SubView>('slots');
  const [logFilter, setLogFilter] = useState<string>('all');
  const [preflight, setPreflight] = useState<Record<string, unknown> | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [vercelBaseCopied, setVercelBaseCopied] = useState<string | null>(null);
  const [vercelBaseErr, setVercelBaseErr] = useState<string | null>(null);
  const [launchpadPreflight, setLaunchpadPreflight] = useState<Record<string, unknown> | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const runPreflight = useCallback(async () => {
    setPreflightLoading(true);
    try {
      const res = await fetch(
        `/api/execution/preflight?network=${encodeURIComponent(networkMode)}`,
        { headers: authHeaders() },
      );
      const j = (await res.json()) as Record<string, unknown>;
      setPreflight(j);
    } catch (e) {
      setPreflight({ error: (e as Error).message });
    } finally {
      setPreflightLoading(false);
    }
  }, [networkMode]);

  /** Asks your trading machine’s copy of this app (same API). Set `TEO_OPS_CONSOLE_URL` + same `SITE_PIN` on both. */
  const runPreflightViaTeo = useCallback(async () => {
    setPreflightLoading(true);
    try {
      const res = await fetch(
        `/api/execution/preflight-via-teo?network=${encodeURIComponent(networkMode)}`,
        { headers: authHeaders() },
      );
      const j = (await res.json()) as Record<string, unknown>;
      setPreflight(j);
    } catch (e) {
      setPreflight({ error: (e as Error).message });
    } finally {
      setPreflightLoading(false);
    }
  }, [networkMode]);

  useEffect(() => {
    if (subView === 'safety') void runPreflight();
  }, [subView, runPreflight]);

  useEffect(() => {
    if (subView !== 'launchpad') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/execution/preflight?network=${encodeURIComponent(networkMode)}`,
          { headers: authHeaders() },
        );
        let j = (await res.json()) as Record<string, unknown>;
        // If this deploy can’t sign (e.g. cloud UI without keys), ask the trading host’s app when possible.
        if (!cancelled && j.preflightOk !== true) {
          const r2 = await fetch(
            `/api/execution/preflight-via-teo?network=${encodeURIComponent(networkMode)}`,
            { headers: authHeaders() },
          );
          if (!cancelled && r2.ok) {
            const t = (await r2.json()) as Record<string, unknown>;
            if (t.preflightOk === true) {
              j = { ...t, preflightSource: 'teo', localPreflight: j };
            } else {
              j = { ...j, teoPreflight: t, preflightSource: 'local' };
            }
          } else if (!cancelled && r2.status === 501) {
            j = { ...j, teoPreflightUnavailable: true, preflightSource: 'local' };
          } else if (!cancelled) {
            const errBody = (await r2.json().catch(() => ({}))) as Record<string, unknown>;
            j = { ...j, teoPreflightError: errBody.error ?? r2.status, preflightSource: 'local' };
          }
        } else if (!cancelled) {
          j = { ...j, preflightSource: 'local' };
        }
        if (!cancelled) setLaunchpadPreflight(j);
      } catch {
        if (!cancelled) setLaunchpadPreflight({ error: 'signing check failed' });
      }
    })();
    return () => { cancelled = true; };
  }, [subView, networkMode]);

  // Clock timers — shared store with User Pilot. Mounting the hook here
  // starts the 1-second fire driver as soon as the Autopilot panel is
  // rendered (bottom tab usually visible on load), so timers fire even
  // when the operator isn't sitting on the Timers sub-view.
  const { timers: clockTimers } = useClockTimers();
  const activeTimerCount = clockTimers.filter((t) => t.enabled).length;

  // Token registry — merged seed list + watchlist. All strategy and swap
  // dropdowns below iterate over this so any token the operator adds via
  // the sidebar Quick-Add immediately becomes tradable via bot rules.
  const allTokens = useTokenRegistry();

  // Strategy slots (persisted in localStorage)
  const [strategies, setStrategies] = useState<StrategySlot[]>(() => {
    if (typeof window === 'undefined') return [EMPTY_STRATEGY(1)];
    try {
      const saved = localStorage.getItem('knightrader_strategies');
      if (saved) {
        const parsed: StrategySlot[] = JSON.parse(saved);
        // Merge each loaded strategy with defaults to handle schema evolution
        return parsed.map((s) => ({
          ...EMPTY_STRATEGY(s.id ?? 1),
          ...s,
          config: { ...DEFAULT_CONFIG, ...(s.config ?? {}) },
          rules: Array.isArray(s.rules) ? s.rules.map((r: Partial<StrategyRule> & { id: string }) => {
            // Migrate old buy/sell actions → swap
            const oldAction = (r as { action?: string }).action;
            const migratedAction: 'swap' | 'send' | 'trip_circuit' | 'trip_kill' =
              oldAction === 'send' ? 'send'
                : oldAction === 'trip_circuit' ? 'trip_circuit'
                  : oldAction === 'trip_kill' ? 'trip_kill'
                    : 'swap';
            return {
            id: r.id,
            trigger: ((r.trigger as string) === 'pct_change_up' ? 'price_above' : (r.trigger as string) === 'pct_change_down' ? 'price_below' : r.trigger) ?? 'price_above',
            action: migratedAction,
            value: r.value ?? '',
            amount_sol: r.amount_sol ?? '',
            enabled: r.enabled ?? true,
            locked: r.locked ?? false,
            status: r.status ?? 'pending',
            fired_at: r.fired_at,
            denomination: r.denomination ?? 'SOL',
            trade_token: r.trade_token ?? '',
            swap_to: r.swap_to ?? '',
            target_token: r.target_token ?? r.trade_token ?? '',
            amount_mode: r.amount_mode ?? 'spend',
            wallet_from: r.wallet_from ?? '',
            wallet_to: r.wallet_to ?? '',
            dependency: r.dependency ?? 'none',
            slippage_bps: r.slippage_bps ?? 0,
            rule_type: r.rule_type ?? 'user',
            alert_mode: r.alert_mode ?? 'linear',
            alert_max_fires: r.alert_max_fires ?? 2,
            alert_cooldown_ms: r.alert_cooldown_ms ?? 10_000,
            alert_fire_count: r.alert_fire_count ?? 0,
            alert_event_count: r.alert_event_count ?? 0,
            notify_user: r.notify_user ?? false,
            target_locked: r.target_locked ?? false,
            tokens_locked: r.tokens_locked ?? false,
            amount_source: r.amount_source === 'prev_output' ? 'prev_output' : 'fixed',
            amount_locked: r.amount_locked ?? false,
            chain_group: r.chain_group,
            chain_leg: r.chain_leg,
          } as StrategyRule;
          }) : [],
          inter_actions: Array.isArray(s.inter_actions) ? s.inter_actions : [],
          ladder: Array.isArray(s.ladder) ? s.ladder : [],
          locked: s.locked ?? false,
        }));
      }
    } catch { /* ignore */ }
    return [EMPTY_STRATEGY(1)];
  });
  const [activeSlot, setActiveSlot] = useState<number>(1);
  const [slotSubTab, setSlotSubTab] = useState<'rules' | 'ladder' | 'config' | 'log'>('rules');
  const [confirmArm, setConfirmArm] = useState<{ id: number; action: 'arm' | 'disarm' } | null>(null);

  // Persist strategies
  useEffect(() => {
    try { localStorage.setItem('knightrader_strategies', JSON.stringify(strategies)); } catch { /* ignore */ }
    onStrategiesChange?.(strategies);
  }, [strategies, onStrategiesChange]);

  // Token-registry drift check: if a stored strategy references a mint we no longer
  // know about (token removed from KNOWN_TOKENS between sessions), warn once. The
  // rule engine will still try to fire it using a hard-coded 9-decimal fallback,
  // which sends 1000x the intended amount for 6-decimal tokens like USDC. Much
  // better to surface the drift immediately than let an armed trade misfire.
  const driftWarnedRef = useRef(false);
  useEffect(() => {
    if (driftWarnedRef.current) return;
    const unknownMints = new Set<string>();
    for (const s of strategies) {
      if (s.token_mint && !findToken(s.token_mint)) unknownMints.add(s.token_mint);
      for (const r of s.rules) {
        for (const m of [r.trade_token, r.swap_to, r.target_token]) {
          if (m && !findToken(m)) unknownMints.add(m);
        }
      }
    }
    if (unknownMints.size > 0) {
      driftWarnedRef.current = true;
      const list = Array.from(unknownMints).map((m) => m.slice(0, 8) + '…').join(', ');
      showToast(
        'warning',
        'Token registry drift detected',
        `${unknownMints.size} mint(s) not in registry: ${list}. Decimals will fall back to 9 — verify before arming.`,
      );
      // eslint-disable-next-line no-console
      console.warn('[AutopilotPanel] Token registry drift:', Array.from(unknownMints));
    }
  }, [strategies]);

  useEffect(() => {
    if (subView === 'botlog') bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [botLogs.length, subView]);

  const activeStrategy = strategies.find((s) => s.id === activeSlot) ?? strategies[0];

  // Pre-compute swap math estimates for every rule in the active strategy.
  // Rules are processed in order so Leg A's output becomes Leg B's input (chain piping).
  const swapEstimates: (SwapEstimate | null)[] = (() => {
    const out: (SwapEstimate | null)[] = [];
    let prevOut: number | undefined;
    for (const r of (activeStrategy?.rules ?? [])) {
      const est = r.action === 'swap'
        ? computeSwapEstimate(r, prices, prevOut)
        : null;
      out.push(est);
      // Pipe this rule's estimated output as next rule's potential input
      prevOut = est ? est.out_amount : undefined;
    }
    return out;
  })();

  const updateStrategy = useCallback((id: number, patch: Partial<StrategySlot>) => {
    setStrategies((prev) => prev.map((s) => s.id === id ? { ...s, ...patch } : s));
  }, []);

  const updateStrategyConfig = useCallback((id: number, key: keyof StrategyConfig, value: number | boolean) => {
    setStrategies((prev) => prev.map((s) => s.id === id ? { ...s, config: { ...s.config, [key]: value } } : s));
  }, []);

  const addSlot = useCallback(() => {
    if (strategies.length >= MAX_SLOTS) return;
    const nextId = Math.max(...strategies.map((s) => s.id)) + 1;
    setStrategies((prev) => [...prev, EMPTY_STRATEGY(nextId)]);
    setActiveSlot(nextId);
  }, [strategies]);

  const removeSlot = useCallback((id: number) => {
    if (strategies.length <= 1) return;
    setStrategies((prev) => prev.filter((s) => s.id !== id));
    if (activeSlot === id) setActiveSlot(strategies[0].id === id ? strategies[1]?.id ?? 1 : strategies[0].id);
  }, [strategies, activeSlot]);

  const addRule = useCallback((stratId: number, actionType: 'swap' | 'send' | 'trip_circuit' | 'trip_kill' = 'swap') => {
    const strat = strategies.find((s) => s.id === stratId);
    const isTrip = actionType === 'trip_circuit' || actionType === 'trip_kill';
    const newRule: StrategyRule = {
      id: `sr-${Date.now()}`,
      trigger: actionType === 'send' ? 'immediate' : isTrip ? 'price_below' : 'price_below',
      action: actionType,
      value: '',
      amount_sol: '0.05',
      enabled: false,
      locked: false,
      status: 'pending',
      denomination: 'SOL',
      trade_token: actionType === 'swap' ? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' : '', // USDC default for swaps
      swap_to: actionType === 'swap' ? 'So11111111111111111111111111111111111111112' : '', // SOL default
      target_token: isTrip || actionType === 'swap' ? 'So11111111111111111111111111111111111111112' : '', // watch SOL (or set for trip)
      amount_mode: 'spend',
      amount_source: 'fixed',
      wallet_from: '',
      wallet_to: '',
      dependency: strat && strat.rules.length > 0 ? 'prev_filled' : 'none',
      slippage_bps: 0,
      rule_type: 'user',
      alert_mode: 'linear',
      alert_max_fires: 2,
      alert_cooldown_ms: 10_000,
      alert_fire_count: 0,
      alert_event_count: 0,
      notify_user: false,
      target_locked: false,
      tokens_locked: false,
      amount_locked: false,
    };
    setStrategies((prev) => prev.map((s) => s.id === stratId ? { ...s, rules: [...s.rules, newRule] } : s));
  }, [strategies]);

  /** Insert a rule AFTER a specific index in the sequence */
  const insertRuleAt = useCallback((stratId: number, afterIdx: number, actionType: 'swap' | 'send' | 'trip_circuit' | 'trip_kill' = 'swap') => {
    const isTrip = actionType === 'trip_circuit' || actionType === 'trip_kill';
    const newRule: StrategyRule = {
      id: `sr-${Date.now()}`,
      trigger: actionType === 'send' ? 'immediate' : isTrip ? 'price_below' : 'price_below',
      action: actionType,
      value: '',
      amount_sol: '0.05',
      enabled: false,
      locked: false,
      status: 'pending',
      denomination: 'SOL',
      trade_token: actionType === 'swap' ? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' : '',
      swap_to: actionType === 'swap' ? 'So11111111111111111111111111111111111111112' : '',
      target_token: isTrip || actionType === 'swap' ? 'So11111111111111111111111111111111111111112' : '',
      amount_mode: 'spend',
      amount_source: 'fixed',
      wallet_from: '',
      wallet_to: '',
      dependency: 'prev_filled',
      slippage_bps: 0,
      rule_type: 'user',
      alert_mode: 'linear',
      alert_max_fires: 2,
      alert_cooldown_ms: 10_000,
      alert_fire_count: 0,
      alert_event_count: 0,
      notify_user: false,
      target_locked: false,
      tokens_locked: false,
      amount_locked: false,
    };
    setStrategies((prev) => prev.map((s) => {
      if (s.id !== stratId) return s;
      const next = [...s.rules];
      next.splice(afterIdx + 1, 0, newRule);
      return { ...s, rules: next };
    }));
  }, []);

  /** Add a CHAIN SWAP — a paired unit: Leg A (FROM→TO) + Leg B (TO→FROM with prev_output) */
  const addChainSwap = useCallback((stratId: number) => {
    const strat = strategies.find((s) => s.id === stratId);
    const chainId = `chain-${Date.now()}`;
    const baseRule: Omit<StrategyRule, 'id' | 'trigger' | 'value' | 'trade_token' | 'swap_to' | 'target_token' | 'dependency' | 'amount_source' | 'chain_group' | 'chain_leg'> = {
      action: 'swap',
      amount_sol: '0.05',
      enabled: false,
      locked: false,
      status: 'pending',
      denomination: 'SOL',
      amount_mode: 'spend',
      wallet_from: '',
      wallet_to: '',
      slippage_bps: 0,
      rule_type: 'user',
      alert_mode: 'linear',
      alert_max_fires: 2,
      alert_cooldown_ms: 10_000,
      alert_fire_count: 0,
      alert_event_count: 0,
      notify_user: false,
      target_locked: false,
      tokens_locked: false,
      amount_locked: false,
    };
    // Leg A: USDC → SOL (buy), trigger: price_below
    const legA: StrategyRule = {
      ...baseRule,
      id: `sr-${Date.now()}-a`,
      trigger: 'price_below',
      value: '',
      trade_token: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
      swap_to: 'So11111111111111111111111111111111111111112',         // SOL
      target_token: 'So11111111111111111111111111111111111111112',     // watch SOL price
      dependency: strat && strat.rules.length > 0 ? 'prev_filled' : 'none',
      amount_source: 'fixed',
      chain_group: chainId,
      chain_leg: 'A',
    };
    // Leg B: SOL → USDC (sell), trigger: price_above, chains from Leg A output
    const legB: StrategyRule = {
      ...baseRule,
      id: `sr-${Date.now()}-b`,
      trigger: 'price_above',
      value: '',
      trade_token: 'So11111111111111111111111111111111111111112',       // SOL
      swap_to: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',       // USDC
      target_token: 'So11111111111111111111111111111111111111112',       // watch SOL price
      dependency: 'prev_filled',
      amount_source: 'prev_output',
      amount_sol: '',
      amount_locked: false,
      chain_group: chainId,
      chain_leg: 'B',
    };
    setStrategies((prev) => prev.map((s) => s.id === stratId ? { ...s, rules: [...s.rules, legA, legB] } : s));
  }, [strategies]);

  const updateRule = useCallback((stratId: number, ruleId: string, patch: Partial<StrategyRule>) => {
    const gSlip = Number(settings.slippage_bps) || 50;
    let p = { ...patch };
    if (typeof patch.slippage_bps === 'number' && patch.slippage_bps > 0) {
      p.slippage_bps = Math.min(clampSlippageBps(patch.slippage_bps), gSlip);
    }
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, rules: s.rules.map((r) => r.id === ruleId ? { ...r, ...p } : r) }
      : s
    ));
  }, [settings]);

  const deleteRule = useCallback((stratId: number, ruleId: string) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, rules: s.rules.filter((r) => r.id !== ruleId) }
      : s
    ));
  }, []);

  const moveRule = useCallback((stratId: number, ruleId: string, dir: 'up' | 'down') => {
    setStrategies((prev) => prev.map((s) => {
      if (s.id !== stratId) return s;
      const idx = s.rules.findIndex((r) => r.id === ruleId);
      if (idx < 0) return s;
      const target = dir === 'up' ? idx - 1 : idx + 1;
      if (target < 0 || target >= s.rules.length) return s;
      const next = [...s.rules];
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...s, rules: next };
    }));
  }, []);

  const resetRules = useCallback((stratId: number) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, started_at: undefined, rules: s.rules.map((r) => ({ ...r, status: 'pending' as const, fired_at: undefined, evaluation_started_at: undefined, filled_output: undefined })) }
      : s
    ));
  }, []);

  /* ─── Per-strategy GO / STOP (the starter pistol) ────────────────── */
  /** Click GO when armed + locked + TRADE mode — sets started_at and the
   *  firing engine begins evaluating this strategy's rules on the next tick.
   *  Without started_at, page.tsx skips the strategy even in autopilot mode. */
  const startStrategy = useCallback((stratId: number) => {
    const ts = Date.now();
    setStrategies((prev) => prev.map((s) => s.id === stratId ? { ...s, started_at: ts } : s));
  }, []);
  /** STOP — clears started_at and resets per-rule clocks. Does not unlock or disarm. */
  const stopStrategy = useCallback((stratId: number) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, started_at: undefined, rules: s.rules.map((r) => ({ ...r, evaluation_started_at: undefined })) }
      : s
    ));
  }, []);

  /* ─── Inter-Rule Action CRUD ───────────────── */
  const addInterAction = useCallback((stratId: number, afterRuleId: string) => {
    const ia: InterRuleAction = {
      id: `ia-${Date.now()}`,
      after_rule_id: afterRuleId,
      action_type: 'swap',
      from_token: 'So11111111111111111111111111111111111111112', // SOL default
      to_token: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC default
      amount: '',
      amount_type: 'all',
      enabled: true,
      condition: 'if_previous_fired',
    };
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, inter_actions: [...s.inter_actions, ia] }
      : s
    ));
  }, []);

  const updateInterAction = useCallback((stratId: number, iaId: string, patch: Partial<InterRuleAction>) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, inter_actions: s.inter_actions.map((ia) => ia.id === iaId ? { ...ia, ...patch } : ia) }
      : s
    ));
  }, []);

  const deleteInterAction = useCallback((stratId: number, iaId: string) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, inter_actions: s.inter_actions.filter((ia) => ia.id !== iaId) }
      : s
    ));
  }, []);

  /* ─── Strategy Lock ────────────────────────── */
  const [lockError, setLockError] = useState<string | null>(null);
  const toggleLock = useCallback((stratId: number) => {
    setStrategies((prev) => prev.map((s) => {
      if (s.id !== stratId) return s;
      // Unlocking is always allowed \u2014 also clears the run clock so the user can't
      // resume a half-edited strategy without explicitly re-locking and hitting GO.
      if (s.locked) return { ...s, locked: false, started_at: undefined };
      // Locking requires progressive validation
      const enabledRules = s.rules.filter((r) => r.enabled);
      if (enabledRules.length === 0) {
        setLockError('No enabled rules — add and enable at least one rule');
        return s;
      }
      const unlockedTokens = enabledRules.filter((r) => r.action === 'swap' && !r.tokens_locked);
      if (unlockedTokens.length > 0) {
        setLockError(`${unlockedTokens.length} rule(s) have unlocked quote tokens 🪙🔓 — lock all token pairs first`);
        return s;
      }
      const unlockedAmounts = enabledRules.filter((r) => r.action === 'swap' && !r.amount_locked);
      if (unlockedAmounts.length > 0) {
        setLockError(`${unlockedAmounts.length} rule(s) have unlocked amount / prev-output ⚖️🔓 — lock the spend row on each swap first`);
        return s;
      }
      const unlockedTriggers = enabledRules.filter((r) => r.trigger !== 'immediate' && !r.target_locked);
      if (unlockedTriggers.length > 0) {
        setLockError(`${unlockedTriggers.length} rule(s) have unlocked triggers 🎯🔓 — lock all price triggers first`);
        return s;
      }
      const unlockedRules = enabledRules.filter((r) => !r.locked);
      if (unlockedRules.length > 0) {
        setLockError(`${unlockedRules.length} rule(s) are unlocked 🔓 — lock all enabled rules first`);
        return s;
      }
      const incomplete = enabledRules.filter((r) => {
        if (r.action === 'swap' && (!r.trade_token || !r.swap_to)) return true;
        if (r.action === 'send' && (!r.trade_token || !r.wallet_to)) return true;
        if (r.action === 'swap' && r.trigger !== 'immediate' && !r.value) return true;
        if ((r.action === 'trip_circuit' || r.action === 'trip_kill') && r.trigger !== 'immediate' && !r.value) return true;
        return false;
      });
      if (incomplete.length > 0) {
        setLockError(`${incomplete.length} rule(s) have incomplete config — fill in all fields`);
        return s;
      }
      setLockError(null);
      return { ...s, locked: true };
    }));
  }, []);

  // Auto-clear lock error after 5 seconds
  useEffect(() => {
    if (!lockError) return;
    const t = setTimeout(() => setLockError(null), 5000);
    return () => clearTimeout(t);
  }, [lockError]);

  /* ─── Ladder CRUD ──────────────────────────── */
  const addLadderStep = useCallback((stratId: number) => {
    const step: LadderStep = {
      id: `ls-${Date.now()}`,
      action: 'buy',
      price: '',
      amount_sol: '0.05',
      status: 'pending',
    };
    setStrategies((prev) => prev.map((s) => s.id === stratId ? { ...s, ladder: [...s.ladder, step] } : s));
  }, []);

  const updateLadderStep = useCallback((stratId: number, stepId: string, patch: Partial<LadderStep>) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, ladder: s.ladder.map((st) => st.id === stepId ? { ...st, ...patch } : st) }
      : s
    ));
  }, []);

  const deleteLadderStep = useCallback((stratId: number, stepId: string) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, ladder: s.ladder.filter((st) => st.id !== stepId) }
      : s
    ));
  }, []);

  const moveLadderStep = useCallback((stratId: number, stepId: string, dir: 'up' | 'down') => {
    setStrategies((prev) => prev.map((s) => {
      if (s.id !== stratId) return s;
      const idx = s.ladder.findIndex((st) => st.id === stepId);
      if (idx < 0) return s;
      const target = dir === 'up' ? idx - 1 : idx + 1;
      if (target < 0 || target >= s.ladder.length) return s;
      const next = [...s.ladder];
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...s, ladder: next };
    }));
  }, []);

  const setLadderMode = useCallback((stratId: number, mode: StrategySlot['ladder_mode']) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId ? { ...s, ladder_mode: mode } : s));
  }, []);

  const resetLadder = useCallback((stratId: number) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, ladder_active_step: -1, ladder: s.ladder.map((st) => ({ ...st, status: 'pending' as const })) }
      : s
    ));
  }, []);

  // Status — reflects ACTUAL operational state, not just the global
  // execution_mode setting (which was misleading: it said "OBSERVING" even
  // when the user had paper trading running with notifications enabled).
  // Source of truth: (a) any armed+locked strategies? (b) any rules in those
  // strategies set to notify? (c) is dry_run on?
  const armedLockedStrategies = strategies.filter(
    (s) => s.armed && s.enabled && s.rules.some((r) => r.enabled && r.locked),
  );
  // Notify-only count is shown elsewhere; firing-state pill below replaces the legacy
  // statusLabel/statusClass derivation that used to power a small badge in the header.

  const errorCount = botLogs.filter((e) => e.level === 'error').length;
  const tradeCount = botLogs.filter((e) => e.level === 'trade').length;
  const armedCount = strategies.filter((s) => s.armed && s.enabled && s.rules.some((r) => r.enabled && r.locked)).length;
  const filteredLogs = logFilter === 'all' ? botLogs : botLogs.filter((e) => e.level === logFilter);

  const activeTokenInfo = activeStrategy.token_mint ? findToken(activeStrategy.token_mint) : null;
  const isWatchBucket = executionMode === 'observe' || executionMode === 'alert';

  // Master-clock subscription — 1 Hz tick from the same source as the LCD widget,
  // so per-strategy / per-rule stopwatches stay in lockstep with everything else.
  const masterClock = useMasterClock();
  const nowTick = masterClock.local.getTime();

  /* ── Firing-state mirror (read-only) ──────────────────────────────────
     The user's mental model wants ONE pill to tell them what's actually
     happening, not three buttons they might fat-finger. We derive this
     from the same fields the firing engine in page.tsx already checks. */
  const runningStrategies = strategies.filter((s) => s.armed && s.enabled && s.started_at != null);
  const recentFireWindowMs = 10_000; // a rule fired in the last 10 s = "actively trading"
  const lastFireAcrossAll = strategies.reduce<number>((acc, s) => {
    for (const r of s.rules) {
      if (r.fired_at && r.fired_at > acc) return r.fired_at;
    }
    return acc;
  }, 0);
  const isActivelyTrading = lastFireAcrossAll > 0 && (nowTick - lastFireAcrossAll) < recentFireWindowMs;
  const isHalted = !!settings.trading_halted || !!settings.circuit_breaker_tripped;
  // Yellow-warning state: an error log was recorded in the last 30 s while a
  // strategy clock is running. Catches "trading is on but something in the
  // sequence is unhappy" (RPC errors, Jupiter quote failures, balance gaps).
  const recentErrorWindowMs = 30_000;
  const hasRecentErrorLog = botLogs.some((e) => e.level === 'error' && (nowTick - e.ts) < recentErrorWindowMs);
  const isWarning = (runningStrategies.length > 0) && hasRecentErrorLog;
  type FiringState = 'halted' | 'warning' | 'trading' | 'running' | 'armed' | 'idle';
  const firingState: FiringState =
    isHalted ? 'halted' :
    isWarning ? 'warning' :
    isActivelyTrading ? 'trading' :
    runningStrategies.length > 0 ? 'running' :
    armedCount > 0 ? 'armed' :
    'idle';
  const firingPillLabel =
    firingState === 'halted' ? 'HALTED' :
    firingState === 'warning' ? `LIVE · ATTN · ${dryRun ? 'SIM' : 'LIVE'}` :
    firingState === 'trading' ? `TRADING · ${dryRun ? 'SIM' : 'LIVE'}` :
    firingState === 'running' ? `LIVE · waiting · ${dryRun ? 'SIM' : 'LIVE'}` :
    firingState === 'armed' ? `ARMED · need FIRE · ${armedCount}` :
    'OFF';
  const firingPillTitle =
    firingState === 'halted' ? 'Kill switch or circuit breaker is ON. Clear the red banner at the top.' :
    firingState === 'warning' ? 'Trading is live but an error was recorded in the last 30 s — open the Logs tab.' :
    firingState === 'trading' ? `A rule fired in the last 10 s. ${runningStrategies.length} strategy clock(s) running.` :
    firingState === 'running' ? `${runningStrategies.length} strategy clock(s) running but no rules firing yet — engine is waiting for triggers.` :
    firingState === 'armed' ? `${armedCount} strategy(ies) armed but no clock started. Open Launchpad and click ▶ FIRE.` :
    'No strategies armed. Edit + lock rules in Strategies, then ARM in Launchpad.';

  // Per-active-strategy clock state — used by the Strategies-subtab identity
  // bar to show a compact RUNNING mirror or a "FIRE in Launchpad" redirect.
  // The actual FIRE / STOP button lives on each Launchpad card and computes
  // its own goReady inline.
  const goRunning = !!activeStrategy?.started_at;
  const goReason = !activeStrategy ? ''
    : !activeStrategy.locked ? 'Lock the strategy first'
    : !activeStrategy.armed ? 'Arm the strategy in Launchpad first'
    : !activeStrategy.rules.some((r) => r.enabled && r.locked) ? 'No armed rules (ON + LOCK at least one)'
    : 'Ready — open Launchpad and click FIRE';

  return (
    <div className="autopilot-panel">
      {/* ── Header: Status + Mode Controls ── */}
      <div className="autopilot-header">
        <div className="autopilot-status">
          <span className="autopilot-title">AI Trading</span>
          {/* Read-only firing-state mirror — single source of truth for "are we go?".
              Replaces the previous label that confusingly said "OBSERVING" while you
              had armed strategies waiting for the FIRE button. */}
          <span
            className={`autopilot-firing-pill firing-${firingState}`}
            title={firingPillTitle}
            aria-live="polite"
          >
            <span className="autopilot-firing-dot" />
            {firingPillLabel}
          </span>
          {armedCount > 0 && (
            <span className="autopilot-badge armed">{armedCount} armed</span>
          )}
        </div>
        <div className="autopilot-controls" role="toolbar" aria-label="Autopilot execution mode">
          <div className="autopilot-exec-row">
            <button
              type="button"
              className={`autopilot-exec-boss watch ${isWatchBucket ? 'active' : ''}`}
              onClick={() => {
                if (executionMode === 'autopilot') onModeChange('alert');
              }}
              title="WATCH: no automatic swaps. When selected, use Silent (observe) or Notify (alerts) — same as the old Observe/Notify stack."
            >
              <span className="autopilot-exec-boss-dot watch" />
              WATCH
            </button>
            {isWatchBucket && (
              <div className="autopilot-watch-segments" role="group" aria-label="Watch style">
                <button
                  type="button"
                  className={executionMode === 'observe' ? 'active' : ''}
                  onClick={() => onModeChange('observe')}
                  title="Silent — log rule hits only, no toasts or notifications"
                >
                  Silent
                </button>
                <button
                  type="button"
                  className={executionMode === 'alert' ? 'active' : ''}
                  onClick={() => onModeChange('alert')}
                  title="Notify — toasts and browser notifications when rules fire, still no auto-trades"
                >
                  Notify
                </button>
              </div>
            )}
            <button
              type="button"
              className={`autopilot-exec-boss trade ${executionMode === 'autopilot' ? 'active' : ''} ${armedCount > 0 && executionMode !== 'autopilot' ? 'pulse-needed' : ''}`}
              onClick={() => onModeChange('autopilot')}
              title={armedCount > 0 && executionMode !== 'autopilot'
                ? `${armedCount} strategy ready — click TRADE to enable Autopilot, then hit each strategy's GO button`
                : "TRADE: Autopilot — rules can execute Jupiter swaps when armed and locked-in (also respects SIMULATE vs LIVE below)."}
            >
              <span className="autopilot-exec-boss-dot trade" />
              TRADE
            </button>
            <button
              type="button"
              className={`autopilot-simulate-boss ${dryRun ? 'paper' : 'live'}`}
              onClick={onDryRunToggle}
              title={
                dryRun
                  ? 'SIMULATE: real Jupiter quote routes, no signed swap on-chain. Click to go LIVE (real signing on this host when Autopilot trades).'
                  : 'LIVE: server may sign. Click for SIMULATE / paper. Does not change WATCH vs TRADE — only chain risk for Autopilot execution.'
              }
            >
              <span className={`autopilot-simulate-boss-dot ${dryRun ? 'paper' : 'live'}`} />
              {dryRun ? 'SIMULATE' : 'LIVE'}
            </button>
          </div>
        </div>
      </div>

      {/* ── Mode Explanation Banner ── */}
      <div className={`mode-explain-banner mode-explain-${executionMode}${executionMode === 'autopilot' && !dryRun ? ' mode-explain-live' : ''}`}>
        {executionMode === 'observe' && (
          <span>👁 <strong>Observe</strong> — Prices tracked silently. No alerts, no trades. Rules evaluate but only log.</span>
        )}
        {executionMode === 'alert' && (
          <span>🔔 <strong>Notify</strong> — Prices tracked + toast/browser notifications when rules trigger. No trades executed.</span>
        )}
        {executionMode === 'autopilot' && dryRun && (
          <span>
            🤖 <strong>Autopilot · Simulate</strong> — Bot calls Jupiter for <em>real quotes</em> and logs them as simulated fills; the server does not sign or send a transaction. Manual (Jupiter widget) and network devnet/mainnet are separate — flip devnet in the header for extra isolation.
          </span>
        )}
        {executionMode === 'autopilot' && !dryRun && (
          <span>⚠️ <strong>AUTOPILOT LIVE</strong> — Armed strategies will auto-execute real Jupiter swaps. SOL is at risk.</span>
        )}
      </div>

      {(settings.trading_halted || settings.circuit_breaker_tripped) && (
        <div className="mode-explain-banner mode-explain-live" style={{ background: 'rgba(180, 40, 40, 0.25)', borderColor: 'var(--border-strong, #a44)' }}>
          {settings.trading_halted && (
            <span><strong>KILL SWITCH ON</strong> — Live autopilot and internal signed sends are blocked. 🧪 Simulate mode still runs. Clear in <strong>Safety</strong> when ready.</span>
          )}
          {!settings.trading_halted && settings.circuit_breaker_tripped && (
            <span><strong>CIRCUIT BREAKER TRIPPED</strong> — Live execution is blocked (hourly limit or manual). Reset in <strong>Safety</strong> after review.</span>
          )}
        </div>
      )}

      {/* ── Sub-views: Strategies | Bot Log | Launchpad ── */}
      <div className="autopilot-subtabs">
        <button className={`autopilot-subtab ${subView === 'slots' ? 'active' : ''}`} onClick={() => setSubView('slots')}>
          Strategies ({strategies.length})
        </button>
        <button className={`autopilot-subtab ${subView === 'botlog' ? 'active' : ''}`} onClick={() => setSubView('botlog')} title="All bot events: stream, rules, trades, safety — full transparency">
          Trading log
          {errorCount > 0 && <span className="tab-badge tab-badge-error">{errorCount}</span>}
          {tradeCount > 0 && <span className="tab-badge tab-badge-trade">{tradeCount}</span>}
        </button>
        <button
          className={`autopilot-subtab ${subView === 'aplog' ? 'active' : ''}`}
          onClick={() => setSubView('aplog')}
          title="Autopilot-only run log (same events while mode=Autopilot, plus dev console [AP] lines)"
        >
          A.P. Run
          {apRunLogs.length > 0 && <span className="tab-badge">{apRunLogs.length}</span>}
        </button>
        <button
          className={`autopilot-subtab ${subView === 'safety' ? 'active' : ''}`}
          onClick={() => setSubView('safety')}
          title="Kill switch, circuit breaker, signing check"
        >
          Safety
          {(settings.trading_halted || settings.circuit_breaker_tripped) && (
            <span className="tab-badge tab-badge-error">!</span>
          )}
        </button>
        <button className={`autopilot-subtab ${subView === 'launchpad' ? 'active' : ''}`} onClick={() => setSubView('launchpad')}>
          Launchpad
        </button>
        <button className={`autopilot-subtab ${subView === 'simulator' ? 'active' : ''}`} onClick={() => setSubView('simulator')}>
          Simulator
        </button>
        <button
          className={`autopilot-subtab ${subView === 'timers' ? 'active' : ''}`}
          onClick={() => setSubView('timers')}
          title="Clock timers & alarms — the same store as User Pilot → Timers. Fire at a wall-clock time or every N seconds. Timers keep firing even when this sub-tab isn't visible."
        >
          ⏰ Timers{activeTimerCount > 0 && <span className="tab-badge">{activeTimerCount}</span>}
        </button>
      </div>

      {/* ── TIMERS VIEW ──────────────────────── */}
      {subView === 'timers' && (
        <div className="autopilot-timers-view">
          <ClockTimers variant="full" />
        </div>
      )}

      {subView === 'safety' && (
        <div className="autopilot-safety-view" style={{ padding: '12px 16px', maxWidth: 720 }}>
          <p style={{ marginBottom: 10, opacity: 0.88, fontSize: 13 }} className="safety-where-signing">
            <strong>Simulate</strong> = quotes + logs, no spend. <strong>LIVE</strong> = the trading host signs and sends.
          </p>

          <div className="strategy-section-label">Kill switch</div>
          <p className="launchpad-desc" style={{ marginBottom: 8 }}>
            <Tip text="Stops all new live executions and internal signed transfers. Does not close positions. Simulate mode can still run for observation." />
            When ON, live /api/trade/execute and internal wallet send/transfer return 403. Quote-only (simulate) still works. Clear when you are ready for live again.
          </p>
          <div className="setting-row" style={{ alignItems: 'center' }}>
            <span className="setting-key">Trading halted</span>
            <div
              className={`setting-toggle ${settings.trading_halted ? 'on' : ''}`}
              role="switch"
              aria-checked={settings.trading_halted ? 'true' : 'false'}
              title="Kill switch — block live bot execution and internal sends"
              onClick={() => {
                const next = !(settings.trading_halted ?? false);
                onSettingChange('trading_halted', next);
                // Record provenance so the top-of-page banner can show "Halted by manual toggle, 3h ago".
                // Only set when going ON; leave the timestamp on clear so a stale-halt banner can still
                // explain who tripped it the LAST time (history breadcrumb).
                if (next) {
                  onSettingChange('trading_halted_at', new Date().toISOString());
                  onSettingChange('trading_halted_by', 'manual');
                }
              }}
            />
            <span style={{ fontWeight: 600, color: settings.trading_halted ? 'var(--error, #e55)' : 'inherit' }}>
              {settings.trading_halted ? 'ON — live blocked' : 'Off'}
            </span>
          </div>

          <div className="strategy-section-label" style={{ marginTop: 20 }}>Circuit breaker</div>
          <p className="launchpad-desc" style={{ marginBottom: 8 }}>
            Limit how many <strong>live</strong> completed executions (strategy/ladder/autotrade) are allowed per rolling hour. When tripped, live execution stops until you reset.
            Set to <strong>0</strong> to disable the limit.
          </p>
          <div className="setting-row">
            <span className="setting-key">Max live executions / hour <Tip text="0 = no automatic trip. Count persists in this browser (localStorage)." /></span>
            <input
              className="setting-input"
              type="number"
              min={0}
              max={10000}
              value={settings.cb_max_trades_per_hour ?? 0}
              onChange={(e) => onSettingChange('cb_max_trades_per_hour', Number(e.target.value))}
            />
          </div>
          <div className="setting-row" style={{ alignItems: 'center' }}>
            <span className="setting-key">Breaker tripped</span>
            <span style={{ fontWeight: 600, color: settings.circuit_breaker_tripped ? 'var(--error, #e55)' : 'inherit' }}>
              {settings.circuit_breaker_tripped ? 'YES — live blocked' : 'No'}
            </span>
            <button
              type="button"
              className="autopilot-btn"
              disabled={!settings.circuit_breaker_tripped}
              onClick={() => onSettingChange('circuit_breaker_tripped', false)}
            >
              Reset breaker
            </button>
          </div>

          <details style={{ marginTop: 16, marginBottom: 8, fontSize: 12, opacity: 0.75 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Advanced — mirror site env</summary>
            <p className="launchpad-desc" style={{ margin: '8px 0 10px' }}>
              Only relevant if a public mirror (no keys) fronts the app. Set <code>TRADING_HOST_API_BASE</code> to the trading host’s https URL on the mirror.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <button
              type="button"
              className="autopilot-btn"
              onClick={async () => {
                setVercelBaseErr(null);
                setVercelBaseCopied(null);
                try {
                  const res = await fetch('/api/ops/trading-base-for-vercel', { headers: authHeaders() });
                  const j = (await res.json()) as { value?: string; error?: string; whatToDo?: string; warning?: string | null };
                  if (!res.ok) {
                    setVercelBaseErr(j.whatToDo || j.error || 'Could not read URL');
                    return;
                  }
                  if (j.value) {
                    await navigator.clipboard.writeText(j.value);
                    setVercelBaseCopied(j.value);
                    showToast('success', 'Copied', 'Paste as TRADING_HOST_API_BASE on the mirror.');
                  }
                  if (j.warning) setVercelBaseErr(j.warning);
                } catch (e) {
                  setVercelBaseErr((e as Error).message);
                }
              }}
            >
              Copy trading-host URL
            </button>
            {vercelBaseCopied && (
              <code style={{ fontSize: 11, wordBreak: 'break-all', maxWidth: '100%' }} title="Value that was copied">{vercelBaseCopied}</code>
            )}
            {vercelBaseErr && (
              <span className="launchpad-desc" style={{ color: 'var(--error, #e55)', fontSize: 11 }}>{vercelBaseErr}</span>
            )}
            </div>
          </details>

          <details style={{ marginTop: 12, marginBottom: 10, fontSize: 12, opacity: 0.75 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Advanced — signing diagnostics</summary>
            <p className="launchpad-desc" style={{ margin: '8px 0 8px', fontSize: 12 }}>
              Confirm this page’s server can sign. Use <strong>Check trading box</strong> only if a separate mirror fronts the app.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <button type="button" className="autopilot-btn" onClick={() => void runPreflight()} disabled={preflightLoading}>
                {preflightLoading ? 'Checking…' : 'Check this page'}
              </button>
              <button type="button" className="autopilot-btn" onClick={() => void runPreflightViaTeo()} disabled={preflightLoading} title="Requires TEO_OPS_CONSOLE_URL">
                {preflightLoading ? 'Checking…' : 'Check trading box'}
              </button>
            </div>
            <SigningCheckSimple data={preflight} />
          </details>
        </div>
      )}

      {/* ════════════════════════════════════════ */}
      {/* ── STRATEGIES VIEW ──────────────────── */}
      {/* ════════════════════════════════════════ */}
      {subView === 'slots' && (
        <div className="strategy-slots-view">
          {/* ── Slot selector bar ── */}
          <div className="strategy-slot-bar">
            {strategies.map((s) => {
              const tok = s.token_mint ? findToken(s.token_mint) : null;
              return (
                <button
                  key={s.id}
                  className={`strategy-slot-btn ${activeSlot === s.id ? 'active' : ''} ${s.armed ? 'armed' : ''}`}
                  onClick={() => setActiveSlot(s.id)}
                  title={`${s.name}${tok ? ` — ${tok.symbol}` : ''}`}
                >
                  <span className="slot-number">{s.id}</span>
                  {tok && (
                    <>
                      <span className="slot-token">{tok.symbol}</span>
                      {s.token_mint ? <LiveTokenHint mint={s.token_mint} prices={prices} variant="compact" /> : null}
                    </>
                  )}
                  {s.armed && <span className="slot-armed-dot" />}
                </button>
              );
            })}
            {strategies.length < MAX_SLOTS && (
              <button className="strategy-slot-btn add-slot" onClick={addSlot} title="Add strategy slot">+</button>
            )}
          </div>

          {/* ── Active slot detail ── */}
          {activeStrategy && (
            <div className="strategy-detail">
              {/* Strategy identity bar — name + lock + wallet only */}
              <div className="strategy-identity">
                <input
                  className="strategy-name-input"
                  value={activeStrategy.name}
                  onChange={(e) => updateStrategy(activeStrategy.id, { name: e.target.value })}
                  title="Strategy name"
                  maxLength={30}
                  disabled={activeStrategy.locked}
                />
                <div className="strategy-identity-actions">
                  {activeStrategy.armed && <span className="strategy-armed-indicator">● ARMED</span>}
                  {/* The actual GO/STOP button lives in the Launchpad subtab — right next
                      to the ARM button it follows from. We surface a compact running clock
                      here so you still see "this strategy is hot" without two homes for the
                      same control. */}
                  {goRunning ? (
                    <span
                      className="strategy-go-running"
                      title={`Strategy clock running for ${formatCompactDuration(nowTick - (activeStrategy.started_at ?? nowTick))}. STOP from Launchpad.`}
                    >
                      ⏱ RUNNING {formatCompactDuration(nowTick - (activeStrategy.started_at ?? nowTick))}
                    </span>
                  ) : activeStrategy.armed ? (
                    <button
                      type="button"
                      className="strategy-go-btn blocked"
                      onClick={() => setSubView('launchpad')}
                      title={goReason || 'Open Launchpad to FIRE this strategy'}
                    >
                      ▶ FIRE in Launchpad
                    </button>
                  ) : null}
                  <button
                    className={`strategy-lock-btn ${activeStrategy.locked ? 'locked' : ''}`}
                    onClick={() => toggleLock(activeStrategy.id)}
                    title={activeStrategy.locked ? 'Strategy locked — click to unlock for editing' : 'Click to lock strategy (required before arming)'}
                    disabled={activeStrategy.armed}
                  >
                    {activeStrategy.locked ? '🔒 Locked' : '🔓 Unlocked'}
                  </button>
                  <span className="strategy-wallet-indicator" title={activeStrategy.wallet_address || 'Default trading wallet'}>
                    🔒 {activeStrategy.wallet_address ? `${activeStrategy.wallet_address.slice(0, 4)}..${activeStrategy.wallet_address.slice(-4)}` : 'Trading Wallet'}
                  </span>
                  {strategies.length > 1 && !activeStrategy.locked && (
                    <button className="strategy-delete-btn" onClick={() => removeSlot(activeStrategy.id)} title="Delete strategy">×</button>
                  )}
                </div>
              </div>

              {/* Lock error message */}
              {lockError && (
                <div className="strategy-lock-error">
                  ⚠ {lockError}
                </div>
              )}

              {/* Progressive readiness checklist — shows lock progression */}
              {!activeStrategy.locked && activeStrategy.rules.length > 0 && (() => {
                const enabled = activeStrategy.rules.filter((r) => r.enabled);
                const swapRules = enabled.filter((r) => r.action === 'swap');
                const priceRules = enabled.filter((r) => r.trigger !== 'immediate');
                const tokensLocked = swapRules.length > 0 ? swapRules.filter((r) => r.tokens_locked).length : -1;
                const amountsLocked = swapRules.length > 0 ? swapRules.filter((r) => r.amount_locked).length : -1;
                const triggersLocked = priceRules.length > 0 ? priceRules.filter((r) => r.target_locked).length : -1;
                const rulesLocked = enabled.filter((r) => r.locked).length;
                const steps = [
                  { label: 'Quote Tokens', icon: '🪙', done: tokensLocked === -1 || tokensLocked === swapRules.length, count: tokensLocked === -1 ? undefined : `${tokensLocked}/${swapRules.length}` },
                  { label: 'Amount / Prev', icon: '⚖️', done: amountsLocked === -1 || amountsLocked === swapRules.length, count: amountsLocked === -1 ? undefined : `${amountsLocked}/${swapRules.length}` },
                  { label: 'Triggers', icon: '🎯', done: triggersLocked === -1 || triggersLocked === priceRules.length, count: triggersLocked === -1 ? undefined : `${triggersLocked}/${priceRules.length}` },
                  { label: 'Rules', icon: '🔒', done: rulesLocked === enabled.length, count: `${rulesLocked}/${enabled.length}` },
                  { label: 'Strategy', icon: '🛡️', done: activeStrategy.locked },
                ];
                const completedSteps = steps.filter((s) => s.done).length;
                const allDone = completedSteps === steps.length;
                return (
                  <div className={`strategy-readiness ${allDone ? 'all-clear' : ''}`}>
                    <span className="readiness-label">{allDone ? '✓ Ready to Lock' : 'Lock Progress'}</span>
                    <div className="readiness-steps">
                      {steps.map((s, i) => (
                        <span key={i} className={`readiness-step ${s.done ? 'done' : 'pending'}`} title={`${s.label}: ${s.done ? 'Done' : 'Pending'}`}>
                          {s.icon} {s.done ? '✓' : s.count ?? '…'}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Sub-tabs within strategy */}
              <div className="strategy-subtabs">
                <button className={`strategy-subtab ${slotSubTab === 'rules' ? 'active' : ''}`} onClick={() => setSlotSubTab('rules')}>
                  Rules ({activeStrategy.rules.length})
                </button>
                <button className={`strategy-subtab ${slotSubTab === 'ladder' ? 'active' : ''}`} onClick={() => setSlotSubTab('ladder')}>
                  Ladder ({activeStrategy.ladder.length})
                  {activeStrategy.ladder_mode !== 'off' && <span className="strategy-subtab-badge">{activeStrategy.ladder_mode === 'loop' ? '⟳' : '→'}</span>}
                </button>
                <button className={`strategy-subtab ${slotSubTab === 'config' ? 'active' : ''}`} onClick={() => setSlotSubTab('config')}>
                  Config
                </button>
                <button className={`strategy-subtab ${slotSubTab === 'log' ? 'active' : ''}`} onClick={() => setSlotSubTab('log')}>
                  Log
                </button>
              </div>

              {/* ── Strategy Rules ── */}
              {slotSubTab === 'rules' && (
                <div className="strategy-rules-content">
                  <>
                      {/* Locked banner */}
                      {activeStrategy.locked && (
                        <div className="rule-locked-banner">
                          🔒 Strategy is locked. Unlock to edit rules.
                        </div>
                      )}

                      {/* Firing order label — always sequential, top to bottom */}
                      <div className="rule-firing-bar">
                        <span className="ladder-mode-label">Firing Order</span>
                        <span className="firing-order-label">Sequential — top to bottom →</span>
                        {activeStrategy.rules.some((r) => r.status === 'filled') && (
                          <button className="ladder-reset-btn" onClick={() => resetRules(activeStrategy.id)} title="Reset all rules to pending">
                            Reset
                          </button>
                        )}
                      </div>

                      {/* Rules list — enhanced cards with firing-pin rail */}
                      <div className="strategy-rule-list firing-pin-container">
                        {/* Firing Pin Rail — vertical left-side indicator */}
                        <div className="firing-pin-rail" aria-hidden="true">
                          {activeStrategy.rules.map((r, idx) => {
                            const dep = r.dependency ?? 'none';
                            const hasDep = dep !== 'none';
                            const isChainA = r.chain_leg === 'A';
                            const isChainB = r.chain_leg === 'B';
                            const pinColor = r.status === 'confirmed' ? 'pin-green'
                              : r.status === 'filled' ? 'pin-green'
                              : r.status === 'active' ? 'pin-amber'
                              : hasDep ? 'pin-red' : 'pin-dim';
                            return (
                              <div key={r.id} className={`firing-pin-dot ${pinColor} ${isChainA ? 'chain-start' : ''} ${isChainB ? 'chain-end' : ''}`}>
                                <span className="pin-light" />
                                {/* Chain bracket connector — vertical line between chain-start and chain-end */}
                                {isChainA && <span className="chain-bracket-line" />}
                                {/* Dependency connector line to rule above */}
                                {idx > 0 && hasDep && <span className="dep-connector-line" />}
                              </div>
                            );
                          })}
                        </div>
                        {/* Rule Cards Column */}
                        <div className="firing-pin-cards">
                        {activeStrategy.rules.map((r, idx) => {
                          // Sequential gating: previous rule must be CONFIRMED (tx landed) before next fires
                          const prevRule = idx > 0 ? activeStrategy.rules[idx - 1] : null;
                          const prevConfirmed = prevRule ? (prevRule.status === 'filled' || prevRule.status === 'confirmed') : true;
                          const prevNotFilled = prevRule ? (prevRule.status !== 'filled' && prevRule.status !== 'confirmed') : false;
                          const anyAboveFilled = idx > 0 && activeStrategy.rules.slice(0, idx).some((pr) => pr.status === 'filled' || pr.status === 'confirmed');
                          const allAboveFilled = idx > 0 && activeStrategy.rules.slice(0, idx).every((pr) => pr.status === 'filled' || pr.status === 'confirmed');

                          // Fork logic: determine if this rule is sequentially active
                          const dep = r.dependency ?? 'none';
                          const seqActive = dep === 'none' ? (idx === 0 || prevConfirmed)
                            : dep === 'prev_filled' ? prevConfirmed
                            : dep === 'prev_not_filled' ? (idx === 0 || prevNotFilled)
                            : dep === 'any_above_filled' ? (idx === 0 || anyAboveFilled)
                            : dep === 'all_above_filled' ? (idx === 0 || allAboveFilled)
                            : prevConfirmed;

                          const ruleType = r.rule_type ?? 'user';
                          const ruleDep = r.dependency ?? 'none';
                          const isSwap = r.action === 'swap';
                          const isSend = r.action === 'send';
                          const isTrip = r.action === 'trip_circuit' || r.action === 'trip_kill';
                          const isChain = !!r.chain_group;
                          const ruleActive = r.enabled && r.locked;
                          // Inter-actions that fire AFTER this rule
                          const interActionsAfter = activeStrategy.inter_actions.filter((ia) => ia.after_rule_id === r.id);
                          return (
                            <div key={r.id} className={isChain ? `chain-group-wrapper chain-leg-${r.chain_leg ?? 'A'}` : ''}>
                              {/* Chain Swap group header — only on Leg A */}
                              {isChain && r.chain_leg === 'A' && (
                                <div className="chain-group-header">
                                  <span className="chain-group-badge">⛓ CHAIN SWAP</span>
                                  <span className="chain-group-id">Ruleset {activeStrategy.rules.filter((x, xi) => x.chain_leg === 'A' && x.chain_group && xi <= idx).length}</span>
                                </div>
                              )}
                              {/* ── Rule Card ── */}
                              <div className={`strategy-rule-card type-${ruleType} ${ruleActive ? 'armed' : r.enabled ? 'enabled' : 'disabled'} ${r.locked ? 'rule-locked' : ''} seq-${r.status} ${seqActive && r.status === 'pending' ? 'seq-next' : ''} ${isChain ? `chain-card chain-leg-${r.chain_leg ?? 'A'}` : ''}`}
                                data-action={isTrip ? 'trip' : isSend ? 'send' : isChain ? 'chain' : 'swap'}>
                                {/* Card header: reorder + action badge + ON/OFF + LOCK + delete */}
                                <div className="sr-card-header">
                                  <div className="sr-card-left">
                                    <div className="sr-order-col">
                                      <button className="ladder-move-btn" onClick={() => moveRule(activeStrategy.id, r.id, 'up')}
                                        disabled={idx === 0 || activeStrategy.locked} title="Move up">▲</button>
                                      <span className="sr-order-num">{idx + 1}</span>
                                      <button className="ladder-move-btn" onClick={() => moveRule(activeStrategy.id, r.id, 'down')}
                                        disabled={idx === activeStrategy.rules.length - 1 || activeStrategy.locked} title="Move down">▼</button>
                                    </div>
                                    <span className={`sr-seq-status ${r.status}`} title={
                                      r.status === 'confirmed' ? `Confirmed on-chain${r.tx_signature ? ` (${r.tx_signature.slice(0, 8)}...)` : ''}` :
                                      r.status === 'filled' ? `Filled — awaiting confirmation${r.fired_at ? ` at ${new Date(r.fired_at).toLocaleTimeString()}` : ''}` :
                                      r.status === 'active' ? 'Executing...' : 'Pending'
                                    }>
                                      {r.status === 'confirmed' ? '✓✓' : r.status === 'filled' ? '✓' : seqActive && r.status === 'pending' ? '●' : '○'}
                                    </span>
                                    <span className={`sr-action-badge ${isTrip ? 'trip' : isSend ? 'send' : isChain ? 'chain' : 'swap'}`}>
                                      {isTrip ? (r.action === 'trip_circuit' ? 'TRIP·CB' : 'TRIP·KILL') : isSend ? 'SEND' : isChain ? `CHAIN ${r.chain_leg ?? ''}` : 'SWAP'}
                                    </span>
                                    <span className={`sr-type-badge ${ruleType}`}>{ruleType === 'autopilot' ? 'AUTO' : 'USER'}</span>
                                    {ruleActive && <span className="sr-armed-pill">● ARMED</span>}
                                    {r.enabled && !r.locked && <span className="sr-disarmed-pill">○ UNARMED</span>}
                                  </div>
                                  <div className="sr-card-right">
                                    <button className={`sr-toggle ${r.enabled ? 'on' : ''}`}
                                      onClick={() => updateRule(activeStrategy.id, r.id, { enabled: !r.enabled, locked: !r.enabled ? r.locked : false })}
                                      disabled={activeStrategy.locked}
                                      title={r.enabled ? 'Turn OFF (disarms)' : 'Turn ON'}>{r.enabled ? 'ON' : 'OFF'}</button>
                                    <button className={`sr-lock-btn ${r.locked ? 'locked' : ''}`}
                                      onClick={() => updateRule(activeStrategy.id, r.id, { locked: !r.locked })}
                                      disabled={activeStrategy.locked || !r.enabled || (r.action === 'swap' && (!r.tokens_locked || !r.amount_locked) && !r.locked)}
                                      title={r.locked ? 'Unlock — rule will not fire while unlocked'
                                        : (r.action === 'swap' && !r.tokens_locked) ? 'Lock quote tokens first 🪙🔓 before locking rule'
                                        : (r.action === 'swap' && !r.amount_locked) ? 'Lock amount / prev-output row (⚖️) first'
                                        : (isTrip && r.trigger !== 'immediate' && !r.target_locked) ? 'Lock price trigger (🎯) first'
                                        : 'Lock — rule must be ON + LOCKED to fire'}>
                                      {r.locked ? '🔒' : '🔓'}</button>
                                    <button className="sr-delete" onClick={() => deleteRule(activeStrategy.id, r.id)}
                                      disabled={activeStrategy.locked || r.locked} title="Delete rule">×</button>
                                  </div>
                                </div>

                                {isTrip && (() => {
                                  const isLocked = activeStrategy.locked || r.locked;
                                  return (
                                    <div className="sr-card-trip" style={{ padding: '8px 12px' }}>
                                      <p className="launchpad-desc" style={{ marginBottom: 8 }}>
                                        Flips <strong>{r.action === 'trip_circuit' ? 'circuit breaker' : 'kill switch'}</strong> when the trigger hits (Autopilot → Safety). In <strong>Simulate</strong> mode, logs only — no setting change.
                                      </p>
                                      <div className="sr-card-trigger-row">
                                        <select className="sr-select" value={r.trigger} title="When to trip"
                                          disabled={isLocked || r.target_locked}
                                          onChange={(e) => updateRule(activeStrategy.id, r.id, { trigger: e.target.value as StrategyRule['trigger'] })}>
                                          <option value="price_above">Price Above</option>
                                          <option value="price_below">Price Below</option>
                                          <option value="immediate">Immediate</option>
                                        </select>
                                        {r.trigger !== 'immediate' && (
                                          <>
                                            <select className="sr-token-select sr-target-token" value={r.target_token ?? ''}
                                              disabled={isLocked || r.target_locked}
                                              onChange={(e) => updateRule(activeStrategy.id, r.id, { target_token: e.target.value })}>
                                              <option value="">Watch...</option>
                                              {allTokens.map((t) => <option key={t.mint} value={t.mint}>{t.symbol}</option>)}
                                            </select>
                                            <span className="sr-dollar">$</span>
                                            <input className="sr-value" type="number" value={r.value} placeholder="USD"
                                              disabled={isLocked || r.target_locked}
                                              onChange={(e) => updateRule(activeStrategy.id, r.id, { value: e.target.value })} />
                                            <button className={`sr-target-lock-btn ${r.target_locked ? 'locked' : ''}`}
                                              onClick={() => updateRule(activeStrategy.id, r.id, { target_locked: !r.target_locked })}
                                              disabled={activeStrategy.locked || r.locked}>
                                              {r.target_locked ? '🎯🔒' : '🎯🔓'}
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })()}

                                {/* Card body: SWAP layout */}
                                {isSwap && (() => {
                                  const fromTok = r.trade_token ? findToken(r.trade_token) : null;
                                  const toTok = r.swap_to ? findToken(r.swap_to) : null;
                                  const targetTok = r.target_token ? findToken(r.target_token) : null;
                                  const amtMode = r.amount_mode ?? 'spend';
                                  const amtTokenSym = amtMode === 'spend' ? (fromTok?.symbol ?? '???') : (toTok?.symbol ?? '???');
                                  const isLocked = activeStrategy.locked || r.locked;
                                  const amountRowFrozen = isLocked || r.amount_locked;
                                  return (
                                  <>
                                    {/* Row 1: Trigger + target token + price */}
                                    <div className="sr-card-trigger-row">
                                      <select className="sr-select" value={r.trigger} title="Trigger condition"
                                        disabled={isLocked || r.target_locked}
                                        onChange={(e) => updateRule(activeStrategy.id, r.id, { trigger: e.target.value as StrategyRule['trigger'] })}>
                                        <option value="price_above">Price Above</option>
                                        <option value="price_below">Price Below</option>
                                        <option value="immediate">Immediate (no trigger)</option>
                                      </select>
                                      {r.trigger !== 'immediate' && (
                                        <>
                                          <select className="sr-token-select sr-target-token" value={r.target_token ?? ''}
                                            disabled={isLocked || r.target_locked}
                                            title="Which token price to monitor — the bot pings this token"
                                            onChange={(e) => updateRule(activeStrategy.id, r.id, { target_token: e.target.value })}>
                                            <option value="">Watch...</option>
                                            {allTokens.map((t) => <option key={t.mint} value={t.mint}>{t.symbol}{t.custom ? ' •' : ''}</option>)}
                                          </select>
                                          <span className="sr-dollar">$</span>
                                          <input className="sr-value" type="number" placeholder={targetTok ? `${targetTok.symbol} price` : 'price'}
                                            value={r.value} title={`Trigger when ${targetTok?.symbol ?? 'token'} hits this USD price`}
                                            disabled={isLocked || r.target_locked}
                                            onChange={(e) => updateRule(activeStrategy.id, r.id, { value: e.target.value })} />
                                          <button className={`sr-target-lock-btn ${r.target_locked ? 'locked' : ''}`}
                                            onClick={() => updateRule(activeStrategy.id, r.id, { target_locked: !r.target_locked })}
                                            disabled={activeStrategy.locked || r.locked}
                                            title={r.target_locked ? 'Unlock trigger — allow changing watched token & price' : 'Lock trigger — lock the watched token and price, then configure swap details'}>
                                            {r.target_locked ? '🎯🔒' : '🎯🔓'}
                                          </button>
                                        </>
                                      )}
                                    </div>

                                    {/* Row 2: FROM → TO token pair (coupled — can't pick same for both) */}
                                    <div className="sr-card-swap-row">
                                      <div className="sr-setting-group">
                                        <span className="sr-setting-label">From</span>
                                        <select className="sr-token-select" value={r.trade_token}
                                          disabled={isLocked || r.tokens_locked} title="Spending this token"
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            const patch: Partial<StrategyRule> = { trade_token: val };
                                            // If FROM now matches TO, clear TO
                                            if (val && val === r.swap_to) patch.swap_to = '';
                                            updateRule(activeStrategy.id, r.id, patch);
                                          }}>
                                          <option value="">Select...</option>
                                          {allTokens.map((t) => <option key={t.mint} value={t.mint}>{t.symbol}{t.custom ? ' •' : ''}</option>)}
                                        </select>
                                      </div>
                                      <span className="sr-arrow">→</span>
                                      <div className="sr-setting-group">
                                        <span className="sr-setting-label">To</span>
                                        <select className="sr-token-select" value={r.swap_to}
                                          disabled={isLocked || r.tokens_locked} title="Receiving this token"
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            const patch: Partial<StrategyRule> = { swap_to: val };
                                            // If TO now matches FROM, clear FROM
                                            if (val && val === r.trade_token) patch.trade_token = '';
                                            updateRule(activeStrategy.id, r.id, patch);
                                          }}>
                                          <option value="">Select...</option>
                                          {allTokens.filter((t) => t.mint !== r.trade_token).map((t) => (
                                            <option key={t.mint} value={t.mint}>{t.symbol}{t.custom ? ' •' : ''}</option>
                                          ))}
                                        </select>
                                      </div>
                                      <button className={`sr-tokens-lock-btn ${r.tokens_locked ? 'locked' : ''}`}
                                        onClick={() => updateRule(activeStrategy.id, r.id, { tokens_locked: !r.tokens_locked })}
                                        disabled={activeStrategy.locked || r.locked || (!r.trade_token && !r.tokens_locked) || (!r.swap_to && !r.tokens_locked)}
                                        title={r.tokens_locked ? 'Unlock quote tokens — allow changing FROM/TO pair' : 'Lock quote tokens — freeze FROM/TO pair, then set amounts & lock rule'}>
                                        {r.tokens_locked ? '🪙🔒' : '🪙🔓'}
                                      </button>
                                    </div>

                                    {/* Row 3: Amount — spend FROM, receive TO, or chain from prev rule (+ third lock) */}
                                    <div className="sr-card-amount-row">
                                      <select className="sr-amount-mode"
                                        value={r.amount_source === 'prev_output' ? 'prev_output' : amtMode}
                                        disabled={amountRowFrozen}
                                        title="Spend = manual FROM amount. Receive = manual TO amount. ← Prev = use output from previous rule."
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          if (val === 'prev_output') {
                                            updateRule(activeStrategy.id, r.id, {
                                              amount_source: 'prev_output',
                                              amount_mode: 'spend',
                                              amount_sol: '',
                                            });
                                          } else {
                                            updateRule(activeStrategy.id, r.id, { amount_source: 'fixed', amount_mode: val as 'spend' | 'receive' });
                                          }
                                        }}>
                                        <option value="spend">Spend</option>
                                        <option value="receive">Receive</option>
                                        {idx > 0 && <option value="prev_output">← Prev Output</option>}
                                      </select>
                                      {r.amount_source === 'prev_output' ? (
                                        <>
                                          <span className="sr-chain-label" title="This rule will spend whatever the previous rule produced">
                                            ← Rule {idx} output → {toTok?.symbol ?? '???'}
                                          </span>
                                          {/* Warn if prev rule's output token doesn't match this rule's input token */}
                                          {idx > 0 && (() => {
                                            const prevRule = activeStrategy.rules[idx - 1];
                                            if (prevRule && prevRule.swap_to && r.trade_token && prevRule.swap_to !== r.trade_token) {
                                              const prevOut = findToken(prevRule.swap_to)?.symbol ?? '???';
                                              return <span className="sr-chain-warn" title={`Previous rule outputs ${prevOut} but this rule spends ${fromTok?.symbol ?? '???'}`}>⚠ token mismatch</span>;
                                            }
                                            return null;
                                          })()}
                                        </>
                                      ) : (
                                        <>
                                          <input className="sr-amount" type="number" step="0.01" min="0"
                                            placeholder="0.00"
                                            value={r.amount_sol} disabled={amountRowFrozen}
                                            title={amtMode === 'spend'
                                              ? `Amount of ${fromTok?.symbol ?? 'FROM token'} to spend`
                                              : `Amount of ${toTok?.symbol ?? 'TO token'} you want to receive`}
                                            onChange={(e) => updateRule(activeStrategy.id, r.id, { amount_sol: e.target.value })} />
                                          <span className="sr-amount-denom">{amtTokenSym}</span>
                                        </>
                                      )}
                                      <button
                                        type="button"
                                        className={`sr-amount-lock-btn ${r.amount_locked ? 'locked' : ''}`}
                                        disabled={activeStrategy.locked || r.locked}
                                        onClick={() => updateRule(activeStrategy.id, r.id, { amount_locked: !r.amount_locked })}
                                        title={r.amount_locked ? 'Unlock amount row — change spend/receive/prev-output or fixed size' : 'Lock amount row — freeze prev-output vs manual amount (persists in local storage)'}>
                                        {r.amount_locked ? '⚖️🔒' : '⚖️🔓'}
                                      </button>
                                    </div>

                                    {/* Swap summary line */}
                                    <div className="sr-swap-summary">
                                      {r.trigger !== 'immediate' && targetTok && (
                                        <span className="sr-summary-ping">
                                          📡 Watching {targetTok.symbol}
                                          {r.target_token ? <LiveTokenHint mint={r.target_token} prices={prices} /> : null}
                                        </span>
                                      )}
                                      {fromTok && toTok && r.trade_token && r.swap_to && (
                                        <span className="sr-summary-pair-hints" aria-label="Live prices for from and to">
                                          <span className="sr-pair-hint from">
                                            {fromTok.symbol}
                                            <LiveTokenHint mint={r.trade_token} prices={prices} />
                                          </span>
                                          <span className="sr-pair-mid">→</span>
                                          <span className="sr-pair-hint to">
                                            {toTok.symbol}
                                            <LiveTokenHint mint={r.swap_to} prices={prices} />
                                          </span>
                                        </span>
                                      )}
                                      {fromTok && toTok && (
                                        <span className="sr-summary-pair">
                                          {r.amount_source === 'prev_output'
                                            ? `← Rule ${idx} output ${fromTok.symbol} → ${toTok.symbol}`
                                            : amtMode === 'spend'
                                              ? `${r.amount_sol || '?'} ${fromTok.symbol} → ${toTok.symbol}`
                                              : `${fromTok.symbol} → ${r.amount_sol || '?'} ${toTok.symbol}`}
                                        </span>
                                      )}
                                      {r.amount_source === 'prev_output' && r.filled_output && fromTok && (
                                        <span className="sr-chain-filled">✓ received: {r.filled_output}</span>
                                      )}
                                    </div>

                                    {/* Swap Math Preview — estimated output at trigger price vs live price */}
                                    {(() => {
                                      const est = swapEstimates[idx];
                                      if (!est) return null;
                                      const isReceive = (r.amount_mode ?? 'spend') === 'receive';
                                      const isChainPrev = r.amount_source === 'prev_output';
                                      const showLive = est.has_live && est.live_out > 0
                                        && est.live_price !== est.trigger_price && !isReceive;
                                      const pctDelta = showLive && est.out_amount > 0
                                        ? ((est.live_out - est.out_amount) / est.out_amount) * 100 : null;
                                      return (
                                        <div className="sr-swap-estimate">
                                          <span className="sr-est-icon">≈</span>
                                          {isChainPrev ? (
                                            // Chain leg: show the pipe — prev rule output → this output
                                            <span className="sr-est-trigger" title={`Leg A gives ≈${fmtAmt(est.in_amount, est.in_sym)} ${est.in_sym}, swaps to ≈${fmtAmt(est.out_amount, est.out_sym)} ${est.out_sym} at trigger $${est.trigger_price}`}>
                                              ⛓ {fmtAmt(est.in_amount, est.in_sym)} {est.in_sym} →
                                              {' ≈ '}{fmtAmt(est.out_amount, est.out_sym)} {est.out_sym}
                                              {est.has_trigger && <span className="sr-est-price"> @${est.trigger_price.toFixed(2)}</span>}
                                            </span>
                                          ) : isReceive ? (
                                            // Receive mode: show how much you need to spend
                                            <span className="sr-est-trigger" title={`To receive ${fmtAmt(est.out_amount, est.out_sym)} ${est.out_sym}, you need ≈${fmtAmt(est.in_amount, est.in_sym)} ${est.in_sym}`}>
                                              need {fmtAmt(est.in_amount, est.in_sym)} {est.in_sym}
                                              {est.has_trigger && <span className="sr-est-price"> @${est.trigger_price.toFixed(2)}</span>}
                                            </span>
                                          ) : (
                                            // Spend mode: show what you'll get at trigger price
                                            <span className="sr-est-trigger" title={`Spend ${fmtAmt(est.in_amount, est.in_sym)} ${est.in_sym}, get ≈${fmtAmt(est.out_amount, est.out_sym)} ${est.out_sym} when price hits $${est.trigger_price}`}>
                                              {fmtAmt(est.out_amount, est.out_sym)} {est.out_sym}
                                              {est.has_trigger && <span className="sr-est-price"> @${est.trigger_price.toFixed(2)}</span>}
                                            </span>
                                          )}
                                          {showLive && (
                                            <span className="sr-est-live" title={`Same trade at current live price: $${est.live_price.toFixed(2)}`}>
                                              live ≈ {fmtAmt(est.live_out, est.out_sym)}
                                              {pctDelta !== null && (
                                                <span className={`sr-est-pct ${pctDelta >= 0 ? 'pos' : 'neg'}`}>
                                                  ({pctDelta > 0 ? '+' : ''}{pctDelta.toFixed(1)}%)
                                                </span>
                                              )}
                                            </span>
                                          )}
                                          {est.has_dual && !isReceive && (
                                            <span className="sr-est-dual" title={`Output value in both USD and SOL at trigger price`}>
                                              · ≈ ${est.out_usd.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                                              {' · ≈ '}{est.out_sol.toFixed(est.out_sol >= 1 ? 3 : 4)} SOL
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })()}
                                  </>
                                  );
                                })()}

                                {/* Card body: SEND layout — always sequential/in-order, no price triggers */}
                                {isSend && (
                                  <>
                                    <div className="sr-send-order-badge">
                                      <span className="sr-send-badge-text">↓ IN ORDER — fires when sequence reaches this rule</span>
                                    </div>
                                    <div className="sr-card-send-row">
                                      <div className="sr-setting-group">
                                        <span className="sr-setting-label">Token</span>
                                        <select className="sr-token-select" value={r.trade_token}
                                          disabled={activeStrategy.locked || r.locked} title="Token to send"
                                          onChange={(e) => updateRule(activeStrategy.id, r.id, { trade_token: e.target.value })}>
                                          <option value="">Select token...</option>
                                          {allTokens.map((t) => <option key={t.mint} value={t.mint}>{t.symbol}{t.custom ? ' •' : ''}</option>)}
                                        </select>
                                      </div>
                                      <div className="sr-setting-group">
                                        <span className="sr-setting-label">Amount</span>
                                        <input className="sr-amount" type="number" step="0.01"
                                          placeholder="amount" value={r.amount_sol}
                                          title="Amount to send" disabled={activeStrategy.locked || r.locked}
                                          onChange={(e) => updateRule(activeStrategy.id, r.id, { amount_sol: e.target.value })} />
                                      </div>
                                      <div className="sr-setting-group">
                                        <span className="sr-setting-label">From Wallet</span>
                                        <select className="sr-wallet-select" value={r.wallet_from ?? ''}
                                          disabled={activeStrategy.locked || r.locked} title="Send from wallet"
                                          onChange={(e) => updateRule(activeStrategy.id, r.id, { wallet_from: e.target.value })}>
                                          <option value="">Trading Wallet</option>
                                          <option value="funding">Funding Wallet</option>
                                          <option value="cold">Cold Wallet</option>
                                          <option value="treasury">Treasury</option>
                                        </select>
                                      </div>
                                      <span className="sr-arrow">→</span>
                                      <div className="sr-setting-group">
                                        <span className="sr-setting-label">To Wallet</span>
                                        <select className="sr-wallet-select" value={r.wallet_to ?? ''}
                                          disabled={activeStrategy.locked || r.locked} title="Send to wallet"
                                          onChange={(e) => updateRule(activeStrategy.id, r.id, { wallet_to: e.target.value })}>
                                          <option value="">Select destination...</option>
                                          <option value="funding">Funding Wallet</option>
                                          <option value="cold">Cold Wallet</option>
                                          <option value="treasury">Treasury</option>
                                          <option value="external">External Address</option>
                                        </select>
                                      </div>
                                    </div>
                                  </>
                                )}

                                {/* Card body: shared settings row */}
                                <div className="sr-card-settings-row">
                                  {/* From Wallet (swaps only — sends have it inline) */}
                                  {isSwap && (
                                    <div className="sr-setting-group">
                                      <span className="sr-setting-label">Wallet</span>
                                      <select className="sr-wallet-select" value={r.wallet_from ?? ''}
                                        disabled={activeStrategy.locked || r.locked}
                                        title="Wallet to execute swap from"
                                        onChange={(e) => updateRule(activeStrategy.id, r.id, { wallet_from: e.target.value })}>
                                        <option value="">Trading Wallet</option>
                                        <option value="funding">Funding Wallet</option>
                                      </select>
                                    </div>
                                  )}

                                  {/* Dependency — fork logic */}
                                  <div className="sr-setting-group">
                                    <span className="sr-setting-label">Depends</span>
                                    <select className="sr-dep-select" value={ruleDep}
                                      disabled={activeStrategy.locked || r.locked} title="Fork logic: when does this rule fire relative to the ones above?"
                                      onChange={(e) => updateRule(activeStrategy.id, r.id, { dependency: e.target.value as StrategyRule['dependency'] })}>
                                      <option value="none">Independent (always fire)</option>
                                      <option value="prev_filled">↑ Fire IF previous filled</option>
                                      <option value="prev_not_filled">↑ Fire IF previous did NOT fill</option>
                                      <option value="any_above_filled">Fire IF any above filled</option>
                                      <option value="all_above_filled">Fire ONLY if ALL above filled</option>
                                    </select>
                                  </div>

                                  {/* Per-rule slippage override (swaps only) */}
                                  {isSwap && (
                                    <div className="sr-setting-group">
                                      <span className="sr-setting-label">Slippage</span>
                                      <input className="sr-amount" type="number" step="5" min="0" max="5000"
                                        placeholder={`${activeStrategy.config.slippage_bps}`}
                                        value={r.slippage_bps || ''}
                                        title={`Per-rule slippage in basis points (0 = use strategy default: ${activeStrategy.config.slippage_bps} bps)`}
                                        disabled={activeStrategy.locked || r.locked}
                                        onChange={(e) => updateRule(activeStrategy.id, r.id, { slippage_bps: Number(e.target.value) || 0 })} />
                                      <span className="sr-unit">bps</span>
                                    </div>
                                  )}

                                  {/* Alert config (alert mode only) */}
                                  {executionMode === 'alert' && (
                                    <>
                                      <div className="sr-setting-group">
                                        <span className="sr-setting-label">Mode</span>
                                        <select className="sr-dep-select" value={r.alert_mode ?? 'linear'}
                                          disabled={activeStrategy.locked || r.locked} title="Linear: fires N times then stops. Continuous: re-arms when price crosses back through threshold."
                                          onChange={(e) => updateRule(activeStrategy.id, r.id, { alert_mode: e.target.value as 'linear' | 'continuous' })}>
                                          <option value="linear">Linear</option>
                                          <option value="continuous">Continuous</option>
                                        </select>
                                      </div>
                                      <div className="sr-setting-group">
                                        <span className="sr-setting-label">Max Fires</span>
                                        <input className="sr-amount" type="number" min="1" max="99" step="1"
                                          value={r.alert_max_fires ?? 2}
                                          title="Max times this alert fires before stopping (per crossing in continuous mode)"
                                          disabled={activeStrategy.locked || r.locked}
                                          onChange={(e) => updateRule(activeStrategy.id, r.id, { alert_max_fires: Math.min(99, Math.max(1, Number(e.target.value) || 1)) })} />
                                      </div>
                                      <div className="sr-setting-group">
                                        <span className="sr-setting-label">Cooldown</span>
                                        <input className="sr-amount" type="number" min="1000" max="300000" step="1000"
                                          value={r.alert_cooldown_ms ?? 10000}
                                          title="Minimum milliseconds between consecutive alert fires"
                                          disabled={activeStrategy.locked || r.locked}
                                          onChange={(e) => updateRule(activeStrategy.id, r.id, { alert_cooldown_ms: Math.max(1000, Number(e.target.value) || 10000) })} />
                                        <span className="sr-unit">ms</span>
                                      </div>
                                      {(r.alert_fire_count ?? 0) > 0 && (
                                        <div className="sr-alert-stats">
                                          <span className="sr-setting-label">Fired {r.alert_fire_count}/{r.alert_max_fires ?? 2}</span>
                                          {r.alert_mode === 'continuous' && <span className="sr-setting-label">Crossings: {r.alert_event_count ?? 0}</span>}
                                        </div>
                                      )}
                                    </>
                                  )}

                                  {/* Per-rule notification toggle */}
                                  <div className="sr-setting-group">
                                    <span className="sr-setting-label">Notify</span>
                                    <button className={`sr-notify-btn ${r.notify_user ? 'on' : ''}`}
                                      onClick={() => updateRule(activeStrategy.id, r.id, { notify_user: !r.notify_user })}
                                      disabled={activeStrategy.locked || r.locked}
                                      title={r.notify_user ? 'ON — Get toast/push per fire, fill, and confirmation' : 'OFF — No per-rule notifications'}>
                                      {r.notify_user ? '🔔 ON' : '🔕 OFF'}
                                    </button>
                                  </div>
                                </div>

                                {/* Dependency indicator — fork logic (neon color-coded) */}
                                {ruleDep !== 'none' && (
                                  <div className={`sr-dep-indicator ${
                                    ruleDep === 'prev_not_filled' ? 'fork-alt' :
                                    ruleDep === 'all_above_filled' ? 'dep-all' : ''
                                  }`}>
                                    {ruleDep === 'prev_filled' && `⏳ Waits for Rule ${idx} above → fires IF it filled`}
                                    {ruleDep === 'prev_not_filled' && `⚡ Fork: fires IF Rule ${idx} above did NOT fill`}
                                    {ruleDep === 'any_above_filled' && '⏳ Fires when any rule above has filled'}
                                    {ruleDep === 'all_above_filled' && '⏳ Fires ONLY when ALL rules above have filled'}
                                  </div>
                                )}
                                {ruleDep === 'none' && idx > 0 && (
                                  <div className="sr-dep-indicator dep-independent">
                                    ✦ Independent — fires on its own trigger
                                  </div>
                                )}

                                {/* Armed status bar */}
                                {ruleActive && (
                                  <div className="sr-armed-bar">
                                    ● ON + LOCKED — This rule is armed and will fire when triggered
                                  </div>
                                )}
                                {r.enabled && !r.locked && (
                                  <div className="sr-unarmed-bar">
                                    🔓 ON but unlocked — Lock this rule to arm it
                                  </div>
                                )}

                                {/* Transaction hash display for confirmed rules */}
                                {r.status === 'confirmed' && r.tx_signature && (
                                  <div className="sr-tx-hash">
                                    ✓✓ TX: <a href={solscanTx(r.tx_signature, networkMode)}
                                      target="_blank" rel="noopener noreferrer" title={r.tx_signature}>
                                      {r.tx_signature.slice(0, 16)}...{r.tx_signature.slice(-8)}
                                    </a>
                                    {r.fired_at && <span className="sr-tx-time"> at {new Date(r.fired_at).toLocaleTimeString()}</span>}
                                    {r.fired_at && activeStrategy.started_at && (
                                      <span className="sr-rule-clock fired" title="Time from strategy GO to on-chain confirmation">
                                        +{formatCompactDuration(r.fired_at - activeStrategy.started_at)}
                                      </span>
                                    )}
                                  </div>
                                )}
                                {r.status === 'filled' && (
                                  <div className="sr-tx-pending">
                                    ✓ Filled — awaiting on-chain confirmation...
                                    {r.fired_at && <span className="sr-tx-time"> fired {new Date(r.fired_at).toLocaleTimeString()}</span>}
                                    {r.fired_at && activeStrategy.started_at && (
                                      <span className="sr-rule-clock fired" title="Time from strategy GO to fill">
                                        +{formatCompactDuration(r.fired_at - activeStrategy.started_at)}
                                      </span>
                                    )}
                                  </div>
                                )}
                                {/* Live armed clock — visible only while the strategy clock is running
                                    AND this rule is armed but hasn't fired yet. Ticks once per second
                                    via masterClock.local. */}
                                {activeStrategy.started_at && ruleActive && r.status === 'pending' && (
                                  <div className="sr-rule-clock-live" title="Live time since strategy GO. Rule is armed and waiting for trigger.">
                                    ⏱ armed +{formatCompactDuration(nowTick - activeStrategy.started_at)}
                                  </div>
                                )}
                              </div>

                              {/* ── Inter-Rule Swap Actions ── */}
                              {interActionsAfter.map((ia) => {
                                const fromTok = findToken(ia.from_token);
                                const toTok = findToken(ia.to_token);
                                return (
                                  <div className="inter-action-card" key={ia.id}>
                                    <div className="inter-action-header">
                                      <span className="inter-action-label">⇄ SWAP</span>
                                      <span className="inter-action-condition">
                                        {ia.condition === 'always' ? 'Always' :
                                         ia.condition === 'if_previous_fired' ? 'If rule fired' :
                                         `Every ${ia.every_n ?? 1} trades`}
                                      </span>
                                      <button className={`sr-toggle ${ia.enabled ? 'on' : ''}`}
                                        disabled={activeStrategy.locked}
                                        onClick={() => updateInterAction(activeStrategy.id, ia.id, { enabled: !ia.enabled })}>
                                        {ia.enabled ? 'ON' : 'OFF'}
                                      </button>
                                      <button className="sr-delete" disabled={activeStrategy.locked}
                                        onClick={() => deleteInterAction(activeStrategy.id, ia.id)}>×</button>
                                    </div>
                                    <div className="inter-action-body">
                                      <select className="sr-token-select" value={ia.from_token}
                                        disabled={activeStrategy.locked} title="Swap from token"
                                        onChange={(e) => updateInterAction(activeStrategy.id, ia.id, { from_token: e.target.value })}>
                                        {allTokens.map((t) => <option key={t.mint} value={t.mint}>{t.symbol}{t.custom ? ' •' : ''}</option>)}
                                      </select>
                                      <span className="inter-action-arrow">→</span>
                                      <select className="sr-token-select" value={ia.to_token}
                                        disabled={activeStrategy.locked} title="Swap to token"
                                        onChange={(e) => updateInterAction(activeStrategy.id, ia.id, { to_token: e.target.value })}>
                                        {allTokens.map((t) => <option key={t.mint} value={t.mint}>{t.symbol}{t.custom ? ' •' : ''}</option>)}
                                      </select>
                                      <select className="sr-denom-select" value={ia.amount_type}
                                        disabled={activeStrategy.locked} title="Swap amount type"
                                        onChange={(e) => updateInterAction(activeStrategy.id, ia.id, { amount_type: e.target.value as InterRuleAction['amount_type'] })}>
                                        <option value="all">All</option>
                                        <option value="fixed">Fixed</option>
                                        <option value="percent">%</option>
                                      </select>
                                      {ia.amount_type !== 'all' && (
                                        <input className="sr-value" type="number" step="any"
                                          value={ia.amount} disabled={activeStrategy.locked}
                                          placeholder={ia.amount_type === 'percent' ? '%' : 'amount'}
                                          onChange={(e) => updateInterAction(activeStrategy.id, ia.id, { amount: e.target.value })} />
                                      )}
                                      <select className="sr-dep-select" value={ia.condition}
                                        disabled={activeStrategy.locked} title="Swap condition"
                                        onChange={(e) => updateInterAction(activeStrategy.id, ia.id, { condition: e.target.value as InterRuleAction['condition'] })}>
                                        <option value="always">Always</option>
                                        <option value="if_previous_fired">If rule fired</option>
                                        <option value="every_n_trades">Every N trades</option>
                                      </select>
                                      {ia.condition === 'every_n_trades' && (
                                        <input className="sr-value" type="number" min={1} step={1}
                                          value={ia.every_n ?? 1} disabled={activeStrategy.locked}
                                          placeholder="N" title="Fire every N trade fills"
                                          onChange={(e) => updateInterAction(activeStrategy.id, ia.id, { every_n: Number(e.target.value) })} />
                                      )}
                                    </div>
                                    <div className="inter-action-preview">
                                      {fromTok?.symbol ?? '???'} → {toTok?.symbol ?? '???'}
                                      {ia.amount_type === 'all' ? ' (all)' : ia.amount_type === 'percent' ? ` (${ia.amount}%)` : ` (${ia.amount})`}
                                    </div>
                                  </div>
                                );
                              })}

                              {/* ── Insert buttons with connector dot showing next rule's dependency ── */}
                              {!activeStrategy.locked && (
                                <div className="sr-insert-bar">
                                  {(() => {
                                    const nextRule = activeStrategy.rules[idx + 1];
                                    const nextDep = nextRule?.dependency ?? 'none';
                                    const dotClass = nextDep === 'none' ? '' :
                                      nextDep === 'prev_not_filled' ? 'dep-fork' :
                                      nextDep === 'all_above_filled' ? 'dep-block' : 'dep-wait';
                                    return <span className={`sr-insert-connector ${dotClass}`} title={
                                      nextDep === 'none' ? 'Next rule is independent' :
                                      nextDep === 'prev_filled' ? 'Next rule waits for this one to fill' :
                                      nextDep === 'prev_not_filled' ? 'Next rule forks if this did NOT fill' :
                                      nextDep === 'any_above_filled' ? 'Next rule waits for any above' :
                                      'Next rule waits for ALL above'
                                    } />;
                                  })()}
                                  <button className="sr-insert-btn swap"
                                    onClick={() => insertRuleAt(activeStrategy.id, idx, 'swap')}
                                    title="Insert a SWAP rule after this one in the sequence">
                                    + Swap
                                  </button>
                                  <button className="sr-insert-btn send"
                                    onClick={() => insertRuleAt(activeStrategy.id, idx, 'send')}
                                    title="Insert a SEND rule after this one in the sequence">
                                    + Send
                                  </button>
                                  <button className="sr-insert-btn convert"
                                    onClick={() => addInterAction(activeStrategy.id, r.id)}
                                    title="Insert a quick convert/swap action between rules">
                                    ⇄ Convert
                                  </button>
                                  <button className="sr-insert-btn trip-cb"
                                    onClick={() => insertRuleAt(activeStrategy.id, idx, 'trip_circuit')}
                                    title="Insert a circuit-breaker trip rule after this one">
                                    + Trip CB
                                  </button>
                                  <button className="sr-insert-btn trip-kill"
                                    onClick={() => insertRuleAt(activeStrategy.id, idx, 'trip_kill')}
                                    title="Insert a kill-switch trip rule after this one">
                                    + Trip Kill
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                        </div>{/* end firing-pin-cards */}
                      </div>
                      {!activeStrategy.locked && (
                        <div className="strategy-add-rule-bar">
                          <button className="strategy-add-rule-btn chain" onClick={() => addChainSwap(activeStrategy.id)}>
                            + Chain Swap
                          </button>
                          <button className="strategy-add-rule-btn swap" onClick={() => addRule(activeStrategy.id, 'swap')}>
                            + Swap
                          </button>
                          <button className="strategy-add-rule-btn send" onClick={() => addRule(activeStrategy.id, 'send')}>
                            + Send
                          </button>
                          <button className="strategy-add-rule-btn" onClick={() => addRule(activeStrategy.id, 'trip_circuit')} title="Rule that trips the global circuit breaker when price hits">
                            + Trip CB
                          </button>
                          <button className="strategy-add-rule-btn" onClick={() => addRule(activeStrategy.id, 'trip_kill')} title="Rule that engages the global kill switch when price hits">
                            + Trip Kill
                          </button>
                        </div>
                      )}

                      {/* Rule firing order preview */}
                      {activeStrategy.rules.length > 0 && (
                        <div className="strategy-rule-summary">
                          <div className="strategy-section-label">
                            Firing Chain (Sequential)
                          </div>
                          {activeStrategy.rules.filter((r) => r.enabled && (r.value || r.trigger === 'immediate' || r.action === 'send')).map((r, idx) => {
                            const fromTok = r.trade_token ? findToken(r.trade_token)?.symbol : null;
                            const toTok = r.swap_to ? findToken(r.swap_to)?.symbol : null;
                            const watchTok = r.target_token ? findToken(r.target_token)?.symbol : null;
                            const isSend = r.action === 'send';
                            const isChainRule = !!r.chain_group;
                            const dep = r.dependency ?? 'none';
                            const walletLabel = r.wallet_from === 'funding' ? 'Funding' : r.wallet_from === 'cold' ? 'Cold' : r.wallet_from === 'treasury' ? 'Treasury' : null;
                            const armed = r.enabled && r.locked;
                            const slipBps = resolveEffectiveSlippageBps(
                              Number(settings.slippage_bps) || 50,
                              activeStrategy.config.slippage_bps,
                              r.slippage_bps,
                            ).bps;
                            // Format amount: "$5.00" for USD, "0.05 SOL" for SOL, "100 JUP" for token, or "← prev" for chained
                            const amtMode = r.amount_mode ?? 'spend';
                            const amtSym = amtMode === 'spend' ? (fromTok ?? '???') : (toTok ?? '???');
                            const amtVal = r.amount_sol || '0';
                            const isChained = r.amount_source === 'prev_output';
                            const amtDisplay = isChained
                              ? `← prev → ${toTok ?? '???'}`
                              : fromTok === 'USDC' || fromTok === 'USDT'
                                ? `$${parseFloat(amtVal).toFixed(2)}`
                                : `${amtVal} ${amtSym}`;
                            const modeLabel = isChained ? '' : amtMode === 'spend' ? 'spend' : 'receive';
                            // Trigger text: what we're WATCHING (target_token), not necessarily what we're swapping
                            const triggerText = r.trigger === 'immediate' ? 'IMMEDIATE'
                              : r.trigger === 'price_above' ? `${watchTok ?? '???'} ≥ $${parseFloat(r.value || '0').toFixed(2)}`
                              : `${watchTok ?? '???'} ≤ $${parseFloat(r.value || '0').toFixed(2)}`;
                            // Dependency label
                            const depLabel = dep === 'none' ? 'INDEPENDENT' :
                              dep === 'prev_filled' ? '↑ IF PREV FILLED' :
                              dep === 'prev_not_filled' ? '⚡ FORK (prev NOT filled)' :
                              dep === 'any_above_filled' ? '↑ IF ANY FILLED' :
                              '↑ ONLY IF ALL FILLED';
                            // Find inter-actions after this rule
                            const iasAfter = activeStrategy.inter_actions.filter((ia) => ia.after_rule_id === r.id && ia.enabled);
                            return (
                              <div key={r.id}>
                                {/* Chain group start marker */}
                                {isChainRule && r.chain_leg === 'A' && (
                                  <div className="rule-script-line chain-group-start">
                                    <span className="script-chain-badge">⛓ CHAIN SWAP</span>
                                  </div>
                                )}
                                <div className={`rule-script-line ${r.status === 'confirmed' ? 'confirmed' : r.status === 'filled' ? 'filled' : ''} ${armed ? 'armed' : 'unarmed'} ${isChainRule ? 'chain-member' : ''}`}>
                                  <span className={`script-pin-dot ${r.status === 'confirmed' || r.status === 'filled' ? 'pin-green' : r.status === 'active' ? 'pin-amber' : dep !== 'none' ? 'pin-red' : 'pin-dim'}`} />
                                  <span className="script-step-num">{idx + 1}.</span>
                                  {armed ? <span className="script-armed-dot">●</span> : <span className="script-unarmed-dot">○</span>}
                                  {r.notify_user && <span className="script-notify" title="Notifications ON for this rule">🔔</span>}

                                  {isSend ? (
                                    <>
                                      <span className="script-send-label">SEND</span>
                                      <span className="script-amount">{amtDisplay}</span>
                                      <span className="script-wallet"> {r.wallet_from || 'Trading'} → {r.wallet_to || '???'}</span>
                                    </>
                                  ) : (
                                    <>
                                      <span className={isChainRule ? 'script-chain-label' : 'script-swap-label'}>{isChainRule ? `CHAIN ${r.chain_leg ?? ''}` : 'SWAP'}</span>
                                      <span className="script-amount">{modeLabel} {amtDisplay}</span>
                                      <span className="script-pair">{fromTok ?? '???'} → {toTok ?? '???'}</span>
                                    </>
                                  )}

                                  {r.trigger !== 'immediate' && (
                                    <span className="script-trigger">
                                      <span className="script-if">IF</span> {triggerText}
                                    </span>
                                  )}
                                  {r.trigger === 'immediate' && <span className="script-trigger script-immediate">NOW</span>}

                                  <span className={`script-dep-label ${dep === 'prev_not_filled' ? 'fork-alt' : dep === 'none' ? 'independent' : ''}`}>
                                    {depLabel}
                                  </span>

                                  {walletLabel && <span className="script-wallet"> 🔑{walletLabel}</span>}
                                  <span className="script-slippage" title={`Slippage: ${slipBps} bps (${(slipBps / 100).toFixed(1)}%)`}>
                                    {(slipBps / 100).toFixed(1)}%
                                  </span>

                                  {r.status === 'confirmed' && r.tx_signature && (
                                    <span className="script-confirmed" title={r.tx_signature}>
                                      ✓✓ {r.tx_signature.slice(0, 8)}…
                                    </span>
                                  )}
                                  {r.status === 'confirmed' && !r.tx_signature && <span className="script-confirmed"> ✓✓</span>}
                                  {r.status === 'filled' && <span className="script-filled"> ✓ confirming...</span>}
                                </div>
                                {iasAfter.map((ia) => {
                                  const fromSym = findToken(ia.from_token)?.symbol ?? '?';
                                  const toSym = findToken(ia.to_token)?.symbol ?? '?';
                                  return (
                                    <div className="rule-script-line inter-action-line" key={ia.id}>
                                      <span className="script-step-num">⇄</span>
                                      <span className="script-swap-label">SWAP</span> {fromSym} → {toSym}
                                      {ia.amount_type === 'all' ? ' (all)' : ia.amount_type === 'percent' ? ` (${ia.amount}%)` : ` (${ia.amount})`}
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })}
                          <div className="rule-script-line seq-note">
                            <span className="script-loop">Each rule waits for the one above to confirm on-chain before activating (no false fires)</span>
                          </div>
                        </div>
                      )}
                    </>
                </div>
              )}

              {/* ── Price Ladder (Sequential Buy/Sell) ── */}
              {slotSubTab === 'ladder' && (
                <div className="strategy-ladder-content">
                  {!activeStrategy.token_mint && (
                    <div className="empty-state"><span>Select a token above to build a price ladder</span></div>
                  )}

                  {activeStrategy.token_mint && (
                    <>
                      {/* Ladder mode selector */}
                      <div className="ladder-mode-bar">
                        <span className="ladder-mode-label">Execution Mode</span>
                        <div className="ladder-mode-btns">
                          <button className={`ladder-mode-btn ${activeStrategy.ladder_mode === 'off' ? 'active' : ''}`}
                            onClick={() => setLadderMode(activeStrategy.id, 'off')} title="Ladder disabled — use individual rules instead">
                            Off
                          </button>
                          <button className={`ladder-mode-btn ${activeStrategy.ladder_mode === 'once' ? 'active' : ''}`}
                            onClick={() => setLadderMode(activeStrategy.id, 'once')} title="Run ladder once — stop after last step fills">
                            Once →
                          </button>
                          <button className={`ladder-mode-btn ${activeStrategy.ladder_mode === 'loop' ? 'active' : ''}`}
                            onClick={() => setLadderMode(activeStrategy.id, 'loop')} title="Loop mode — restart ladder after last step fills">
                            Loop ⟳
                          </button>
                        </div>
                        {activeStrategy.ladder.length > 0 && (
                          <button className="ladder-reset-btn" onClick={() => resetLadder(activeStrategy.id)} title="Reset all steps to pending">
                            Reset
                          </button>
                        )}
                      </div>

                      {activeStrategy.ladder_mode === 'off' && activeStrategy.ladder.length === 0 && (
                        <div className="ladder-info-box">
                          <strong>Price Ladder</strong> — set exact buy/sell prices in sequence.
                          Each step waits for the previous one to fill before activating.
                          <br />Example: Buy at $0.04 → Sell at $0.038 → Buy at $0.035 → Sell at $0.042
                          <br />Enable &quot;Once&quot; to run through once, or &quot;Loop&quot; to repeat endlessly.
                        </div>
                      )}

                      {/* Ladder steps */}
                      <div className="ladder-steps">
                        {activeStrategy.ladder.map((step, idx) => {
                          const isActive = idx === activeStrategy.ladder_active_step;
                          return (
                            <div className={`ladder-step ${step.status} ${isActive ? 'current' : ''}`} key={step.id}>
                              <div className="ladder-step-num">
                                <span className="ladder-step-idx">{idx + 1}</span>
                                {idx > 0 && <span className="ladder-step-chain">↓</span>}
                              </div>
                              <select className="ladder-step-action" value={step.action} title="Action"
                                onChange={(e) => updateLadderStep(activeStrategy.id, step.id, { action: e.target.value as 'buy' | 'sell' })}>
                                <option value="buy">BUY</option>
                                <option value="sell">SELL</option>
                              </select>
                              <span className="ladder-step-at">@</span>
                              <span className="ladder-step-dollar">$</span>
                              <input className="ladder-step-price" type="number" step="any" placeholder="price"
                                value={step.price} title="Trigger price (USD)"
                                onChange={(e) => updateLadderStep(activeStrategy.id, step.id, { price: e.target.value })} />
                              <input className="ladder-step-amount" type="number" step="0.01" placeholder={activeStrategy.denomination ?? 'SOL'}
                                value={step.amount_sol} title={`Amount in ${activeStrategy.denomination ?? 'SOL'}`}
                                onChange={(e) => updateLadderStep(activeStrategy.id, step.id, { amount_sol: e.target.value })} />
                              <span className="ladder-step-unit">{activeStrategy.denomination ?? 'SOL'}</span>
                              <span className={`ladder-step-status ${step.status}`}>
                                {step.status === 'filled' ? '✓' : step.status === 'active' ? '●' : step.status === 'skipped' ? '—' : '○'}
                              </span>
                              <div className="ladder-step-controls">
                                <button className="ladder-move-btn" onClick={() => moveLadderStep(activeStrategy.id, step.id, 'up')}
                                  disabled={idx === 0} title="Move up">▲</button>
                                <button className="ladder-move-btn" onClick={() => moveLadderStep(activeStrategy.id, step.id, 'down')}
                                  disabled={idx === activeStrategy.ladder.length - 1} title="Move down">▼</button>
                                <button className="ladder-delete-btn" onClick={() => deleteLadderStep(activeStrategy.id, step.id)} title="Remove step">×</button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <button className="strategy-add-rule-btn" onClick={() => addLadderStep(activeStrategy.id)}>
                        + Add Step
                      </button>

                      {/* Ladder preview */}
                      {activeStrategy.ladder.length > 0 && (
                        <div className="strategy-rule-summary">
                          <div className="strategy-section-label">Ladder Preview</div>
                          {activeStrategy.ladder.map((step, idx) => {
                            const symbol = activeTokenInfo?.symbol ?? shortMint(activeStrategy.token_mint);
                            return (
                              <div className={`rule-script-line ${step.status === 'filled' ? 'filled' : ''}`} key={step.id}>
                                <span className="script-step-num">{idx + 1}.</span>
                                {idx > 0 && <span className="script-wait">WAIT FOR #{idx}</span>}
                                <span className="script-then">{step.action.toUpperCase()}</span> {step.amount_sol} {activeStrategy.denomination ?? 'SOL'} of {symbol}
                                <span className="script-if"> @ ${step.price || '???'}</span>
                                {step.status === 'filled' && <span className="script-filled"> ✓ FILLED</span>}
                              </div>
                            );
                          })}
                          {activeStrategy.ladder_mode === 'loop' && (
                            <div className="rule-script-line loop-indicator">
                              <span className="script-loop">⟳ LOOP — restart from step 1 after last step fills</span>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* ── Strategy Config ── */}
              {slotSubTab === 'config' && (
                <div className="strategy-config-content">
                  {/* ── Wallet Lock ── */}
                  <div className="strategy-section-label">
                    Wallet Connection
                    <Tip text="Which wallet this strategy trades from. Currently all strategies use the main trading wallet." />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Wallet</span>
                    <span className="strategy-wallet-lock">
                      <span className="strategy-wallet-lock-icon">🔒</span>
                      <span className="strategy-wallet-lock-label">Trading Wallet</span>
                    </span>
                  </div>

                  <div className="strategy-section-label">
                    Trade Limits
                    <Tip text="Per-strategy caps. Cannot exceed the global max trade and slippage in Settings (this panel clamps on save)." />
                  </div>
                  <p className="strategy-global-cap-hint">
                    Global ceilings: slippage ≤ {settings.slippage_bps} bps
                    {settings.max_trade_size_sol ? ` · trade ≤ ${settings.max_trade_size_sol} SOL` : ''}
                    {settings.max_priority_fee_lamports ? ` · priority ≤ ${settings.max_priority_fee_lamports} L` : ''}.
                  </p>
                  <div className="setting-row">
                    <span className="setting-key">Max Trade (SOL) <Tip text="Per-strategy cap per order. By default may not exceed global max trade in Settings; lower is always allowed. Enable 'Override global caps' below to use this value verbatim." /></span>
                    <input className="setting-input" type="number" min={0} step={0.01} title="Max trade size per single order"
                      value={activeStrategy.config.max_trade_sol}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'max_trade_sol', Number(e.target.value))} />
                  </div>
                  {/* Opt-in escape hatch. Only takes effect when the strategy is armed + locked + GO'd
                      (page.tsx checks all three before passing allowOverride=true into resolveMaxTradeSol).
                      The 3-locks + arm + GO sequence IS the operator's consent. Surfaced as a yellow
                      chip on the TRADING IN MOTION banner so it cannot be silently forgotten. */}
                  <div className="setting-row">
                    <span className="setting-key">Override global caps <Tip text="When ON: this strategy's Max Trade / Slippage / Priority replace the global Settings ceilings (instead of being clamped down). Only takes effect after 3-lock + arm + GO. A yellow override chip appears on the TRADING IN MOTION banner whenever it is active." /></span>
                    <div className={`setting-toggle ${activeStrategy.config.override_global_caps ? 'on' : ''}`}
                      role="switch" aria-checked={activeStrategy.config.override_global_caps ? 'true' : 'false'}
                      title="Allow this strategy's caps to exceed the global Settings ceiling"
                      onClick={() => updateStrategyConfig(activeStrategy.id, 'override_global_caps', !activeStrategy.config.override_global_caps)} />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Max Positions <Tip text="Max open positions FOR THIS STRATEGY. Prevents repeated firing on the same token. Spread: 2nd attempt retries the same tx, doesn't open new." /></span>
                    <input className="setting-input" type="number" min={1} max={10} step={1} title="Max open positions for this strategy"
                      value={activeStrategy.config.max_positions}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'max_positions', Number(e.target.value))} />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Default slippage (bps) <Tip text="Strategy default in basis points. A rule can set its own; both are always clamped to the global slippage max in Settings. Higher = more likely to land, worse price." /></span>
                    <input className="setting-input" type="number" min={1} max={5000} title="Default slippage in basis points (≤ global max)"
                      value={activeStrategy.config.slippage_bps}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'slippage_bps', Number(e.target.value))} />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Priority (lamports) <Tip text="Optional total priority fee in lamports for Jupiter’s assembled tx. 0 = let Jupiter auto-prioritize. Not a MEV/Jito tip — those are not sent from this app. Capped by global max in Settings if set." /></span>
                    <input className="setting-input" type="number" min={0} max={20_000_000} step={1000} title="Max lamports (0 = auto)"
                      value={activeStrategy.config.priority_fee_lamports ?? 0}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'priority_fee_lamports', Number(e.target.value))} />
                  </div>
                  {activeStrategy.rules.some((r) => r.slippage_bps > 0) && (
                    <div className="strategy-per-rule-override-hint" role="note">
                      <span className="strategy-per-rule-override-title">Per-rule slippage (not default above)</span>
                      <ul>
                        {activeStrategy.rules.filter((r) => r.slippage_bps > 0).map((r, i) => (
                          <li key={r.id}>
                            Rule {i + 1}: {r.slippage_bps} bps (effective ≤ {settings.slippage_bps} bps global)
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="setting-row">
                    <span className="setting-key">Adaptive Polling <Tip text="Speed up price checks (4x) when price is within 2% of a trigger threshold. Catches exact entry/exit points." /></span>
                    <div className={`setting-toggle ${activeStrategy.config.adaptive_poll !== false ? 'on' : ''}`}
                      role="switch" aria-checked={activeStrategy.config.adaptive_poll !== false ? 'true' : 'false'}
                      title="Toggle adaptive polling"
                      onClick={() => updateStrategyConfig(activeStrategy.id, 'adaptive_poll', !(activeStrategy.config.adaptive_poll !== false))} />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Confirm Price <Tip text="Re-check spot price after trigger fires, before submitting transaction. Skips trade if price moved outside slippage range (prevents stale fills)." /></span>
                    <div className={`setting-toggle ${activeStrategy.config.confirm_before_trade !== false ? 'on' : ''}`}
                      role="switch" aria-checked={activeStrategy.config.confirm_before_trade !== false ? 'true' : 'false'}
                      title="Toggle price confirmation"
                      onClick={() => updateStrategyConfig(activeStrategy.id, 'confirm_before_trade', !(activeStrategy.config.confirm_before_trade !== false))} />
                  </div>

                  <div className="strategy-section-label">
                    Risk
                    <Tip text="Automatic risk controls. Stop loss sells if price drops X%. Take profit sells if price rises X%. Trailing stop follows the price up." />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Stop Loss % <Tip text="Auto-sell if position drops this % from entry. 0 = disabled." /></span>
                    <input className="setting-input" type="number" min={0} max={100} step={0.5} title="Stop loss percentage from entry"
                      value={activeStrategy.config.stop_loss_pct}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'stop_loss_pct', Number(e.target.value))} />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Take Profit % <Tip text="Auto-sell if position gains this %. 0 = disabled." /></span>
                    <input className="setting-input" type="number" min={0} max={1000} step={0.5} title="Take profit percentage from entry"
                      value={activeStrategy.config.take_profit_pct}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'take_profit_pct', Number(e.target.value))} />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Trailing Stop % <Tip text="Moves stop-loss up as price rises. Locks in gains. 0 = disabled." /></span>
                    <input className="setting-input" type="number" min={0} max={50} step={0.1} title="Trailing stop percentage"
                      value={activeStrategy.config.trailing_stop_pct}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'trailing_stop_pct', Number(e.target.value))} />
                  </div>

                  <div className="strategy-section-label">DCA</div>
                  <div className="setting-row">
                    <span className="setting-key">DCA</span>
                    <div className={`setting-toggle ${activeStrategy.config.dca_enabled ? 'on' : ''}`}
                      role="switch" aria-checked={activeStrategy.config.dca_enabled ? 'true' : 'false'} aria-label="DCA toggle" tabIndex={0}
                      onClick={() => updateStrategyConfig(activeStrategy.id, 'dca_enabled', !activeStrategy.config.dca_enabled)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') updateStrategyConfig(activeStrategy.id, 'dca_enabled', !activeStrategy.config.dca_enabled); }} />
                  </div>
                  {activeStrategy.config.dca_enabled && (
                    <>
                      <div className="setting-row">
                        <span className="setting-key">Interval</span>
                        <div className="setting-input-group">
                          <input className="setting-input" type="number" min={1} step={1} title="DCA interval minutes"
                            value={activeStrategy.config.dca_interval_min}
                            onChange={(e) => updateStrategyConfig(activeStrategy.id, 'dca_interval_min', Number(e.target.value))} />
                          <span className="setting-unit">min</span>
                        </div>
                      </div>
                      <div className="setting-row">
                        <span className="setting-key">Amount</span>
                        <div className="setting-input-group">
                          <input className="setting-input" type="number" min={0} step={0.01} title="DCA amount SOL"
                            value={activeStrategy.config.dca_amount_sol}
                            onChange={(e) => updateStrategyConfig(activeStrategy.id, 'dca_amount_sol', Number(e.target.value))} />
                          <span className="setting-unit">SOL</span>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* ── Strategy Log (filtered to this strategy) ── */}
              {slotSubTab === 'log' && (
                <div className="autopilot-botlog">
                  {botLogs.filter((e) => e.strategyId === activeStrategy.id).length === 0 ? (
                    <div className="empty-state"><span>No activity for this strategy yet</span></div>
                  ) : (
                    <div className="bot-alerts-list">
                      {botLogs.filter((e) => e.strategyId === activeStrategy.id).map((e) => {
                        const time = new Date(e.ts).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
                        return (
                          <div className={`bot-log-entry ${LEVEL_CLASSES[e.level] ?? ''}`} key={e.id}>
                            <span className="bot-log-time">{time}</span>
                            <span className={`bot-log-level ${LEVEL_CLASSES[e.level] ?? ''}`}>{LEVEL_LABELS[e.level] ?? e.level}</span>
                            <span className="bot-log-msg">{e.message}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════ */}
      {/* ── BOT LOG VIEW (all strategies) ────── */}
      {/* ════════════════════════════════════════ */}
      {subView === 'botlog' && (
        <div className="autopilot-botlog">
          <div className="bot-alerts-filters">
            {(['all', 'trade', 'error', 'warn', 'info', 'system'] as const).map((f) => (
              <button key={f} className={`bot-filter-btn ${logFilter === f ? 'active' : ''}`} onClick={() => setLogFilter(f)}>
                {f === 'all' ? 'All' : f.toUpperCase()}
              </button>
            ))}
            {botLogs.length > 0 && <button className="autopilot-btn" onClick={onClearBotLogs}>Clear</button>}
          </div>
          {filteredLogs.length === 0 ? (
            <div className="empty-state">
              <span>{logFilter === 'all' ? 'No bot activity yet' : `No ${logFilter} entries`}</span>
            </div>
          ) : (
            <div className="bot-alerts-list">
              {filteredLogs.map((e) => {
                const time = new Date(e.ts).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
                return (
                  <div className={`bot-log-entry ${LEVEL_CLASSES[e.level] ?? ''}`} key={e.id}>
                    <span className="bot-log-time">{time}</span>
                    <span className={`bot-log-level ${LEVEL_CLASSES[e.level] ?? ''}`}>{LEVEL_LABELS[e.level] ?? e.level}</span>
                    <span className="bot-log-source">{e.source}</span>
                    <span className="bot-log-msg">{e.message}</span>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>
          )}
        </div>
      )}

      {subView === 'aplog' && (
        <div className="autopilot-botlog">
          <p className="launchpad-desc" style={{ margin: '0 0 8px' }}>
            Autopilot-only run log: <strong>SSE/price stream</strong> status lines plus <strong>evaluator and tick</strong> bot lines while <strong>global mode = Autopilot</strong>. Not the bottom Event log. In dev, also copied to <code>console.log(&apos;[AP]&apos;, …)</code>.
          </p>
          {apRunLogs.length > 0 && <button className="autopilot-btn" onClick={onClearApRunLogs} style={{ marginBottom: 8 }}>Clear A.P. Run</button>}
          {apRunLogs.length === 0 ? (
            <div className="empty-state"><span>Switch to Autopilot mode and arm strategies — activity will land here</span></div>
          ) : (
            <div className="bot-alerts-list">
              {apRunLogs.map((e) => {
                const time = new Date(e.ts).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
                return (
                  <div className={`bot-log-entry ${LEVEL_CLASSES[e.level] ?? ''}`} key={e.id}>
                    <span className="bot-log-time">{time}</span>
                    <span className="bot-log-source">{e.source}</span>
                    <span className="bot-log-msg">{e.message}</span>
                    {e.detail && <pre style={{ fontSize: 10, margin: '4px 0 0', opacity: 0.85 }}>{JSON.stringify(e.detail)}</pre>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════ */}
      {/* ── LAUNCHPAD VIEW ───────────────────── */}
      {/* ════════════════════════════════════════ */}
      {subView === 'launchpad' && (
        <div className="strategy-launchpad">
          <div className="launchpad-header">
            <span className="launchpad-title">Bot Launchpad</span>
            <span className="launchpad-desc">Review and arm strategies here. This is the only place to arm/disarm. Each armed strategy runs independently.</span>
          </div>

          {/* ── Effective-mode banner: "armed" alone doesn't fire trades. What actually fires depends on the global execution mode. ── */}
          <div className={`launchpad-effective launchpad-effective-${executionMode}${executionMode === 'autopilot' && !dryRun ? ' live' : ''}`}>
            {executionMode === 'observe' && (
              <>
                <strong>👁 WATCH · Silent</strong> — armed strategies track prices and log rule hits only.
                <em> No alerts will fire. No trades will execute — not even simulate.</em>
                {' '}To see simulated fills, choose <strong>TRADE</strong> (Autopilot) with <strong>SIMULATE</strong> on.
              </>
            )}
            {executionMode === 'alert' && (
              <>
                <strong>🔔 WATCH · Notify</strong> — armed strategies track prices and push toast/browser notifications when rules trigger.
                <em> No trades will execute.</em>
                {' '}Switch to <strong>TRADE</strong> (Autopilot) to actually fire swaps.
              </>
            )}
            {executionMode === 'autopilot' && dryRun && (
              <>
                <strong>🧪 Autopilot · Simulate</strong> — armed strategies fetch real Jupiter quotes and log simulated fills.
                <em> No SOL leaves your wallet.</em>
              </>
            )}
            {executionMode === 'autopilot' && !dryRun && (
              <>
                <strong>🔴 AUTOPILOT LIVE</strong> — armed strategies will <em>actually swap real SOL</em> via Jupiter when rules trigger. This is live trading.
              </>
            )}
          </div>

          {launchpadPreflight && (() => {
            const lp = launchpadPreflight as {
              preflightOk?: boolean;
              canSign?: boolean;
              signingHostBlocked?: boolean;
              hardStop?: boolean;
              wallet?: { tradingKeyConfigured?: boolean; tradingSol?: number | null };
            };
            const plainOk = Boolean(lp.preflightOk);
            const signingBlockedHere = Boolean(lp.signingHostBlocked);
            return (
            <div
              className="launchpad-preflight-strip"
              style={{
                margin: '8px 0 0',
                padding: '10px 12px',
                borderRadius: 8,
                fontSize: 12,
                border: '1px solid var(--border-subtle, #333)',
                background: plainOk ? 'rgba(0, 90, 60, 0.25)' : 'rgba(90, 50, 0, 0.3)',
              }}
            >
              <div className="launchpad-preflight-main">
                <strong>Signing</strong>
                {plainOk
                  ? ' — ready (kill switch, breaker, and mode still apply).'
                  : signingBlockedHere
                    ? ' — read-only here. Use Simulate, or open the trading host to arm LIVE.'
                    : ' — not ready. Check kill switch, breaker, and wallet key.'}
              </div>
              <details style={{ marginTop: 6 }}>
                <summary style={{ cursor: 'pointer', fontSize: 11, opacity: 0.7 }}>diagnostics</summary>
                <div className="launchpad-preflight-telemetry" aria-label="Signing check fields" style={{ marginTop: 4 }}>
                  canSign={String(lp.canSign)}
                  {' · '}
                  tradingKey={String(lp.wallet?.tradingKeyConfigured)}
                  {' · '}
                  SOL={lp.wallet?.tradingSol == null ? '—' : lp.wallet.tradingSol.toFixed(4)}
                  {' · '}
                  hardStop={String(lp.hardStop)}
                  {' · '}
                  hostBlocked={String(signingBlockedHere)}
                </div>
              </details>
            </div>
            );
          })()}

          {/* Arm confirmation dialog */}
          {confirmArm && (() => {
            const cs = strategies.find((s) => s.id === confirmArm.id);
            if (!cs) return null;
            const cTok = cs.token_mint ? findToken(cs.token_mint) : null;
            const cRules = cs.rules.filter((r) => r.enabled && r.value);
            return (
              <div className="launchpad-confirm-overlay">
                <div className="launchpad-confirm-dialog">
                  <div className="launchpad-confirm-title">
                    {confirmArm.action === 'arm' ? '⚡ Confirm Arm Strategy' : '🛑 Confirm Disarm'}
                  </div>
                  {confirmArm.action === 'arm' ? (
                    <div className="launchpad-confirm-body">
                      <p>You are about to arm <strong>{cs.name}</strong>.</p>
                      {cTok && <p>Token: <strong>{cTok.symbol}</strong> ({cTok.name})</p>}
                      <p>Rules: <strong>{cRules.length}</strong> active · Denomination: <strong>{cs.denomination ?? 'SOL'}</strong></p>
                      <p>Max trade: <strong>{cs.config.max_trade_sol} {cs.denomination ?? 'SOL'}</strong> · Slippage: <strong>{cs.config.slippage_bps} bps</strong></p>
                      <p>Priority Fee: <strong>{cs.config.priority_fee_lamports ? `${cs.config.priority_fee_lamports} lamports` : 'auto'}</strong> · Adaptive Poll: <strong>{cs.config.adaptive_poll !== false ? 'ON' : 'OFF'}</strong> · Confirm Price: <strong>{cs.config.confirm_before_trade !== false ? 'ON' : 'OFF'}</strong></p>
                      {!dryRun && executionMode === 'autopilot' && (
                        <div className="launchpad-confirm-warning">
                          ⚠️ <strong>LIVE TRADING</strong> — This strategy will execute real Jupiter swaps with real SOL.
                        </div>
                      )}
                      {dryRun && (
                        <div className="launchpad-confirm-info">
                          🧪 Simulate — quotes only, no signed transaction.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="launchpad-confirm-body">
                      <p>Disarming <strong>{cs.name}</strong>. Strategy will stop firing.</p>
                    </div>
                  )}
                  <div className="launchpad-confirm-actions">
                    <button className="launchpad-confirm-cancel" onClick={() => setConfirmArm(null)}>Cancel</button>
                    <button className={`launchpad-confirm-ok ${confirmArm.action === 'arm' && !dryRun ? 'danger' : ''}`}
                      onClick={() => {
                        if (confirmArm.action === 'arm') {
                          updateStrategy(confirmArm.id, { armed: true, locked_network: networkMode });
                        } else {
                          // Disarm clears the GO clock too \u2014 a strategy must be re-armed AND re-GO'd to fire again.\n                          updateStrategy(confirmArm.id, { armed: false, locked_network: undefined, started_at: undefined });
                        }
                        setConfirmArm(null);
                      }}>
                      {confirmArm.action === 'arm' ? (dryRun ? 'ARM (Simulate)' : 'ARM — CONFIRM') : 'DISARM'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="launchpad-grid">
            {strategies.map((s) => {
              const enabledRules = s.rules.filter((r) => r.enabled);
              const armedRules = s.rules.filter((r) => r.enabled && r.locked);
              const ready = armedRules.length > 0 && s.locked;
              /** Autopilot + LIVE: the server for this page must be able to sign. */
              const needsSigningHostToArm = executionMode === 'autopilot' && !dryRun;
              const lp = launchpadPreflight as { preflightOk?: boolean; error?: string } | null;
              const preflightPending = subView === 'launchpad' && needsSigningHostToArm && launchpadPreflight == null;
              const preflightHostOk = Boolean(lp && !lp.error && lp.preflightOk);
              const hostBlocksLiveArm = needsSigningHostToArm && (preflightPending || !preflightHostOk);
              const ladderActive = s.ladder_mode !== 'off' && s.ladder.length > 0;

              // "Clear for Launch" checklist stages
              const swapRules = enabledRules.filter((r) => r.action === 'swap');
              const priceRules = enabledRules.filter((r) => r.trigger !== 'immediate');
              const tokensLockedCount = swapRules.filter((r) => r.tokens_locked).length;
              const triggersLockedCount = priceRules.filter((r) => r.target_locked).length;
              const rulesLockedCount = enabledRules.filter((r) => r.locked).length;
              const launchChecklist = [
                { key: 'rules-on', label: 'Rules Enabled', pass: enabledRules.length > 0, info: `${enabledRules.length} / ${s.rules.length}` },
                { key: 'tokens', label: 'Quote Tokens Locked', pass: swapRules.length === 0 || tokensLockedCount === swapRules.length, info: swapRules.length > 0 ? `${tokensLockedCount}/${swapRules.length}` : 'n/a' },
                { key: 'triggers', label: 'Triggers Locked', pass: priceRules.length === 0 || triggersLockedCount === priceRules.length, info: priceRules.length > 0 ? `${triggersLockedCount}/${priceRules.length}` : 'n/a' },
                { key: 'rules-lock', label: 'Rules Locked', pass: enabledRules.length > 0 && rulesLockedCount === enabledRules.length, info: `${rulesLockedCount}/${enabledRules.length}` },
                { key: 'strat-lock', label: 'Strategy Locked', pass: s.locked, info: s.locked ? '🔒' : '🔓' },
              ];
              const allClear = launchChecklist.every((c) => c.pass);

              // Wallet balance warnings: check if armed rules' amounts exceed known balances
              const balanceWarnings: string[] = [];
              if (walletBalances && armedRules.length > 0) {
                // Sum SOL needed per wallet
                const walletNeeds: Record<string, number> = {};
                for (const r of armedRules) {
                  if (r.action === 'swap' && r.amount_source === 'prev_output') continue;
                  const wKey = r.wallet_from || 'trading';
                  const amt = parseFloat(r.amount_sol) || 0;
                  if (amt > 0 && (r.denomination === 'SOL' || !r.denomination)) {
                    walletNeeds[wKey] = (walletNeeds[wKey] || 0) + amt;
                  }
                }
                for (const [wKey, needed] of Object.entries(walletNeeds)) {
                  // Only warn when we actually know this wallet's balance.
                  // Previously fell back to walletBalances['trading'] which
                  // produced false "insufficient" warnings against the wrong
                  // wallet (e.g. a funding-wallet rule compared to trading
                  // wallet balance). Better to skip the warning than mislead.
                  const bal = walletBalances[wKey];
                  if (bal !== undefined && needed > bal) {
                    const label = wKey === 'trading' ? 'Trading' : wKey.charAt(0).toUpperCase() + wKey.slice(1);
                    balanceWarnings.push(`${label} wallet needs ${needed.toFixed(4)} SOL but has ${bal.toFixed(4)}`);
                  }
                }
              }

              // Check for rules with incomplete config
              const incompleteRules = armedRules.filter((r) => {
                if (r.action === 'swap' && (!r.trade_token || !r.swap_to)) return true;
                if (r.action === 'send' && (!r.trade_token || !r.wallet_to)) return true;
                if (r.action === 'swap' && r.trigger !== 'immediate' && !r.value) return true;
                if ((r.action === 'trip_circuit' || r.action === 'trip_kill') && r.trigger !== 'immediate' && !r.value) return true;
                return false;
              });
              return (
                <div className={`launchpad-card ${ready ? 'ready' : ''} ${s.armed ? 'armed' : ''} ${hostBlocksLiveArm && ready && !s.armed ? 'host-warn' : ''}`} key={s.id}>
                  <div className="launchpad-card-header">
                    <span className="launchpad-slot-num">{s.id}</span>
                    <span className="launchpad-card-name">{s.name}</span>
                    {s.armed && <span className="launchpad-armed-badge">ARMED</span>}
                    {!s.armed && ready && preflightPending && needsSigningHostToArm && (
                      <span className="launchpad-ready-badge pending" title="Signing check loading">HOST…</span>
                    )}
                    {!s.armed && ready && !preflightPending && needsSigningHostToArm && !preflightHostOk && (
                      <span className="launchpad-ready-badge host-blocked" title="This website’s server can’t sign LIVE here. Use Simulate, or open the app on your trading box.">
                        NO HOST
                      </span>
                    )}
                    {!s.armed && ready && (!needsSigningHostToArm || preflightHostOk) && !preflightPending && (
                      <span className="launchpad-ready-badge go" title="Checklist + locks OK — you may ARM (respects mode)">
                        GO
                      </span>
                    )}
                  </div>
                  <div className="launchpad-card-body">

                    {/* Wallet */}
                    <div className="launchpad-row">
                      <span className="launchpad-label">Wallet</span>
                      <span className="launchpad-value launchpad-wallet" title={s.wallet_address || 'Default trading wallet'}>
                        🔒 {s.wallet_address ? `${s.wallet_address.slice(0, 6)}..${s.wallet_address.slice(-4)}` : 'Trading Wallet'}
                      </span>
                    </div>

                    {/* Network confirmation row */}
                    <div className="launchpad-row">
                      <span className="launchpad-label">Network</span>
                      <span className={`launchpad-value ${s.armed && s.locked_network && s.locked_network !== networkMode ? 'risk-red' : ''}`}>
                        {s.armed && s.locked_network
                          ? `🔒 ${s.locked_network.toUpperCase()}${s.locked_network !== networkMode ? ' ⚠ MISMATCH' : ''}`
                          : networkMode.toUpperCase()}
                      </span>
                    </div>

                    {/* Separator */}
                    <div className="launchpad-divider" />
                    <div className="launchpad-row">
                      <span className="launchpad-label">Mode</span>
                      <span className="launchpad-value">Sequential →</span>
                    </div>
                    <div className="launchpad-row">
                      <span className="launchpad-label">Rules</span>
                      <span className="launchpad-value">{armedRules.length} armed / {enabledRules.length} on / {s.rules.length} total</span>
                    </div>
                    <div
                      className="launchpad-sequence"
                      title="On your marks: checklist → rule locks & strategy lock → this page can sign? (LIVE only) → ARM"
                    >
                      <span className={`seq-dot ${allClear ? 'on' : ''}`}>①</span>
                      <span className="seq-join">·</span>
                      <span className={`seq-dot ${ready ? 'on' : ''}`}>②</span>
                      <span className="seq-join">·</span>
                      <span
                        className={`seq-dot ${
                          !needsSigningHostToArm ? 'na' : preflightHostOk ? 'on' : preflightPending ? 'wait' : 'bad'
                        }`}
                        title={!needsSigningHostToArm ? 'Not required in this mode' : 'Can this app’s server sign LIVE? (keys in that process)'}
                      >
                        ③
                      </span>
                      <span className="seq-join">·</span>
                      <span className={`seq-dot ${s.armed ? 'on' : ''}`}>④</span>
                      <span className="seq-legend">marks → lock → host → arm</span>
                    </div>
                    {ladderActive && (
                      <div className="launchpad-row">
                        <span className="launchpad-label">Ladder</span>
                        <span className="launchpad-value">{s.ladder.length} steps · {s.ladder_mode === 'loop' ? '⟳ Loop' : '→ Once'}</span>
                      </div>
                    )}

                    {/* Rules detail list */}
                    {armedRules.length > 0 && (
                      <div className="launchpad-rules-preview">
                        {armedRules.slice(0, 4).map((r) => {
                          const globalN = s.rules.findIndex((x) => x.id === r.id) + 1;
                          const act =
                            r.action === 'swap' ? 'SWAP'
                              : r.action === 'send' ? 'SEND'
                                : r.action === 'trip_circuit' ? 'TRIP·CB'
                                  : r.action === 'trip_kill' ? 'TRIP·KILL' : 'RULE';
                          return (
                            <div className="launchpad-rule-line" key={r.id}>
                              <span className="launchpad-rule-num">{globalN}.</span>
                              <span className={`launchpad-rule-action ${r.action}`}>{act}</span>
                              <span className="launchpad-rule-text">{formatLaunchpadRuleFullLine(s, r)}</span>
                            </div>
                          );
                        })}
                        {armedRules.length > 4 && (
                          <div className="launchpad-rule-line more">+{armedRules.length - 4} more rules</div>
                        )}
                      </div>
                    )}

                    {/* Separator */}
                    <div className="launchpad-divider" />

                    {/* Config summary */}
                    <div className="launchpad-row">
                      <span className="launchpad-label">Max Trade</span>
                      <span className="launchpad-value">{s.config.max_trade_sol} {s.denomination ?? 'SOL'}</span>
                    </div>
                    <div className="launchpad-row">
                      <span className="launchpad-label">Slippage</span>
                      <span className="launchpad-value">{s.config.slippage_bps} bps</span>
                    </div>
                    <div className="launchpad-row">
                      <span className="launchpad-label">Priority Fee</span>
                      <span className="launchpad-value">{s.config.priority_fee_lamports ? `${s.config.priority_fee_lamports} lamports` : 'auto'}</span>
                    </div>
                    <div className="launchpad-row">
                      <span className="launchpad-label">Adaptive Poll</span>
                      <span className="launchpad-value">{s.config.adaptive_poll !== false ? '⚡ ON' : 'OFF'}</span>
                    </div>
                    <div className="launchpad-row">
                      <span className="launchpad-label">Confirm Price</span>
                      <span className="launchpad-value">{s.config.confirm_before_trade !== false ? '✓ ON' : 'OFF'}</span>
                    </div>
                    <div className="launchpad-row">
                      <span className="launchpad-label">Max Positions</span>
                      <span className="launchpad-value">{s.config.max_positions}</span>
                    </div>
                    {s.config.stop_loss_pct > 0 && (
                      <div className="launchpad-row">
                        <span className="launchpad-label">Stop Loss</span>
                        <span className="launchpad-value risk-red">{s.config.stop_loss_pct}%</span>
                      </div>
                    )}
                    {s.config.take_profit_pct > 0 && (
                      <div className="launchpad-row">
                        <span className="launchpad-label">Take Profit</span>
                        <span className="launchpad-value risk-green">{s.config.take_profit_pct}%</span>
                      </div>
                    )}
                    {s.config.trailing_stop_pct > 0 && (
                      <div className="launchpad-row">
                        <span className="launchpad-label">Trailing Stop</span>
                        <span className="launchpad-value">{s.config.trailing_stop_pct}%</span>
                      </div>
                    )}
                    {s.config.dca_enabled && (
                      <div className="launchpad-row">
                        <span className="launchpad-label">DCA</span>
                        <span className="launchpad-value">{s.config.dca_amount_sol} SOL / {s.config.dca_interval_min}m</span>
                      </div>
                    )}
                  </div>
                  <div className="launchpad-card-footer">
                    {/* "Clear for Launch" staged readiness checklist */}
                    {!s.armed && (
                      <div className={`launch-checklist ${allClear ? 'all-clear' : ''}`}>
                        <div className="launch-checklist-title">{allClear ? '✓ CLEAR FOR LAUNCH' : 'LAUNCH CHECKLIST'}</div>
                        <div className="launch-checklist-items">
                          {launchChecklist.map((c) => (
                            <div className={`launch-check-item ${c.pass ? 'pass' : 'fail'}`} key={c.key}>
                              <span className="launch-check-icon">{c.pass ? '✅' : '⬜'}</span>
                              <span className="launch-check-label">{c.label}</span>
                              <span className="launch-check-info">{c.info}</span>
                            </div>
                          ))}
                        </div>
                        <div className="launch-checklist-bar">
                          <div className="launch-checklist-fill" style={{ width: `${(launchChecklist.filter(c => c.pass).length / launchChecklist.length) * 100}%` }} />
                        </div>
                      </div>
                    )}
                    {balanceWarnings.length > 0 && (
                      <div className="launchpad-warnings">
                        {balanceWarnings.map((w, wi) => (
                          <div className="launchpad-warning-line" key={wi}>⚠️ {w}</div>
                        ))}
                      </div>
                    )}
                    {/* Incomplete rule warnings */}
                    {incompleteRules.length > 0 && (
                      <div className="launchpad-warnings">
                        <div className="launchpad-warning-line">⚠️ {incompleteRules.length} armed rule(s) have incomplete config (missing token/destination/trigger)</div>
                      </div>
                    )}
                    {!ready && (
                      <span className="launchpad-status not-ready">
                        {!s.rules.filter((r) => r.enabled).length ? 'No enabled rules' : !armedRules.length ? 'No armed rules (ON + LOCK)' : !s.locked ? '🔓 Strategy not locked' : ''}
                      </span>
                    )}
                    {ready && !s.armed && (
                      <span className="launchpad-status ready">
                        <span className="status-dot green" />
                        {hostBlocksLiveArm && needsSigningHostToArm
                          ? '🔒 Locked — open this app on the machine with the key to ARM LIVE, or use SIMULATE on this URL'
                          : '🔒 Locked & ready to ARM'}
                      </span>
                    )}
                    {ready && s.armed && (
                      <span className="launchpad-status armed-live">
                        <span className="status-dot green pulse" />
                        {executionMode === 'observe' ? 'Armed · OBSERVE only (no fire)' :
                         executionMode === 'alert'   ? 'Armed · NOTIFY only (no trades)' :
                         dryRun ? 'Armed · Sim' : 'Armed · LIVE'}
                      </span>
                    )}
                    {/* ── Fire-readiness ladder + GO / STOP ──────────────────
                        FIRE is the master switch. Clicking it auto-flips
                        executionMode to 'autopilot' (TRADE) — the user does
                        not need to manually click TRADE in the top bar. The
                        WATCH/TRADE/SIM/LIVE buttons up top are now read-outs
                        of state, not pre-requisites for firing. */}
                    {s.armed && (() => {
                      const hasArmedRules = armedRules.length > 0;
                      const isRunning = !!s.started_at;
                      const fireSteps: { label: string; pass: boolean; hint: string }[] = [
                        { label: 'Locked', pass: s.locked, hint: 'Strategy lock — toggle in Strategies tab' },
                        { label: 'Armed', pass: s.armed, hint: 'You are here' },
                        { label: 'Rules ON+LOCK', pass: hasArmedRules, hint: 'Enable + lock at least one rule' },
                        { label: 'Clock', pass: isRunning, hint: 'Click ▶ FIRE to start the per-strategy clock and auto-engage TRADE mode' },
                      ];
                      const fireReady = fireSteps.slice(0, 3).every((st) => st.pass);
                      const blockingHint = fireSteps.find((st) => !st.pass)?.hint ?? '';
                      return (
                        <div className={`launchpad-fire-block ${isRunning ? 'running' : fireReady ? 'fire-ready' : 'fire-blocked'}`}>
                          <div className="launchpad-fire-ladder">
                            {fireSteps.map((st) => (
                              <span
                                key={st.label}
                                className={`launchpad-fire-step ${st.pass ? 'pass' : 'fail'}`}
                                title={st.hint}
                              >
                                <span className="launchpad-fire-dot" /> {st.label}
                              </span>
                            ))}
                          </div>
                          {isRunning ? (
                            <button
                              type="button"
                              className="launchpad-fire-btn running"
                              onClick={() => stopStrategy(s.id)}
                              title={`Strategy clock running for ${formatCompactDuration(nowTick - (s.started_at ?? nowTick))} — click to STOP firing (does not unlock or disarm).`}
                            >
                              ⏱ RUNNING {formatCompactDuration(nowTick - (s.started_at ?? nowTick))} · ■ STOP
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={`launchpad-fire-btn ${fireReady ? 'ready' : 'blocked'}`}
                              onClick={() => {
                                if (!fireReady) return;
                                // Master switch: ensure we're in TRADE mode before starting the
                                // clock, otherwise the engine in page.tsx will skip every tick.
                                if (executionMode !== 'autopilot') {
                                  onModeChange('autopilot');
                                  showToast('info', 'TRADE mode auto-engaged', 'FIRE flipped the master switch to autopilot.');
                                }
                                startStrategy(s.id);
                              }}
                              disabled={!fireReady}
                              title={fireReady ? 'FIRE — start the per-strategy clock. Auto-engages TRADE mode if not already on.' : blockingHint}
                            >
                              {fireReady
                                ? (dryRun ? '▶ FIRE (Simulate)' : '▶ FIRE — LIVE')
                                : `🚫 FIRE blocked — ${blockingHint}`}
                            </button>
                          )}
                        </div>
                      );
                    })()}
                    <button
                      className={`launchpad-arm-btn ${s.armed ? 'armed' : ''}`}
                      onClick={() => setConfirmArm({ id: s.id, action: s.armed ? 'disarm' : 'arm' })}
                      disabled={!ready || hostBlocksLiveArm}
                      title={hostBlocksLiveArm && needsSigningHostToArm && !s.armed ? 'LIVE needs this app’s server to have the wallet key. Open the trading machine’s URL or use Safety → Check trading box.' : undefined}
                    >
                      {s.armed ? '🛑 DISARM' : '⚡ ARM'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="launchpad-footer">
            <div className="launchpad-summary">
              {armedCount} of {strategies.length} strategies armed ·
              Mode:{' '}
              <strong>
                {executionMode === 'observe'
                  ? 'WATCH · Silent'
                  : executionMode === 'alert'
                    ? 'WATCH · Notify'
                    : 'TRADE (Autopilot)'}
              </strong>
              {' · '}
              {dryRun ? 'SIMULATE' : 'LIVE'}
            </div>
          </div>
        </div>
      )}

      {/* ════════════════════════════════════════ */}
      {/* ── SIMULATOR VIEW ───────────────────── */}
      {/* ════════════════════════════════════════ */}
      {subView === 'simulator' && activeStrategy && (() => {
        const tok = activeStrategy.token_mint ? findToken(activeStrategy.token_mint) : null;
        const sym = tok?.symbol ?? 'TOKEN';
        const livePrice = tok?.mint ? (prices[tok.mint]?.price ?? 0) : 0;
        return (
          <SequenceSimulator
            strategy={activeStrategy}
            currentPrice={livePrice}
            tokenSymbol={sym}
          />
        );
      })()}
      {subView === 'simulator' && !activeStrategy && (
        <div className="sim-panel">
          <div className="sim-header">
            <span className="sim-title">Sequence Simulator</span>
            <span className="sim-subtitle">Select a strategy slot first</span>
          </div>
        </div>
      )}
    </div>
  );
}
