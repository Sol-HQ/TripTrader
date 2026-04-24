'use client';

import { showToast } from '@/lib/toast';
import { authHeaders } from '@/lib/auth-headers';
import { SOL_MINT, findToken } from '@/lib/tokens';
import {
  resolveEffectiveSlippageBps,
  resolvePriorityFeeLamportsForRequest,
} from '@/lib/execution-limits';

/**
 * Client-side rule evaluator — "Alert-wake" pattern.
 *
 * Three global modes (ceiling):
 *   Observe   — silent tracking, log only, no toasts or alerts
 *   Alert     — tracking + user alerts/toasts/browser notifications
 *   Autopilot — full AI trading: alert + auto-execute trades via Jupiter
 *
 * Per-rule mode defines INTENT (observe/alert/autopilot).
 * Global mode acts as a CEILING — effective mode = min(rule, global).
 * This means a rule set to "autopilot" will only alert when global is "alert".
 *
 * The SSE price stream fires ticks every ~5s.
 * Rules evaluate on each tick — zero CPU otherwise, no extra API calls.
 */

export interface EvalRule {
  id: string;
  token_mint: string;
  mode: string;            // 'observe' | 'alert' | 'autopilot'
  trigger_type: string;    // 'price_above' | 'price_below' | 'price_drop_pct' | 'price_rise_pct' | 'volume_surge'
  threshold: string;
  cooldown_ms: number;
  enabled: boolean;
  action_type?: string;    // 'buy' | 'sell'
  action_payload?: Record<string, unknown>;
}

interface EvalContext {
  currentPrice: number;
  previousPrice: number;
  tickLow?: number;          // lowest price observed since last evaluation (for wick detection)
  tickHigh?: number;         // highest price observed since last evaluation (for wick detection)
  dryRun: boolean;
  executionMode: string;   // global: 'observe' | 'alert' | 'autopilot'
  maxTradeSol?: number;      // safety cap — clamp trade amounts to this value
  executionBackend?: 'jupiter' | 'helius';  // which backend to use for execution
  networkMode?: 'devnet' | 'mainnet';
  slippageBps?: number;      // execution slippage tolerance in basis points (defaults to 50 = 0.5%)
  addLog: (source: string, msg: string) => void;
  /** When true, legacy rule autopilot trades are not fired (kill / circuit). */
  autopilotExecutionBlocked?: boolean;
  addUserAlert: (alert: {
    ruleId: string;
    tokenMint: string;
    triggerType: string;
    threshold: string;
    price: number;
    message: string;
  }) => void;
  addBotLog: (level: string, source: string, message: string) => void;
  onTradeExecuted?: () => void;
  tokenSymbol: string;
}

const MODE_RANK: Record<string, number> = { observe: 0, alert: 1, autopilot: 2 };

/**
 * In-flight trade guard — prevents double-fires while a trade is awaiting Jupiter.
 *
 * Jupiter /order + /execute typically takes 2–10s. The SSE clock ticks every 5s.
 * Without this guard, a rule fires on tick N, status update lags, tick N+1 sees
 * status still 'pending' and fires the SAME rule again.
 *
 * Key format:
 *   strategy rule:  `strat:${ruleId}`
 *   ladder step:    `ladder:${stepId}`
 *   alert rule:     handled by the existing `lastFired` cooldown map
 */
const inFlightTrades = new Set<string>();

export function isTradeInFlight(key: string): boolean {
  return inFlightTrades.has(key);
}

/**
 * Idempotency nonce generator.
 *
 * Returns a stable-per-fire-attempt UUID used as execution_attempts.client_nonce
 * on the server. Prefix hints at origin (strat/ladder/autotrade/send) so nonces
 * are easy to grep in logs.
 *
 * Same rule firing twice due to tab reload / double-tab / retry will now
 * generate two different nonces — but the server will see two distinct POSTs
 * that each insert a unique row. The real protection against double-fires is:
 *   1. inFlightTrades Set (same tab, same JS runtime) — already in place
 *   2. client_nonce unique index (belt-and-suspenders for multi-tab / reload)
 *
 * Nonce is random-per-call so the user CAN manually retry a failed trade
 * without getting rejected as "duplicate" — each click mints a new nonce.
 */
function makeNonce(prefix: string): string {
  const rand = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}:${rand}`;
}

// Track last fire time per rule to enforce cooldowns
const lastFired: Map<string, number> = new Map();

// Track reference prices for pct-based triggers (set when rule evaluation starts)
const refPrices: Map<string, number> = new Map();

export function evaluateRules(rules: EvalRule[], ctx: EvalContext) {
  const now = Date.now();

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (ctx.currentPrice <= 0) continue;

    // Cooldown check
    const lastFire = lastFired.get(rule.id) ?? 0;
    if (now - lastFire < rule.cooldown_ms) continue;

    const threshold = parseFloat(rule.threshold);
    if (isNaN(threshold)) continue;

    let triggered = false;
    let detail = '';

    switch (rule.trigger_type) {
      case 'price_above': {
        // Use tickHigh to catch wicks that briefly crossed above the threshold
        const effectiveHigh = Math.max(ctx.currentPrice, ctx.tickHigh ?? ctx.currentPrice, ctx.previousPrice);
        if (effectiveHigh >= threshold) {
          triggered = true;
          const hitPrice = ctx.currentPrice >= threshold ? ctx.currentPrice : effectiveHigh;
          detail = `${ctx.tokenSymbol} hit $${hitPrice.toFixed(4)} (above $${threshold})`;
        }
        break;
      }

      case 'price_below': {
        // Use tickLow to catch wicks that briefly dipped below the threshold
        const effectiveLow = Math.min(ctx.currentPrice, ctx.tickLow ?? ctx.currentPrice, ctx.previousPrice);
        if (effectiveLow <= threshold) {
          triggered = true;
          const hitPrice = ctx.currentPrice <= threshold ? ctx.currentPrice : effectiveLow;
          detail = `${ctx.tokenSymbol} hit $${hitPrice.toFixed(4)} (below $${threshold})`;
        }
        break;
      }

      case 'price_drop_pct': {
        // Track a reference price — the highest seen since rule was last triggered
        const ref = refPrices.get(rule.id) ?? ctx.currentPrice;
        if (ctx.currentPrice > ref) {
          refPrices.set(rule.id, ctx.currentPrice);
        } else {
          const dropPct = ((ref - ctx.currentPrice) / ref) * 100;
          if (dropPct >= threshold) {
            triggered = true;
            detail = `${ctx.tokenSymbol} dropped ${dropPct.toFixed(2)}% from $${ref.toFixed(4)}`;
            refPrices.delete(rule.id); // reset after fire
          }
        }
        break;
      }

      case 'price_rise_pct': {
        const ref = refPrices.get(rule.id) ?? ctx.currentPrice;
        if (ctx.currentPrice < ref) {
          refPrices.set(rule.id, ctx.currentPrice);
        } else {
          const risePct = ((ctx.currentPrice - ref) / ref) * 100;
          if (risePct >= threshold) {
            triggered = true;
            detail = `${ctx.tokenSymbol} rose ${risePct.toFixed(2)}% from $${ref.toFixed(4)}`;
            refPrices.delete(rule.id);
          }
        }
        break;
      }

      // volume_surge is not evaluated client-side (needs aggregated volume data)
      default:
        break;
    }

    if (!triggered) continue;

    // Mark fired
    lastFired.set(rule.id, now);

    // ── Effective mode = min(per-rule intent, global ceiling) ──
    // EXCEPTION: user alert rules (mode === 'alert') ALWAYS fire notifications
    // regardless of global ceiling — the ceiling only gates autopilot/trading.
    const ruleRank = MODE_RANK[rule.mode] ?? 0;
    const globalRank = MODE_RANK[ctx.executionMode] ?? 0;
    const isUserAlert = rule.mode === 'alert';
    const effectiveRank = isUserAlert ? ruleRank : Math.min(ruleRank, globalRank);
    const effectiveMode = effectiveRank >= 2 ? 'autopilot' : effectiveRank === 1 ? 'alert' : 'observe';

    // Always log to EventLog
    ctx.addLog('rule', `[${effectiveMode.toUpperCase()}] ${detail}`);

    if (effectiveMode === 'observe') {
      // ── OBSERVE: silent tracking, log only — no toasts, no alerts ──
      // Already logged above — nothing else needed
    } else if (effectiveMode === 'alert') {
      // ── ALERT: tracking + user notification ──
      ctx.addUserAlert({
        ruleId: rule.id,
        tokenMint: rule.token_mint,
        triggerType: rule.trigger_type,
        threshold: rule.threshold,
        price: ctx.currentPrice,
        message: detail,
      });
      showToast('warning', 'Price Alert', detail);
    } else if (effectiveMode === 'autopilot') {
      if (ctx.autopilotExecutionBlocked) {
        ctx.addLog('rule', `[BLOCKED] ${detail}`);
        ctx.addBotLog('warn', 'safety', 'Legacy rule autopilot blocked — kill switch or circuit breaker (see Autopilot → Safety).');
        continue;
      }
      // ── AUTOPILOT: tracking + alert + auto-execute trade ──
      ctx.addUserAlert({
        ruleId: rule.id,
        tokenMint: rule.token_mint,
        triggerType: rule.trigger_type,
        threshold: rule.threshold,
        price: ctx.currentPrice,
        message: detail,
      });
      showToast('alert', 'Autopilot Trade', detail);
      ctx.addBotLog('trade', 'rule-engine', `Autopilot triggered: ${detail}`);
      fireAutoTrade(rule, ctx);
    }
  }
}

/**
 * Fire an autopilot trade via /api/trade/execute.
 * In paper mode: logs intent with real quote, no Jupiter swap.
 * In live: builds and signs swap transaction.
 */
async function fireAutoTrade(rule: EvalRule, ctx: EvalContext) {
  const action = rule.action_type ?? 'buy';
  let amount = (rule.action_payload?.amount as number) ?? 0.01; // SOL
  const denomination = (rule.action_payload?.denomination as string) ?? 'SOL';

  // USD→SOL conversion: divide USD amount by current price
  if (denomination === 'USD' && ctx.currentPrice > 0) {
    amount = amount / ctx.currentPrice;
    ctx.addBotLog('info', 'autopilot', `Converted ${(rule.action_payload?.amount as number) ?? 0.01} USD → ${amount.toFixed(6)} SOL @ $${ctx.currentPrice.toFixed(4)}`);
  }

  // Enforce max_trade_sol safety cap
  if (ctx.maxTradeSol && ctx.maxTradeSol > 0 && amount > ctx.maxTradeSol) {
    ctx.addBotLog('warn', 'autopilot', `Trade clamped: ${amount.toFixed(4)} SOL → ${ctx.maxTradeSol} SOL (max_trade_sol limit)`);
    amount = ctx.maxTradeSol;
  }

  // Determine input/output mints based on action
  const inputMint = action === 'buy' ? SOL_MINT : rule.token_mint;
  const outputMint = action === 'buy' ? rule.token_mint : SOL_MINT;

  // Use the input token's actual decimals (SOL=9, USDC=6, BONK=5, etc.)
  const inputDecimals = findToken(inputMint)?.decimals ?? 9;
  const inputSym = findToken(inputMint)?.symbol ?? '?';
  const amountLamports = String(Math.floor(amount * (10 ** inputDecimals)));

  ctx.addBotLog('trade', 'autopilot', `${ctx.dryRun ? '[PAPER] ' : ''}Executing ${action} ${amount} ${inputSym} on ${ctx.tokenSymbol}...`);

  try {
    const res = await fetch('/api/trade/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        inputMint,
        outputMint,
        amountLamports,
        slippageBps: ctx.slippageBps ?? 50,
        side: action,
        dryRun: ctx.dryRun,
        botSign: !ctx.dryRun,
        executionBackend: ctx.executionBackend ?? 'jupiter',
        network: ctx.networkMode ?? 'devnet',
        clientNonce: makeNonce(`autotrade:${rule.id}`),
      }),
    });

    const data = await res.json();

    if (res.ok) {
      if (ctx.dryRun) {
        showToast('success', 'Paper Trade Logged', `${action.toUpperCase()} ${amount.toFixed(4)} SOL — simulated`);
        ctx.addBotLog('trade', 'autopilot', `PAPER: ${action} ${amount.toFixed(4)} SOL simulated`);
      } else {
        const sig = data.signature ?? 'pending';
        showToast('success', 'Trade Executed', `${action.toUpperCase()} ${amount.toFixed(4)} SOL — tx: ${sig.slice(0, 12)}...`);
        ctx.addBotLog('trade', 'autopilot', `TRADE: ${action} ${amount.toFixed(4)} SOL — tx: ${sig} [${data.backend ?? 'unknown'}]`);
        ctx.onTradeExecuted?.();
      }
    } else {
      showToast('alert', 'Trade Failed', data.error ?? 'Unknown error');
      ctx.addBotLog('error', 'autopilot', `Trade failed: ${data.error ?? 'Unknown'}`);
    }
  } catch {
    showToast('alert', 'Trade Error', 'Network error — check console');
    ctx.addBotLog('error', 'autopilot', 'Autopilot trade network error');
  }
}

/* ─────────────────────────────────────────────────
 * Ladder Evaluation — sequential price-based steps
 * ────────────────────────────────────────────────── */

export interface LadderStepEval {
  id: string;
  action: 'buy' | 'sell';
  price: string;        // USD trigger price
  amount_sol: string;
  status: 'pending' | 'active' | 'filled' | 'skipped';
}

export interface LadderEvalContext {
  currentPrice: number;
  tokenMint: string;
  tokenSymbol: string;
  dryRun: boolean;
  maxTradeSol?: number;          // safety cap
  executionBackend?: 'jupiter' | 'helius';
  networkMode?: 'devnet' | 'mainnet';
  slippageBps?: number;          // strategy default (before global cap)
  /** Global ceilings from bot settings — must cap strategy + ladder execution. */
  limits: { maxSlippageBps: number; maxPriorityFeeLamports: number };
  priorityFeeLamports: number;   // strategy; 0 = auto
  ladderMode: 'off' | 'once' | 'loop';
  activeStep: number;           // -1 = not started, 0+ = current step index
  steps: LadderStepEval[];
  addLog: (source: string, msg: string) => void;
  addBotLog: (level: string, source: string, message: string) => void;
  onStepFilled: (stepIdx: number, looped: boolean) => void;
  onTradeExecuted?: () => void;
  /** When true, ladder steps do not submit (kill / circuit on live). */
  autopilotExecutionBlocked?: boolean;
}

export function evaluateLadder(ctx: LadderEvalContext) {
  if (ctx.autopilotExecutionBlocked) return;
  if (ctx.ladderMode === 'off') return;
  if (ctx.steps.length === 0) return;
  if (ctx.currentPrice <= 0) return;

  // Determine which step to evaluate
  let idx = ctx.activeStep;
  if (idx < 0) idx = 0;  // auto-activate first step
  if (idx >= ctx.steps.length) {
    // All steps filled
    if (ctx.ladderMode === 'loop') {
      idx = 0; // restart
      ctx.addLog('ladder', `⟳ Ladder loop — restarting from step 1`);
      ctx.onStepFilled(-1, true); // signal reset
      return; // let next tick pick it up after reset
    }
    return; // once mode — done
  }

  const step = ctx.steps[idx];
  if (!step || step.status === 'filled' || step.status === 'skipped') return;

  const triggerPrice = parseFloat(step.price);
  if (isNaN(triggerPrice) || triggerPrice <= 0) return;

  let triggered = false;
  if (step.action === 'buy' && ctx.currentPrice <= triggerPrice) {
    triggered = true;
  } else if (step.action === 'sell' && ctx.currentPrice >= triggerPrice) {
    triggered = true;
  }

  if (!triggered) return;

  const amount = parseFloat(step.amount_sol) || 0.01;
  const detail = `Ladder #${idx + 1}: ${step.action.toUpperCase()} ${amount} SOL of ${ctx.tokenSymbol} @ $${ctx.currentPrice.toFixed(6)} (target: $${triggerPrice})`;

  ctx.addLog('ladder', detail);
  ctx.addBotLog('trade', 'ladder', `${ctx.dryRun ? '[PAPER] ' : ''}${detail}`);

  // Fire trade
  fireLadderTrade(step, amount, ctx, idx);
}

async function fireLadderTrade(step: LadderStepEval, amount: number, ctx: LadderEvalContext, stepIdx: number) {
  // Enforce max_trade_sol safety cap
  if (ctx.maxTradeSol && ctx.maxTradeSol > 0 && amount > ctx.maxTradeSol) {
    ctx.addBotLog('warn', 'ladder', `Step ${stepIdx + 1} clamped: ${amount.toFixed(4)} SOL → ${ctx.maxTradeSol} SOL (max_trade_sol limit)`);
    amount = ctx.maxTradeSol;
  }

  const inputMint = step.action === 'buy' ? SOL_MINT : ctx.tokenMint;
  const outputMint = step.action === 'buy' ? ctx.tokenMint : SOL_MINT;
  // Use input token's actual decimals. For a BUY (input=SOL) this is 1e9 as before.
  // For a SELL (input=non-SOL token), this correctly uses token decimals (USDC=6, BONK=5, etc.)
  const inputDecimals = findToken(inputMint)?.decimals ?? 9;
  const amountLamports = String(Math.floor(amount * (10 ** inputDecimals)));

  try {
    const slip = resolveEffectiveSlippageBps(
      ctx.limits.maxSlippageBps,
      ctx.slippageBps ?? 50,
      undefined,
    );
    const priLamports = resolvePriorityFeeLamportsForRequest(
      ctx.limits.maxPriorityFeeLamports,
      ctx.priorityFeeLamports ?? 0,
    );

    const res = await fetch('/api/trade/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        inputMint,
        outputMint,
        amountLamports,
        slippageBps: slip.bps,
        priorityFeeLamports: priLamports > 0 ? priLamports : undefined,
        side: step.action,
        dryRun: ctx.dryRun,
        botSign: !ctx.dryRun,
        executionBackend: ctx.executionBackend ?? 'jupiter',
        network: ctx.networkMode ?? 'devnet',
        clientNonce: makeNonce(`ladder:${step.id}:${stepIdx}`),
      }),
    });

    const data = await res.json();

    if (res.ok) {
      if (ctx.dryRun) {
        showToast('success', 'Ladder Paper Trade', `Step ${stepIdx + 1}: ${step.action.toUpperCase()} ${amount.toFixed(4)} SOL — simulated`);
        ctx.addBotLog('trade', 'ladder', `PAPER step ${stepIdx + 1}: simulated`);
      } else {
        const sig = data.signature ?? 'pending';
        showToast('success', 'Ladder Filled', `Step ${stepIdx + 1}: ${step.action.toUpperCase()} ${amount.toFixed(4)} SOL — tx: ${sig.slice(0, 12)}...`);
        ctx.addBotLog('trade', 'ladder', `FILLED step ${stepIdx + 1}: tx ${sig} [${data.backend ?? 'unknown'}]`);
        ctx.onTradeExecuted?.();
      }
      ctx.onStepFilled(stepIdx, false);
    } else {
      showToast('alert', 'Ladder Trade Failed', data.error ?? 'Unknown error');
      ctx.addBotLog('error', 'ladder', `Step ${stepIdx + 1} failed: ${data.error ?? 'Unknown'}`);
    }
  } catch {
    showToast('alert', 'Ladder Trade Error', 'Network error');
    ctx.addBotLog('error', 'ladder', `Step ${stepIdx + 1} network error`);
  }
}

/* ─────────────────────────────────────────────────
 * Strategy Rule Evaluation — parallel or sequential
 * ────────────────────────────────────────────────── */

export interface StrategyRuleEval {
  id: string;
  trigger: 'price_above' | 'price_below' | 'immediate';
  action: 'swap' | 'send' | 'trip_circuit' | 'trip_kill';
  value: string;
  amount_sol: string;
  enabled: boolean;
  status: 'pending' | 'active' | 'filled' | 'confirmed';
  slippage_bps?: number; // per-rule override (0 or undefined = use strategy default)
  dependency?: 'none' | 'prev_filled' | 'prev_not_filled' | 'any_above_filled' | 'all_above_filled';
  wallet_from?: string;  // 'trading' | 'funding'
  wallet_to?: string;    // destination address for SEND
  trade_token?: string;  // mint address to swap from
  swap_to?: string;      // mint address to swap to
  amount_source?: 'fixed' | 'prev_output'; // prev_output = use outAmount from previous filled rule
  filled_output?: string; // outAmount from a filled trade (smallest units) — for chaining
}

export interface RuleFilledResult {
  ruleId: string;
  status: 'filled' | 'confirmed' | 'simulated' | 'failed';
  tx_signature?: string;
  slot?: number;
  quote?: { inAmount: string; outAmount: string; priceImpactPct: string };
  error?: string;
}

export interface StrategyRuleEvalContext {
  currentPrice: number;
  previousPrice: number;
  tickLow?: number;
  tickHigh?: number;
  tokenMint: string;
  tokenSymbol: string;
  dryRun: boolean;
  maxTradeSol?: number;                 // safety cap — clamp trade amounts
  executionBackend?: 'jupiter' | 'helius';
  networkMode?: 'devnet' | 'mainnet';
  seqMode: 'sequential';
  rules: StrategyRuleEval[];
  strategyName: string;
  slippageBps: number;                  // strategy-level default slippage
  priorityFeeLamports: number;          // 0 = auto
  /** Global max slippage + max priority (lamports); strategy/rule cannot exceed these. */
  limits: { maxSlippageBps: number; maxPriorityFeeLamports: number };
  confirmBeforeTrade: boolean;          // re-check price before submitting tx
  addLog: (source: string, msg: string) => void;
  addBotLog: (level: string, source: string, message: string) => void;
  onRuleFilled: (result: RuleFilledResult) => void;
  onTradeExecuted?: () => void;
  /** When true, strategy rules do not fire (kill / circuit). */
  autopilotExecutionBlocked?: boolean;
  onSettingsPatch?: (key: 'circuit_breaker_tripped' | 'trading_halted', value: boolean) => void;
}

export function evaluateStrategyRules(ctx: StrategyRuleEvalContext) {
  if (ctx.autopilotExecutionBlocked) return;
  if (ctx.rules.length === 0) return;
  if (ctx.currentPrice <= 0) return;

  for (let i = 0; i < ctx.rules.length; i++) {
    const rule = ctx.rules[i];
    if (!rule.enabled) continue;
    if (rule.status === 'filled' || rule.status === 'confirmed') continue;

    // In-flight guard: this rule is already mid-trade, skip until it resolves
    if (inFlightTrades.has(`strat:${rule.id}`)) {
      if (ctx.seqMode === 'sequential') break;
      continue;
    }

    // ── Dependency logic ──
    const dep = rule.dependency ?? 'none';
    if (dep !== 'none' && i > 0) {
      const prevRules = ctx.rules.slice(0, i).filter(r => r.enabled);
      if (prevRules.length > 0) {
        const prev = prevRules[prevRules.length - 1];
        switch (dep) {
          case 'prev_filled':
            // Only fire if previous rule has filled/confirmed
            if (prev.status !== 'filled' && prev.status !== 'confirmed') continue;
            break;
          case 'prev_not_filled':
            // Fork: fire only if previous rule did NOT fill (alternative path)
            if (prev.status === 'filled' || prev.status === 'confirmed') continue;
            break;
          case 'any_above_filled':
            // Fire if any above rule has filled/confirmed
            if (!prevRules.some(r => r.status === 'filled' || r.status === 'confirmed')) continue;
            break;
          case 'all_above_filled':
            // Fire only if ALL above rules have filled/confirmed
            if (!prevRules.every(r => r.status === 'filled' || r.status === 'confirmed')) continue;
            break;
        }
      }
    }

    // In sequential mode (default dep=none), skip if prior rule hasn't filled yet
    if (ctx.seqMode === 'sequential' && dep === 'none' && i > 0) {
      const prior = ctx.rules[i - 1];
      if (prior.enabled && prior.status !== 'filled' && prior.status !== 'confirmed') break;
    }

    const threshold = parseFloat(rule.value);
    if (rule.trigger !== 'immediate' && (isNaN(threshold) || threshold <= 0)) continue;

    let triggered = false;
    let detail = '';

    switch (rule.trigger) {
      case 'immediate':
        triggered = true;
        detail =
          rule.action === 'trip_circuit' || rule.action === 'trip_kill'
            ? `Safety trip (immediate) — ${rule.action === 'trip_circuit' ? 'circuit' : 'kill'}`
            : `${ctx.tokenSymbol} SWAP (immediate)`;
        break;
      case 'price_above': {
        const effectiveHigh = Math.max(ctx.currentPrice, ctx.tickHigh ?? ctx.currentPrice, ctx.previousPrice);
        if (effectiveHigh >= threshold) {
          triggered = true;
          detail = `${ctx.tokenSymbol} ≥ $${threshold}`;
        }
        break;
      }
      case 'price_below': {
        const effectiveLow = Math.min(ctx.currentPrice, ctx.tickLow ?? ctx.currentPrice, ctx.previousPrice);
        if (effectiveLow <= threshold) {
          triggered = true;
          detail = `${ctx.tokenSymbol} ≤ $${threshold}`;
        }
        break;
      }
    }

    if (!triggered) continue;

    // ── Resolve amount — fixed (manual entry) or chained from previous rule's output ──
    let amount: number;
    let chainedLamports: string | undefined;

    if (rule.action === 'trip_circuit' || rule.action === 'trip_kill') {
      amount = 0;
    } else if (rule.amount_source === 'prev_output') {
      // Find the most recent filled rule above this one that has a filled_output
      const prevFilled = ctx.rules.slice(0, i).reverse().find(r =>
        (r.status === 'filled' || r.status === 'confirmed') && r.filled_output
      );
      if (!prevFilled?.filled_output) {
        ctx.addBotLog('error', 'strategy', `Rule #${i + 1}: ← Prev Output — no filled output from previous rule, skipping`);
        continue;
      }
      chainedLamports = prevFilled.filled_output;
      // Use correct decimals for the input token (rule.trade_token should match prev rule's output token)
      const inputDecimals = findToken(rule.trade_token ?? '')?.decimals ?? 9;
      amount = parseInt(chainedLamports) / (10 ** inputDecimals);
    } else {
      amount = parseFloat(rule.amount_sol) || 0.01;
    }

    const inputSym = findToken(rule.trade_token ?? '')?.symbol ?? (rule.trade_token === SOL_MINT ? 'SOL' : 'tokens');
    const amountLabel = chainedLamports ? `← prev output (${amount.toFixed(4)} ${inputSym})` : `${amount} ${inputSym}`;
    const fullDetail = (rule.action === 'trip_circuit' || rule.action === 'trip_kill')
      ? `[${ctx.strategyName}] Rule #${i + 1}: ${rule.action === 'trip_circuit' ? 'TRIP CIRCUIT' : 'TRIP KILL'} — ${detail}`
      : `[${ctx.strategyName}] Rule #${i + 1}: ${rule.action.toUpperCase()} ${amountLabel} — ${detail}`;

    ctx.addLog('strategy', fullDetail);
    ctx.addBotLog('trade', 'strategy', `${ctx.dryRun ? '[PAPER] ' : ''}${fullDetail}`);
    showToast('alert', 'Strategy Rule Fired', fullDetail);

    // Mark this rule in-flight BEFORE firing — blocks next tick from re-firing.
    // The fire functions remove it in their finally blocks.
    inFlightTrades.add(`strat:${rule.id}`);

    if (rule.action === 'trip_circuit' || rule.action === 'trip_kill') {
      void fireSafetyTripRule(rule, ctx, i);
      if (ctx.seqMode === 'sequential') break;
      continue;
    }

    // Fire trade
    if (rule.action === 'send') {
      fireSendAction(rule, amount, ctx, i);
      if (ctx.seqMode === 'sequential') break;
      continue;
    }
    fireStrategyRuleTrade(rule, amount, ctx, i, chainedLamports);

    // In sequential mode, only fire one rule per tick
    if (ctx.seqMode === 'sequential') break;
  }
}

/**
 * trip_circuit / trip_kill — persist settings via same PATCH as Safety tab.
 */
async function fireSafetyTripRule(rule: StrategyRuleEval, ctx: StrategyRuleEvalContext, idx: number) {
  const isKill = rule.action === 'trip_kill';
  const key: 'trading_halted' | 'circuit_breaker_tripped' = isKill ? 'trading_halted' : 'circuit_breaker_tripped';
  const label = isKill ? 'Kill switch' : 'Circuit breaker';

  if (ctx.dryRun) {
    ctx.addBotLog('warn', 'strategy', `[PAPER] Would set ${key}=true — ${label} (not saved)`);
    showToast('warning', 'Paper safety trip', `${label} would trip — not saved in simulate mode`);
    ctx.onRuleFilled({ ruleId: rule.id, status: 'simulated' });
    inFlightTrades.delete(`strat:${rule.id}`);
    return;
  }

  try {
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ key, value: true }),
    });
    if (res.ok) {
      showToast('alert', 'Safety', `${label} is now ON`);
      ctx.addBotLog('warn', 'strategy', `SET ${key}=true — ${label} (from strategy rule)`);
      ctx.onRuleFilled({ ruleId: rule.id, status: 'confirmed' });
      ctx.onSettingsPatch?.(key, true);
      // Record provenance so the top-of-page KillSwitchBanner can show
      // "Halted by strategy rule 'XYZ', 3m ago" instead of "unknown source".
      // Best-effort — failures here are non-fatal because the trip itself succeeded.
      if (isKill) {
        void fetch('/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ key: 'trading_halted_at', value: new Date().toISOString() }),
        }).catch(() => {});
        void fetch('/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ key: 'trading_halted_by', value: `rule:${ctx.strategyName}` }),
        }).catch(() => {});
      }
    } else {
      const errJ = await res.json().catch(() => ({})) as { error?: string };
      const err = errJ.error ?? res.statusText;
      showToast('alert', 'Safety trip failed', err);
      ctx.addBotLog('error', 'strategy', `Rule #${idx + 1} ${label} failed: ${err}`);
      ctx.onRuleFilled({ ruleId: rule.id, status: 'failed', error: err });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    showToast('alert', 'Safety trip', msg);
    ctx.addBotLog('error', 'strategy', `Rule #${idx + 1} ${label} error: ${msg}`);
    ctx.onRuleFilled({ ruleId: rule.id, status: 'failed', error: msg });
  } finally {
    inFlightTrades.delete(`strat:${rule.id}`);
  }
}

/**
 * Execute a SEND action — transfers SOL between internal wallets only.
 * SECURITY: destination must be 'trading', 'funding', or 'cold' — external addresses blocked.
 */
async function fireSendAction(rule: StrategyRuleEval, amount: number, ctx: StrategyRuleEvalContext, idx: number) {
  const fromWallet = rule.wallet_from || 'trading';
  const toWallet = rule.wallet_to || '';

  // SECURITY: Only internal wallet aliases allowed
  const ALLOWED_DESTINATIONS = ['trading', 'funding', 'cold'];
  if (!toWallet || !ALLOWED_DESTINATIONS.includes(toWallet)) {
    ctx.addBotLog('error', 'strategy', `Rule #${idx + 1}: SEND — destination must be trading, funding, or cold (got: "${toWallet}")`);
    ctx.onRuleFilled({ ruleId: rule.id, status: 'failed', error: 'External addresses blocked — use trading, funding, or cold' });
    return;
  }

  if (ctx.dryRun) {
    ctx.addBotLog('trade', 'strategy', `[PAPER] Rule #${idx + 1}: SEND ${amount} SOL ${fromWallet} → ${toWallet}`);
    showToast('success', 'Paper Trade', `Rule #${idx + 1}: SEND ${amount} SOL — simulated`);
    ctx.onRuleFilled({ ruleId: rule.id, status: 'simulated' });
    return;
  }

  try {
    const res = await fetch('/api/wallet/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        from: fromWallet,
        destination: toWallet,
        amountSol: amount,
        network: ctx.networkMode ?? 'devnet',
      }),
    });

    const data = await res.json();

    if (res.ok) {
      const sig = data.signature ?? '';
      showToast('success', 'Strategy SEND', `Rule #${idx + 1}: SEND ${amount} SOL — tx: ${sig.slice(0, 12)}...`);
      ctx.addBotLog('trade', 'strategy', `FILLED rule #${idx + 1}: SEND ${amount} SOL — tx ${sig}`);
      ctx.onRuleFilled({ ruleId: rule.id, status: 'confirmed', tx_signature: sig });
      ctx.onTradeExecuted?.();
    } else {
      showToast('alert', 'Strategy SEND Failed', data.error ?? 'Unknown error');
      ctx.addBotLog('error', 'strategy', `Rule #${idx + 1} SEND failed: ${data.error ?? 'Unknown'}`);
      ctx.onRuleFilled({ ruleId: rule.id, status: 'failed', error: data.error });
    }
  } catch {
    showToast('alert', 'Strategy SEND Error', 'Network error');
    ctx.addBotLog('error', 'strategy', `Rule #${idx + 1} SEND network error`);
    ctx.onRuleFilled({ ruleId: rule.id, status: 'failed', error: 'Network error' });
  } finally {
    inFlightTrades.delete(`strat:${rule.id}`);
  }
}

async function fireStrategyRuleTrade(rule: StrategyRuleEval, amount: number, ctx: StrategyRuleEvalContext, idx: number, chainedLamports?: string) {
  // Enforce max_trade_sol safety cap (skip for chained amounts — user explicitly configured the chain)
  if (!chainedLamports && ctx.maxTradeSol && ctx.maxTradeSol > 0 && amount > ctx.maxTradeSol) {
    ctx.addBotLog('warn', 'strategy', `Rule #${idx + 1} clamped: ${amount.toFixed(4)} SOL → ${ctx.maxTradeSol} SOL (max_trade_sol limit)`);
    amount = ctx.maxTradeSol;
  }

  const slip = resolveEffectiveSlippageBps(
    ctx.limits.maxSlippageBps,
    ctx.slippageBps,
    rule.slippage_bps,
  );
  const slippageBps = slip.bps;
  if (slip.cappedByGlobal && slip.usedRuleOverride) {
    ctx.addBotLog(
      'warn',
      'strategy',
      `Rule #${idx + 1} slippage capped to global max ${slippageBps} bps (per-rule override exceeded bot settings ceiling)`,
    );
  }

  const priLamports = resolvePriorityFeeLamportsForRequest(
    ctx.limits.maxPriorityFeeLamports,
    ctx.priorityFeeLamports,
  );

  // ── Price confirmation: re-fetch spot price before submitting ──
  if (ctx.confirmBeforeTrade && !ctx.dryRun && rule.trigger !== 'immediate') {
    try {
      const confirmRes = await fetch(`/api/chart/spot?mint=${encodeURIComponent(ctx.tokenMint)}`, {
        headers: authHeaders(),
        signal: AbortSignal.timeout(3_000),
      });
      if (confirmRes.ok) {
        const spot = await confirmRes.json() as { price: number };
        const threshold = parseFloat(rule.value);
        const maxSlippagePct = slippageBps / 100; // bps → %
        if (threshold > 0) {
          const deviation = Math.abs(spot.price - threshold) / threshold * 100;
          if (rule.trigger === 'price_below' && spot.price > threshold * (1 + maxSlippagePct / 100)) {
            ctx.addBotLog('warn', 'strategy', `Rule #${idx + 1}: price rebounded to $${spot.price.toFixed(4)} — outside ${slippageBps}bps slippage, skipping`);
            showToast('warning', 'Trade Skipped', `Price rebounded to $${spot.price.toFixed(4)} — outside slippage tolerance`);
            return;
          }
          if (rule.trigger === 'price_above' && spot.price < threshold * (1 - maxSlippagePct / 100)) {
            ctx.addBotLog('warn', 'strategy', `Rule #${idx + 1}: price fell back to $${spot.price.toFixed(4)} — outside ${slippageBps}bps slippage, skipping`);
            showToast('warning', 'Trade Skipped', `Price fell to $${spot.price.toFixed(4)} — outside slippage tolerance`);
            return;
          }
          ctx.addBotLog('info', 'strategy', `Rule #${idx + 1}: confirmed price $${spot.price.toFixed(4)} (${deviation.toFixed(2)}% from trigger)`);
        }
      }
    } catch {
      ctx.addBotLog('warn', 'strategy', `Rule #${idx + 1}: price confirmation failed — proceeding with cached price`);
    }
  }

  try {
    const side = rule.action === 'swap' ? 'buy' : rule.action;
    // Resolve input/output mints from rule fields if available, fallback to strategy-level token
    const inputMint = rule.trade_token || (side === 'buy' ? SOL_MINT : ctx.tokenMint);
    const outputMint = rule.swap_to || (side === 'buy' ? ctx.tokenMint : SOL_MINT);
    // Use the input token's actual decimals — critical for non-SOL inputs (e.g. USDC=6, BONK=5)
    const inputDecimals = findToken(inputMint)?.decimals ?? 9;
    const amountLamports = chainedLamports ?? String(Math.floor(amount * (10 ** inputDecimals)));

    const res = await fetch('/api/trade/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        inputMint,
        outputMint,
        amountLamports,
        slippageBps,
        priorityFeeLamports: priLamports > 0 ? priLamports : undefined,
        side,
        dryRun: ctx.dryRun,
        botSign: !ctx.dryRun,
        executionBackend: ctx.executionBackend ?? 'jupiter',
        network: ctx.networkMode ?? 'devnet',
        clientNonce: makeNonce(`strat:${rule.id}`),
      }),
    });

    const data = await res.json();

    if (res.ok) {
      const inSym = findToken(inputMint)?.symbol ?? 'tokens';
      const outSym = findToken(outputMint)?.symbol ?? 'tokens';
      if (ctx.dryRun) {
        showToast('success', 'Paper Trade', `Rule #${idx + 1}: ${rule.action.toUpperCase()} ${amount} ${inSym} — simulated`);
        ctx.addBotLog('trade', 'strategy', `PAPER rule #${idx + 1}: simulated — quote: ${data.quote?.inAmount ?? '?'} ${inSym} → ${data.quote?.outAmount ?? '?'} ${outSym}`);
        ctx.onRuleFilled({
          ruleId: rule.id,
          status: 'simulated',
          quote: data.quote ? { inAmount: data.quote.inAmount, outAmount: data.quote.outAmount, priceImpactPct: data.quote.priceImpactPct } : undefined,
        });
      } else {
        const sig = data.signature ?? '';
        showToast('success', 'Strategy Trade', `Rule #${idx + 1}: ${rule.action.toUpperCase()} ${amount.toFixed(4)} ${inSym} → ${outSym} — tx: ${sig.slice(0, 12)}...`);
        ctx.addBotLog('trade', 'strategy', `FILLED rule #${idx + 1}: tx ${sig} [${data.backend ?? 'unknown'}]`);
        ctx.onRuleFilled({
          ruleId: rule.id,
          status: data.status === 'confirmed' ? 'confirmed' : 'filled',
          tx_signature: sig,
          slot: data.slot,
          quote: data.quote ? { inAmount: data.quote.inAmount, outAmount: data.quote.outAmount, priceImpactPct: data.quote.priceImpactPct } : undefined,
        });
        ctx.onTradeExecuted?.();
      }
    } else {
      showToast('alert', 'Strategy Trade Failed', data.error ?? 'Unknown error');
      ctx.addBotLog('error', 'strategy', `Rule #${idx + 1} failed: ${data.error ?? 'Unknown'}`);
      ctx.onRuleFilled({ ruleId: rule.id, status: 'failed', error: data.error ?? 'Unknown' });
    }
  } catch {
    showToast('alert', 'Strategy Trade Error', 'Network error');
    ctx.addBotLog('error', 'strategy', `Rule #${idx + 1} network error`);
    ctx.onRuleFilled({ ruleId: rule.id, status: 'failed', error: 'Network error' });
  } finally {
    // Always release the in-flight lock. Successful trades are already blocked
    // by rule.status === 'filled' | 'confirmed', so clearing here is safe.
    // Failed trades get to retry on the next tick.
    inFlightTrades.delete(`strat:${rule.id}`);
  }
}
