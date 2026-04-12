'use client';

import { showToast } from '@/lib/toast';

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
  dryRun: boolean;
  executionMode: string;   // global: 'observe' | 'alert' | 'autopilot'
  addLog: (source: string, msg: string) => void;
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
      case 'price_above':
        if (ctx.currentPrice >= threshold) {
          triggered = true;
          detail = `${ctx.tokenSymbol} hit $${ctx.currentPrice.toFixed(4)} (above $${threshold})`;
        }
        break;

      case 'price_below':
        if (ctx.currentPrice <= threshold) {
          triggered = true;
          detail = `${ctx.tokenSymbol} hit $${ctx.currentPrice.toFixed(4)} (below $${threshold})`;
        }
        break;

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
    const ruleRank = MODE_RANK[rule.mode] ?? 0;
    const globalRank = MODE_RANK[ctx.executionMode] ?? 0;
    const effectiveRank = Math.min(ruleRank, globalRank);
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
 * In dry-run: logs intent, no Jupiter swap.
 * In live: builds and signs swap transaction.
 */
async function fireAutoTrade(rule: EvalRule, ctx: EvalContext) {
  const action = rule.action_type ?? 'buy';
  const amount = (rule.action_payload?.amount as number) ?? 0.01; // SOL

  ctx.addBotLog('trade', 'autopilot', `${ctx.dryRun ? '[DRY RUN] ' : ''}Executing ${action} ${amount} SOL on ${ctx.tokenSymbol}...`);

  try {
    const res = await fetch('/api/trade/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        mint: rule.token_mint,
        amountSol: amount,
        dryRun: ctx.dryRun,
        ruleId: rule.id,
      }),
    });

    const data = await res.json();

    if (res.ok) {
      if (ctx.dryRun) {
        showToast('success', 'Dry Run Logged', `${action.toUpperCase()} ${amount} SOL — simulated`);
        ctx.addBotLog('trade', 'autopilot', `DRY RUN: ${action} ${amount} SOL simulated`);
      } else {
        showToast('success', 'Trade Executed', `${action.toUpperCase()} ${amount} SOL — tx: ${(data.txId ?? 'pending').slice(0, 12)}...`);
        ctx.addBotLog('trade', 'autopilot', `TRADE: ${action} ${amount} SOL — tx: ${data.txId ?? 'pending'}`);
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
  ladderMode: 'off' | 'once' | 'loop';
  activeStep: number;           // -1 = not started, 0+ = current step index
  steps: LadderStepEval[];
  addLog: (source: string, msg: string) => void;
  addBotLog: (level: string, source: string, message: string) => void;
  onStepFilled: (stepIdx: number, looped: boolean) => void;
  onTradeExecuted?: () => void;
}

export function evaluateLadder(ctx: LadderEvalContext) {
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
  ctx.addBotLog('trade', 'ladder', `${ctx.dryRun ? '[DRY RUN] ' : ''}${detail}`);

  // Fire trade
  fireLadderTrade(step, amount, ctx, idx);
}

async function fireLadderTrade(step: LadderStepEval, amount: number, ctx: LadderEvalContext, stepIdx: number) {
  try {
    const res = await fetch('/api/trade/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: step.action,
        mint: ctx.tokenMint,
        amountSol: amount,
        dryRun: ctx.dryRun,
        ruleId: `ladder-${step.id}`,
      }),
    });

    const data = await res.json();

    if (res.ok) {
      if (ctx.dryRun) {
        showToast('success', 'Ladder Dry Run', `Step ${stepIdx + 1}: ${step.action.toUpperCase()} ${amount} SOL — simulated`);
        ctx.addBotLog('trade', 'ladder', `DRY RUN step ${stepIdx + 1}: simulated`);
      } else {
        showToast('success', 'Ladder Filled', `Step ${stepIdx + 1}: ${step.action.toUpperCase()} ${amount} SOL — tx: ${(data.txId ?? 'pending').slice(0, 12)}...`);
        ctx.addBotLog('trade', 'ladder', `FILLED step ${stepIdx + 1}: tx ${data.txId ?? 'pending'}`);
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
  trigger: 'price_above' | 'price_below' | 'pct_change_up' | 'pct_change_down';
  action: 'buy' | 'sell';
  value: string;
  amount_sol: string;
  enabled: boolean;
  status: 'pending' | 'active' | 'filled';
}

export interface StrategyRuleEvalContext {
  currentPrice: number;
  previousPrice: number;
  tokenMint: string;
  tokenSymbol: string;
  dryRun: boolean;
  seqMode: 'parallel' | 'sequential';
  rules: StrategyRuleEval[];
  strategyName: string;
  addLog: (source: string, msg: string) => void;
  addBotLog: (level: string, source: string, message: string) => void;
  onRuleFilled: (ruleId: string) => void;
  onTradeExecuted?: () => void;
}

export function evaluateStrategyRules(ctx: StrategyRuleEvalContext) {
  if (ctx.rules.length === 0) return;
  if (ctx.currentPrice <= 0) return;

  for (let i = 0; i < ctx.rules.length; i++) {
    const rule = ctx.rules[i];
    if (!rule.enabled) continue;
    if (rule.status === 'filled') continue;

    // In sequential mode, skip if prior rule hasn't filled yet
    if (ctx.seqMode === 'sequential' && i > 0) {
      const prior = ctx.rules[i - 1];
      if (prior.enabled && prior.status !== 'filled') break; // stop here — must wait
    }

    const threshold = parseFloat(rule.value);
    if (isNaN(threshold) || threshold <= 0) continue;

    let triggered = false;
    let detail = '';

    switch (rule.trigger) {
      case 'price_above':
        if (ctx.currentPrice >= threshold) {
          triggered = true;
          detail = `${ctx.tokenSymbol} ≥ $${threshold}`;
        }
        break;
      case 'price_below':
        if (ctx.currentPrice <= threshold) {
          triggered = true;
          detail = `${ctx.tokenSymbol} ≤ $${threshold}`;
        }
        break;
      case 'pct_change_up': {
        if (ctx.previousPrice > 0) {
          const pct = ((ctx.currentPrice - ctx.previousPrice) / ctx.previousPrice) * 100;
          if (pct >= threshold) {
            triggered = true;
            detail = `${ctx.tokenSymbol} ↑${pct.toFixed(2)}%`;
          }
        }
        break;
      }
      case 'pct_change_down': {
        if (ctx.previousPrice > 0) {
          const pct = ((ctx.previousPrice - ctx.currentPrice) / ctx.previousPrice) * 100;
          if (pct >= threshold) {
            triggered = true;
            detail = `${ctx.tokenSymbol} ↓${pct.toFixed(2)}%`;
          }
        }
        break;
      }
    }

    if (!triggered) continue;

    const amount = parseFloat(rule.amount_sol) || 0.01;
    const fullDetail = `[${ctx.strategyName}] Rule #${i + 1}: ${rule.action.toUpperCase()} ${amount} SOL — ${detail}`;

    ctx.addLog('strategy', fullDetail);
    ctx.addBotLog('trade', 'strategy', `${ctx.dryRun ? '[DRY RUN] ' : ''}${fullDetail}`);
    showToast('alert', 'Strategy Rule Fired', fullDetail);

    // Fire trade
    fireStrategyRuleTrade(rule, amount, ctx, i);
    ctx.onRuleFilled(rule.id);

    // In sequential mode, only fire one rule per tick
    if (ctx.seqMode === 'sequential') break;
  }
}

async function fireStrategyRuleTrade(rule: StrategyRuleEval, amount: number, ctx: StrategyRuleEvalContext, idx: number) {
  try {
    const res = await fetch('/api/trade/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: rule.action,
        mint: ctx.tokenMint,
        amountSol: amount,
        dryRun: ctx.dryRun,
        ruleId: `strat-${rule.id}`,
      }),
    });

    const data = await res.json();

    if (res.ok) {
      if (ctx.dryRun) {
        showToast('success', 'Strategy Dry Run', `Rule #${idx + 1}: ${rule.action.toUpperCase()} ${amount} SOL — simulated`);
        ctx.addBotLog('trade', 'strategy', `DRY RUN rule #${idx + 1}: simulated`);
      } else {
        showToast('success', 'Strategy Trade', `Rule #${idx + 1}: ${rule.action.toUpperCase()} ${amount} SOL — tx: ${(data.txId ?? 'pending').slice(0, 12)}...`);
        ctx.addBotLog('trade', 'strategy', `FILLED rule #${idx + 1}: tx ${data.txId ?? 'pending'}`);
        ctx.onTradeExecuted?.();
      }
    } else {
      showToast('alert', 'Strategy Trade Failed', data.error ?? 'Unknown error');
      ctx.addBotLog('error', 'strategy', `Rule #${idx + 1} failed: ${data.error ?? 'Unknown'}`);
    }
  } catch {
    showToast('alert', 'Strategy Trade Error', 'Network error');
    ctx.addBotLog('error', 'strategy', `Rule #${idx + 1} network error`);
  }
}
