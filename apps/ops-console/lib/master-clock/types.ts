/**
 * Master Clock — shared contracts.
 *
 * These types are the public surface of `lib/master-clock/`. Everything else
 * in this folder is an implementation detail that consumers should not reach
 * for directly; import from `@/lib/master-clock` instead.
 *
 * Design intent (per docs/proposals/MASTER-CLOCK.md §2):
 *   - A single ClockSource abstraction so production, replay, and test
 *     code all speak the same shape of "now".
 *   - A TimeSyncSnapshot that captures Solana-vs-local drift so the UI
 *     can surface it and the bot can react to it.
 *   - No coupling to React — these types are framework-free so they can
 *     move into a services/trading-bot or packages/master-clock workspace
 *     in a future session without churn.
 */

export interface ClockSource {
  /** Milliseconds since Unix epoch. Production: Date.now(). */
  nowMs(): number;
  /** Convenience: same instant as a Date object. */
  nowDate(): Date;
  /**
   * Subscribe to synthetic ticks at a given interval. Returns an
   * unsubscribe function. In production this is a setInterval; in tests
   * it is manually advanced via TestClock.advance().
   */
  subscribe(intervalMs: number, fn: (now: number) => void): () => void;
}

/**
 * Single sample of local-vs-Solana drift. Emitted by the Solana time
 * polling layer (server route + client hook).
 */
export interface TimeSyncSnapshot {
  /** Local UTC when we took the sample. */
  sampledAtMs: number;
  /** Local UTC at the moment we believe Solana blocktime represents. */
  utcMs: number;
  /** Solana's blockTime converted to ms (blocktime is whole seconds). */
  solanaUtcMs: number;
  /** `solanaUtcMs - utcMs` — positive means Solana ahead of us. */
  driftMs: number;
  /** Slot we read blockTime from. */
  slot: number;
  /** |driftMs| < healthyDriftMs. */
  healthy: boolean;
  /** Health threshold used, in ms. */
  healthyDriftMs: number;
  /** Roundtrip latency of the RPC call, ms. */
  rpcLatencyMs: number;
}

/**
 * Combined state exposed to UI consumers. Updated at clock tick rate for
 * the time fields, at poll rate for the drift fields.
 */
export interface MasterClockState {
  /** Local wall clock in America/New_York. */
  local: Date;
  /** Same instant as UTC. */
  utc: Date;
  /**
   * Solana-reported UTC, reconstructed at render time from last snapshot.
   * Never null once the hook has rendered — falls back to the local clock
   * with `solanaEstimated=true` until the first Solana RPC sample lands,
   * so the SOL row always visibly ticks (no stuck dashes).
   */
  solana: Date;
  /**
   * True when `solana` is a local-clock estimate (no successful RPC yet,
   * or the last RPC call failed). False when backed by a real snapshot.
   */
  solanaEstimated: boolean;
  /** Last successful drift snapshot, or null if we've never synced. */
  sync: TimeSyncSnapshot | null;
  /** Quick convenience flags for badge color choices. */
  healthy: boolean;
  /** Human-readable reason when unhealthy — empty string when healthy. */
  reason: string;
}

/**
 * Drift threshold levels used to colorize the Solana row of the display.
 * These are pure UI concerns; the `healthy` flag on `TimeSyncSnapshot`
 * uses a single threshold set by the hook / server.
 */
export const SOLANA_DRIFT_GREEN_MS = 2_000;
export const SOLANA_DRIFT_AMBER_MS = 5_000;
