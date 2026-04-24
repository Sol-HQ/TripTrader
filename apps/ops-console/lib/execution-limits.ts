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
 * Max trade size resolution.
 *
 *  - When `allowOverride` is FALSE (default): take the stricter (minimum) of
 *    global and strategy. This is the safe default — strategy may only lower
 *    the global cap, never raise it. Silently clamps amounts at fire time.
 *
 *  - When `allowOverride` is TRUE (set by page.tsx ONLY when the strategy is
 *    armed + locked + enabled + started_at != null AND the strategy explicitly
 *    set `config.override_global_caps`): use the strategy value verbatim if
 *    it is positive, otherwise fall back to the global. This is the documented
 *    escape hatch the operator went through 3 locks + arm + GO to enable.
 *    The active override is surfaced as a yellow chip on the TRADING IN MOTION
 *    banner so it cannot be forgotten.
 */
export function resolveMaxTradeSol(
  globalSol: number | undefined,
  strategySol: number | undefined,
  allowOverride = false,
): number | undefined {
  const g = globalSol != null && globalSol > 0 && Number.isFinite(globalSol) ? globalSol : undefined;
  const s = strategySol != null && strategySol > 0 && Number.isFinite(strategySol) ? strategySol : undefined;
  if (g == null && s == null) return undefined;
  if (g == null) return s;
  if (s == null) return g;
  if (allowOverride) return s;
  return Math.min(g, s);
}

/**
 * True iff the strategy is actively overriding the global max trade ceiling
 * upward. Used to render the yellow override chip on the TRADING IN MOTION
 * banner. Only meaningful when caller already verified the strategy is
 * armed + locked + GO'd.
 */
export function isMaxTradeOverrideActive(
  globalSol: number | undefined,
  strategySol: number | undefined,
): boolean {
  const g = globalSol != null && globalSol > 0 && Number.isFinite(globalSol) ? globalSol : 0;
  const s = strategySol != null && strategySol > 0 && Number.isFinite(strategySol) ? strategySol : 0;
  return g > 0 && s > g;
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
