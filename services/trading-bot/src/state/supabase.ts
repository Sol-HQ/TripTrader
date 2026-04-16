import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { BotConfig, Candle1s, AlertEvent } from '../types.js';

let client: SupabaseClient;

export function initSupabase(config: BotConfig): SupabaseClient {
  client = createClient(config.supabaseUrl, config.supabaseServiceKey);
  return client;
}

export function getClient(): SupabaseClient {
  if (!client) throw new Error('Supabase not initialized — call initSupabase first');
  return client;
}

/**
 * Purge old rows across the tables that actually exist.
 *
 * History note: previous versions of this function deleted from `candles_1s`
 * and `market_events`. Those tables were removed in migration 008 because
 * charts became iframe-based and the market-engine stubs never wrote data.
 * Attempting to delete from non-existent tables threw 42P01 errors every
 * run. This version calls the `purge_old_data()` RPC added in migration 010
 * which prunes execution_attempts, incident_log, positions (closed), and
 * agent_* tables using retention knobs stored in bot_settings.
 *
 * The `retentionHours` argument is kept for backwards compat but ignored —
 * the RPC reads `retention_hours` + the day-scaled knobs from bot_settings
 * so the UI is the single source of truth.
 */
export async function purgeStaleData(retentionHours: number): Promise<void> {
  const db = getClient();
  const { data, error } = await db.rpc('purge_old_data');
  if (error) {
    console.error('[supabase] purge_old_data error:', error.message);
    return;
  }
  const rows = Array.isArray(data) ? data : [];
  const total = rows.reduce((s: number, r: { rows_purged?: number }) => s + (Number(r.rows_purged) || 0), 0);
  console.log(`[supabase] purge_old_data ran (retentionHours=${retentionHours} hint, server-authoritative): ${total} rows across ${rows.length} tables`);
}

/**
 * No-op: candles are no longer stored in Supabase (migration 008 dropped
 * candles_1s). Kept exported so callers compile; candle engine stays pure
 * in-memory for rule evaluation.
 */
export async function flushCandles(_candles: Candle1s[]): Promise<void> {
  // intentionally blank — see purgeStaleData note above
}

/**
 * Log an alert to the incident_log table.
 */
export async function logAlert(alert: AlertEvent): Promise<void> {
  const { error } = await getClient()
    .from('incident_log')
    .insert({
      severity: 'alert',
      title: `[${alert.triggerType}] ${alert.tokenMint}`,
      details: {
        ruleId: alert.ruleId,
        message: alert.message,
        candleSnapshot: alert.candleSnapshot,
        timestamp: alert.timestamp,
      },
    });

  if (error) console.error('[supabase] alert log error:', error.message);
}

/**
 * Load watchlist from Supabase.
 */
export async function loadWatchlist(): Promise<Array<{
  token_mint: string;
  symbol: string;
  token_tier: string;
  auto_trade_allowed: boolean;
}>> {
  const { data, error } = await getClient()
    .from('watchlists')
    .select('token_mint, symbol, token_tier, auto_trade_allowed');

  if (error) {
    console.error('[supabase] watchlist load error:', error.message);
    return [];
  }

  return data ?? [];
}

/**
 * Load enabled strategy rules from Supabase.
 */
export async function loadRules(): Promise<Array<{
  id: string;
  token_mint: string;
  mode: string;
  trigger_type: string;
  threshold: string;
  persistence_ms: number;
  cooldown_ms: number;
  max_notional_usd: number | null;
}>> {
  const { data, error } = await getClient()
    .from('strategy_rules')
    .select('*')
    .eq('enabled', true);

  if (error) {
    console.error('[supabase] rules load error:', error.message);
    return [];
  }

  return data ?? [];
}
