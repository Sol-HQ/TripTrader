/**
 * Leveled logger for the trading-bot service.
 *
 * Reads `log_level` from bot_settings on startup and filters console output
 * accordingly:
 *   debug  → show everything (for troubleshooting)
 *   info   → normal operations (default)
 *   warn   → only problems worth a look
 *   error  → only failures
 *
 * IMPORTANT: this controls CONSOLE VERBOSITY ONLY. Market data, trade
 * attempts, incidents, and rule evaluations are still always persisted to
 * Supabase regardless of this setting. Lowering it just makes the stdout
 * stream quieter.
 *
 * The level is set on boot via `setLogLevel()` after loadSettings() returns.
 * Not hot-reloadable mid-cycle by design — changes take effect on bot restart
 * (same contract as other tunables that require a redeploy).
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

let currentLevel: LogLevel = 'info';

export function setLogLevel(level: LogLevel): void {
  if (level in LEVEL_RANK) currentLevel = level;
}

export function getLogLevel(): LogLevel {
  return currentLevel;
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_RANK[level] >= LEVEL_RANK[currentLevel];
}

export const log = {
  debug: (...args: unknown[]) => { if (shouldLog('debug')) console.debug(...args); },
  info:  (...args: unknown[]) => { if (shouldLog('info'))  console.log(...args); },
  warn:  (...args: unknown[]) => { if (shouldLog('warn'))  console.warn(...args); },
  error: (...args: unknown[]) => { if (shouldLog('error')) console.error(...args); },
};
