// Shared helper for rendering the correct UNIT LABEL on a rule's amount.
//
// Why this exists: several places in the UI previously hardcoded "SOL" or
// fell back to `strategy.denomination ?? 'SOL'`, which rendered rules like
// "spend 20 USDC → SOL" as "20 SOL" — a bug the user caught as "where's the
// 20 SOL coming from?". The unit a rule's amount is denominated in depends on:
//   - amount_mode: 'spend' → unit is the FROM token; 'receive' → unit is the TO token
//   - trade_token (FROM) and swap_to (TO) — resolved via lib/tokens
// so there's no way to know the unit from `amount_sol` alone. Always use this.

import { findToken } from './tokens';

export interface RuleLike {
  trade_token?: string | null;
  swap_to?: string | null;
  amount_mode?: 'spend' | 'receive';
  amount_sol?: string;
  action?: string;
}

export interface RuleUnitInfo {
  from: string;        // FROM token symbol (e.g. 'USDC')
  to: string;          // TO token symbol (e.g. 'SOL')
  unit: string;        // The unit `amount_sol` is actually denominated in
  pairArrow: string;   // 'USDC → SOL' for swaps, '' for sends
}

export function resolveRuleUnits(r: RuleLike, fallbackUnit: string = 'SOL'): RuleUnitInfo {
  const fromTok = r.trade_token ? findToken(r.trade_token) : null;
  const toTok = r.swap_to ? findToken(r.swap_to) : null;
  const from = fromTok?.symbol ?? (r.trade_token ? r.trade_token.slice(0, 4) : fallbackUnit);
  const to = toTok?.symbol ?? (r.swap_to ? r.swap_to.slice(0, 4) : fallbackUnit);
  const unit = r.amount_mode === 'receive' ? to : from;
  const pairArrow = r.action === 'swap' ? `${from} → ${to}` : '';
  return { from, to, unit, pairArrow };
}

/** Strategy list (for prev_output “Rule N” indexing) */
export interface LaunchpadRuleContext {
  rules: { id: string }[];
}

export type LaunchpadRuleShape = RuleLike & {
  id: string;
  action?: string;
  trigger?: string;
  value?: string;
  target_token?: string;
  amount_source?: 'fixed' | 'prev_output';
  amount_mode?: 'spend' | 'receive';
  amount_sol?: string;
  trade_token?: string;
  swap_to?: string;
  wallet_to?: string;
};

/**
 * Single honest Launchpad line: trigger + pair + size. For `amount_source: 'prev_output'`,
 * does **not** use `amount_sol` (that default is not the executed size).
 */
export function formatLaunchpadRuleFullLine(
  strategy: LaunchpadRuleContext,
  r: LaunchpadRuleShape,
): string {
  if (r.action === 'trip_circuit' || r.action === 'trip_kill') {
    const tag = r.action === 'trip_circuit' ? 'Trip circuit breaker' : 'Trip kill switch';
    if (r.trigger === 'immediate') return `${tag} (immediate)`;
    const v = (r.value ?? '').trim();
    if (!v) return `${tag} — set trigger`;
    const w = r.target_token ? findToken(r.target_token)?.symbol ?? 'watch' : 'watch';
    const op = r.trigger === 'price_above' ? '≥' : '≤';
    return `${tag} when ${w} ${op} $${v}`;
  }
  if (r.action === 'send') {
    const ru = resolveRuleUnits(r);
    const amt = (r.amount_sol || '').trim() || '0';
    const dest = r.wallet_to ? `${r.wallet_to.slice(0, 4)}…` : 'destination';
    return `Send ${amt} ${ru.unit} → ${dest}`;
  }
  if (r.action !== 'swap') {
    return `${(r.amount_sol || '').trim() || '0'} ${resolveRuleUnits(r).unit}`;
  }

  const { from, to } = resolveRuleUnits(r);
  const route = `${from} → ${to}`;
  let when = '';
  if (r.trigger !== 'immediate') {
    const v = (r.value ?? '').trim();
    if (v !== '') {
      const w = r.target_token ? findToken(r.target_token)?.symbol ?? from : from;
      const op = r.trigger === 'price_above' ? '≥' : '≤';
      when = `When ${w} ${op} $${v} · `;
    }
  } else {
    when = 'Immediate · ';
  }

  let size: string;
  if (r.amount_source === 'prev_output') {
    const i = strategy.rules.findIndex((x) => x.id === r.id);
    if (i <= 0) {
      size = `← prev output (invalid: first rule cannot chain)`;
    } else {
      const prevN = i;
      size = `← full Rule ${prevN} out (entire ${from} balance) → ${to}`;
    }
  } else {
    const { unit } = resolveRuleUnits(r);
    const amt = (r.amount_sol || '').trim() || '0';
    size = r.amount_mode === 'receive' ? `receive ≥ ${amt} ${unit}` : `spend ${amt} ${unit}`;
  }
  return `${when}${route} · ${size}`;
}
