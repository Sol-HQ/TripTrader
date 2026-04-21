/**
 * Master Clock — barrel export.
 *
 * Consumers should import from `@/lib/master-clock` rather than reaching
 * into the submodules directly. This lets us relocate the package into
 * a dedicated workspace (packages/master-clock) in a future session
 * without touching every call site.
 */

export type {
  ClockSource,
  TimeSyncSnapshot,
  MasterClockState,
} from './types';
export {
  SOLANA_DRIFT_GREEN_MS,
  SOLANA_DRIFT_AMBER_MS,
} from './types';
export { RealtimeClock, TestClock } from './clocks';
export {
  formatEt,
  formatEtDate,
  formatUtc,
  formatSolana,
  formatDrift,
  driftColor,
  formatCompactDuration,
} from './format';
export { useMasterClock } from './useMasterClock';
