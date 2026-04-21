/**
 * Display formatters for the master clock.
 *
 * Why Intl.DateTimeFormat instead of toLocaleString chains:
 *   - Handles DST for America/New_York automatically
 *   - Consistent output across browsers
 *   - Cheap when cached (we construct once and reuse)
 */

import { SOLANA_DRIFT_AMBER_MS, SOLANA_DRIFT_GREEN_MS } from './types';

const FL_TZ = 'America/New_York';

const formatterET12h = new Intl.DateTimeFormat('en-US', {
  timeZone: FL_TZ,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

const formatterET12hDate = new Intl.DateTimeFormat('en-US', {
  timeZone: FL_TZ,
  weekday: 'short',
  month: 'short',
  day: '2-digit',
  year: 'numeric',
});

const formatterUTC24h = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** "02:47:19 PM" in America/New_York (DST-aware). */
export function formatEt(d: Date): string {
  return formatterET12h.format(d);
}

/** "Mon, Apr 21, 2026" in America/New_York. */
export function formatEtDate(d: Date): string {
  return formatterET12hDate.format(d);
}

/** "18:47:19" in UTC. */
export function formatUtc(d: Date): string {
  return formatterUTC24h.format(d);
}

/** Same format as UTC; separate fn because Solana may be displayed differently later. */
export function formatSolana(d: Date): string {
  return formatterUTC24h.format(d);
}

/**
 * Format drift as "+1.2s" / "-0.4s" / "±0s".
 * Uses ms precision when under 1s, seconds otherwise.
 */
export function formatDrift(driftMs: number | null | undefined): string {
  if (driftMs == null) return '—';
  const abs = Math.abs(driftMs);
  const sign = driftMs === 0 ? '±' : driftMs > 0 ? '+' : '−';
  if (abs < 1_000) return `${sign}${abs}ms`;
  return `${sign}${(abs / 1_000).toFixed(1)}s`;
}

/**
 * Color hint for the Solana drift row: green / amber / red.
 * Returns an HTML color string so callers can drop it straight into `style.color`.
 */
export function driftColor(driftMs: number | null | undefined): string {
  if (driftMs == null) return '#ef4444';
  const abs = Math.abs(driftMs);
  if (abs < SOLANA_DRIFT_GREEN_MS) return '#10b981'; // green
  if (abs < SOLANA_DRIFT_AMBER_MS) return '#f59e0b'; // amber
  return '#ef4444'; // red
}

/** Convenience: pad a whole-ms duration to a compact "1h 23m" / "45s". */
export function formatCompactDuration(ms: number): string {
  if (ms < 0) ms = 0;
  const s = Math.floor(ms / 1_000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}
