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
 * Purge candles, market_events, and old incidents.
 * Called on startup and periodically to keep the DB lean.
 */
export async function purgeStaleData(retentionHours: number): Promise<void> {
  const cutoff = new Date(Date.now() - retentionHours * 60 * 60 * 1000).toISOString();
  const incidentCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const db = getClient();

  const { error: candleErr } = await db
    .from('candles_1s')
    .delete()
    .lt('bucket_start', cutoff);

  if (candleErr) console.error('[supabase] candle purge error:', candleErr.message);

  const { error: eventErr } = await db
    .from('market_events')
    .delete()
    .lt('observed_at', cutoff);

  if (eventErr) console.error('[supabase] event purge error:', eventErr.message);

  const { error: incidentErr } = await db
    .from('incident_log')
    .delete()
    .lt('created_at', incidentCutoff);

  if (incidentErr) console.error('[supabase] incident purge error:', incidentErr.message);

  console.log(`[supabase] Purged candles/events older than ${retentionHours}h, incidents older than 7d`);
}

/**
 * Batch-write candles to Supabase.
 * Uses upsert so re-flush of the same bucket is idempotent.
 */
export async function flushCandles(candles: Candle1s[]): Promise<void> {
  if (candles.length === 0) return;

  const rows = candles.map((c) => ({
    token_mint: c.tokenMint,
    bucket_start: new Date(c.bucketStartMs).toISOString(),
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume_base: c.volumeBase,
    volume_quote: c.volumeQuote,
    trade_count: c.tradeCount,
    synthetic: c.synthetic,
  }));

  const { error } = await getClient()
    .from('candles_1s')
    .upsert(rows, { onConflict: 'token_mint,bucket_start' });

  if (error) {
    console.error('[supabase] candle flush error:', error.message);
  } else {
    console.log(`[supabase] Flushed ${rows.length} candles`);
  }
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
