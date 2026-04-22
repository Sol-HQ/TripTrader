/**
 * Global bot settings are the hard ceiling. Strategy defaults and per-rule
 * overrides may only be lower unless a rule explicitly raises slippage — but
 * every effective value is still capped by the global max slippage.
 *
 * Priority fees: optional strategy value in lamports (Jupiter /order
 * `priorityFeeLamports`). No Jito/MEV tips are accepted from the client.
 */

const BPS_ABS_MAX = 5000;

/** Clamp to [1, 5000] bps — matches /api/trade/execute. */
export function clampSlippageBps(n: number): number {
  return Math.min(Math.max(Math.round(Number(n)) || 1, 1), BPS_ABS_MAX);
}

export interface EffectiveSlippageResult {
  bps: number;
  /** True if rule or strategy asked for more than global max. */
  cappedByGlobal: boolean;
  /** True if a non-zero per-rule slippage was used as the raw input. */
  usedRuleOverride: boolean;
}

/**
 * Effective slippage: min(global, rule|strategyDefault).
 * Rule value 0 means "use strategy default".
 */
export function resolveEffectiveSlippageBps(
  globalBps: number,
  strategyDefaultBps: number,
  ruleBps: number | undefined,
): EffectiveSlippageResult {
  const g = clampSlippageBps(globalBps);
  const s = clampSlippageBps(strategyDefaultBps);
  const fromRule = ruleBps != null && ruleBps > 0;
  const raw = fromRule ? clampSlippageBps(ruleBps) : s;
  const bps = Math.min(raw, g);
  return {
    bps,
    cappedByGlobal: raw > g,
    usedRuleOverride: fromRule,
  };
}

/**
 * Max trade size: when both global and strategy set a positive cap, use the
 * stricter (minimum). If only one is set, use that one.
 */
export function resolveMaxTradeSol(
  globalSol: number | undefined,
  strategySol: number | undefined,
): number | undefined {
  const g = globalSol != null && globalSol > 0 && Number.isFinite(globalSol) ? globalSol : undefined;
  const s = strategySol != null && strategySol > 0 && Number.isFinite(strategySol) ? strategySol : undefined;
  if (g == null && s == null) return undefined;
  if (g == null) return s;
  if (s == null) return g;
  return Math.min(g, s);
}

/**
 * Priority fee in lamports for Jupiter (0 = omit / auto). Clamped to global
 * max when set; otherwise a conservative client-side ceiling so bad input
 * does not reach the server.
 */
export function resolvePriorityFeeLamportsForRequest(
  globalMaxLamports: number | undefined,
  strategyLamports: number,
  clientAbsoluteCeiling = 20_000_000,
): number {
  if (strategyLamports == null || strategyLamports <= 0 || !Number.isFinite(strategyLamports)) return 0;
  const v = Math.floor(strategyLamports);
  const softCap =
    globalMaxLamports != null && globalMaxLamports > 0
      ? globalMaxLamports
      : clientAbsoluteCeiling;
  return Math.min(v, softCap);
}
