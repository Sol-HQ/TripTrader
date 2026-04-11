import 'dotenv/config';
import type { BotConfig } from './types.js';

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val || val.trim() === '') {
    console.error(`FATAL: Missing required env var: ${name}`);
    process.exit(1);
  }
  return val.trim();
}

function optionalEnvNumber(name: string, fallback: number): number {
  const val = process.env[name];
  if (!val) return fallback;
  const parsed = Number(val);
  if (Number.isNaN(parsed)) {
    console.error(`FATAL: Env var ${name} must be a number, got: ${val}`);
    process.exit(1);
  }
  return parsed;
}

export function loadConfig(): BotConfig {
  return {
    heliusApiKey: requireEnv('HELIUS_API_KEY'),
    heliusWsUrl: requireEnv('HELIUS_WS_URL'),
    heliusStreamEnabled: (process.env['HELIUS_STREAM_ENABLED'] ?? 'false').toLowerCase() === 'true',
    supabaseUrl: requireEnv('SUPABASE_URL'),
    supabaseServiceKey: requireEnv('SUPABASE_SERVICE_KEY'),
    retentionHours: optionalEnvNumber('RETENTION_HOURS', 36),
    candleFlushIntervalMs: optionalEnvNumber('CANDLE_FLUSH_INTERVAL_MS', 60_000),
  };
}
