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
