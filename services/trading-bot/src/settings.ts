/**
 * Bot Settings Manager — reads/writes the bot_settings KV table in Supabase.
 *
 * On startup the bot calls loadSettings() to hydrate all tunable values.
 * The future settings UI (ops-console) will PATCH individual keys via the
 * same Supabase table, and the bot can hot-reload on next poll cycle.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

export interface BotSettings {
  // Plan tiers
  heliusPlan: string;
  jupiterPlan: string;
  supabasePlan: string;

  // RPS overrides (null = use plan default)
  heliusRpsOverride: number | null;
  jupiterRpsOverride: number | null;

  // Credit thresholds
  creditWarnThreshold: number;
  creditStopThreshold: number;

  // Data retention
  retentionHours: number;
  candleFlushIntervalMs: number;

  // Polling intervals
  jupiterPricePollMs: number;
  heliusHealthPollMs: number;

  // Execution
  executionMode: 'observe' | 'alert' | 'auto';
  dryRun: boolean;
  maxTradeSizeSol: number;
  slippageBps: number;

  // Observability
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

/** Default settings (matches migration seed values) */
export const DEFAULT_SETTINGS: BotSettings = {
  heliusPlan: 'developer',
  jupiterPlan: 'basic',
  supabasePlan: 'free',
  heliusRpsOverride: null,
  jupiterRpsOverride: null,
  creditWarnThreshold: 0.75,
  creditStopThreshold: 0.95,
  retentionHours: 36,
  candleFlushIntervalMs: 60_000,
  jupiterPricePollMs: 15_000,
  heliusHealthPollMs: 60_000,
  executionMode: 'observe',
  dryRun: true,
  maxTradeSizeSol: 0.1,
  slippageBps: 50,
  logLevel: 'info',
};

/** Map from DB key → BotSettings field name */
const KEY_MAP: Record<string, keyof BotSettings> = {
  helius_plan: 'heliusPlan',
  jupiter_plan: 'jupiterPlan',
  supabase_plan: 'supabasePlan',
  helius_rps_override: 'heliusRpsOverride',
  jupiter_rps_override: 'jupiterRpsOverride',
  credit_warn_threshold: 'creditWarnThreshold',
  credit_stop_threshold: 'creditStopThreshold',
  retention_hours: 'retentionHours',
  candle_flush_interval_ms: 'candleFlushIntervalMs',
  jupiter_price_poll_ms: 'jupiterPricePollMs',
  helius_health_poll_ms: 'heliusHealthPollMs',
  execution_mode: 'executionMode',
  dry_run: 'dryRun',
  max_trade_size_sol: 'maxTradeSizeSol',
  slippage_bps: 'slippageBps',
  log_level: 'logLevel',
};

/** Load all bot settings from Supabase. Falls back to defaults on error. */
export async function loadSettings(supabase: SupabaseClient): Promise<BotSettings> {
  const settings: BotSettings = { ...DEFAULT_SETTINGS };

  const { data, error } = await supabase
    .from('bot_settings')
    .select('key, value');

  if (error) {
    console.warn('[settings] Failed to load from Supabase, using defaults:', error.message);
    return settings;
  }

  if (data) {
    for (const row of data) {
      const field = KEY_MAP[row.key];
      if (field) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (settings as any)[field] = row.value;
      }
    }
  }

  return settings;
}

/** Update a single setting in Supabase */
export async function updateSetting(
  supabase: SupabaseClient,
  key: string,
  value: unknown,
): Promise<void> {
  const { error } = await supabase
    .from('bot_settings')
    .upsert(
      { key, value: JSON.stringify(value), updated_at: new Date().toISOString() },
      { onConflict: 'key' },
    );

  if (error) {
    console.error(`[settings] Failed to save ${key}:`, error.message);
  }
}

/** Dump current settings as a formatted table for CLI display */
export function formatSettingsTable(s: BotSettings): string {
  const lines: string[] = [
    '',
    '╔══════════════════════════════════════════════════════════════╗',
    '║                    BOT SETTINGS                            ║',
    '╠══════════════════════════════════════════════════════════════╣',
    '',
    '  ── Plan Tiers ──',
    `    Helius:     ${s.heliusPlan}`,
    `    Jupiter:    ${s.jupiterPlan}`,
    `    Supabase:   ${s.supabasePlan}`,
    '',
    '  ── Rate Limits ──',
    `    Helius RPS override:  ${s.heliusRpsOverride ?? '(plan default)'}`,
    `    Jupiter RPS override: ${s.jupiterRpsOverride ?? '(plan default)'}`,
    '',
    '  ── Credit Safety ──',
    `    Warn at:      ${(s.creditWarnThreshold * 100).toFixed(0)}% of monthly budget`,
    `    Hard-stop at: ${(s.creditStopThreshold * 100).toFixed(0)}% of monthly budget`,
    '',
    '  ── Polling ──',
    `    Jupiter Price:  ${s.jupiterPricePollMs / 1000}s`,
    `    Helius Health:  ${s.heliusHealthPollMs / 1000}s`,
    '',
    '  ── Data ──',
    `    Retention:       ${s.retentionHours}h`,
    `    Candle flush:    ${s.candleFlushIntervalMs / 1000}s`,
    '',
    '  ── Execution ──',
    `    Mode:       ${s.executionMode}`,
    `    Dry run:    ${s.dryRun}`,
    `    Max trade:  ${s.maxTradeSizeSol} SOL`,
    `    Slippage:   ${s.slippageBps} bps (${s.slippageBps / 100}%)`,
    '',
    `  ── Logging: ${s.logLevel} ──`,
    '',
    '╚══════════════════════════════════════════════════════════════╝',
    '',
  ];
  return lines.join('\n');
}
