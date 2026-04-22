import { supabaseAdmin } from '@/lib/supabase-admin';

/**
 * Read bot_settings rows. Values may be JSON-encoded strings (how PATCH stores them) or already parsed.
 */
function parseStoredValue(raw: unknown): unknown {
  if (raw == null) return undefined;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw;
    }
  }
  return raw;
}

/**
 * Load kill switch + circuit breaker flags from `bot_settings`.
 * Safe on failure (returns all false).
 */
export async function getExecutionGateState(): Promise<{
  tradingHalted: boolean;
  circuitBreakerTripped: boolean;
  cbMaxTradesPerHour: number;
}> {
  const { data, error } = await supabaseAdmin
    .from('bot_settings')
    .select('key, value')
    .in('key', ['trading_halted', 'circuit_breaker_tripped', 'cb_max_trades_per_hour']);
  if (error || !data) {
    return { tradingHalted: false, circuitBreakerTripped: false, cbMaxTradesPerHour: 0 };
  }
  let tradingHalted = false;
  let circuitBreakerTripped = false;
  let cbMaxTradesPerHour = 0;
  for (const row of data) {
    const v = parseStoredValue(row.value);
    if (row.key === 'trading_halted') tradingHalted = v === true;
    if (row.key === 'circuit_breaker_tripped') circuitBreakerTripped = v === true;
    if (row.key === 'cb_max_trades_per_hour') {
      const n = typeof v === 'number' ? v : Number(v);
      cbMaxTradesPerHour = Number.isFinite(n) ? n : 0;
    }
  }
  return { tradingHalted, circuitBreakerTripped, cbMaxTradesPerHour };
}

/** Any on-chain / signed bot execution (live) is blocked. */
export function liveExecutionHardBlocked(gates: { tradingHalted: boolean; circuitBreakerTripped: boolean }): boolean {
  return gates.tradingHalted || gates.circuitBreakerTripped;
}
