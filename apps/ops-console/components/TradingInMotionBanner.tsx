'use client';

/**
 * TradingInMotionBanner
 * ─────────────────────
 * Top-of-page flashing indicator that announces "TRADING IN MOTION" whenever one or
 * more strategies have been GO'd (i.e. their per-strategy clock is running). It is
 * intentionally non-blocking — it does NOT lock the UI, it just makes the operator
 * aware that real (or simulated) execution is happening.
 *
 * Visibility rules:
 *   - Hidden when execution_mode !== 'autopilot' (TRADE not selected) — nothing can fire.
 *   - Hidden when no strategy has started_at (no GO has been pulled).
 *   - Otherwise renders one row per running strategy with a traffic-light dot.
 *
 * Traffic-light states (per strategy):
 *   - 🟢 green  : healthy, clock running, no recent errors, no global hard-stop
 *   - 🟡 yellow : at least one error log for this strategy in the last 60 s
 *   - 🔴 red    : kill switch ON, circuit breaker tripped, or the strategy has been disarmed
 *                  (started_at lingering with armed=false should never happen — we clear on disarm)
 *
 * The banner subscribes to the same master clock as everything else, so the elapsed
 * times here stay locked to the LCD widget and to the per-strategy/per-rule clocks.
 */

import { useMasterClock, formatCompactDuration } from '@/lib/master-clock';
import type { StrategySlot, BotLogEntry } from './AutopilotPanel';

interface Props {
  strategies: StrategySlot[];
  executionMode: string | undefined;
  dryRun: boolean;
  tradingHalted: boolean;
  circuitBreakerTripped: boolean;
  botLogs: BotLogEntry[];
}

const RECENT_ERROR_WINDOW_MS = 60_000;

export default function TradingInMotionBanner({
  strategies,
  executionMode,
  dryRun,
  tradingHalted,
  circuitBreakerTripped,
  botLogs,
}: Props) {
  const clock = useMasterClock();
  const now = clock.local.getTime();

  if (executionMode !== 'autopilot') return null;

  const running = strategies.filter((s) => s.started_at != null);
  if (running.length === 0) return null;

  // Global hard-stop overrides every per-strategy color
  const hardStop = tradingHalted || circuitBreakerTripped;

  // Worst-light wins for the master row banner color
  const lights = running.map((s) => computeLight(s, now, botLogs, hardStop));
  const worst: 'red' | 'yellow' | 'green' = lights.includes('red')
    ? 'red'
    : lights.includes('yellow')
      ? 'yellow'
      : 'green';

  const label = dryRun ? 'TRADING IN MOTION · SIMULATE' : 'TRADING IN MOTION · LIVE';

  return (
    <div className={`trading-in-motion-banner tim-${worst}`} role="status" aria-live="polite">
      <div className="tim-headline">
        <span className={`tim-light tim-light-${worst}`} aria-hidden="true" />
        <span className="tim-title">● {label}</span>
        <span className="tim-count">{running.length} strategy{running.length === 1 ? '' : 's'} clocked</span>
        {hardStop && <span className="tim-halt">⛔ HARD-STOP ENGAGED</span>}
      </div>
      <ul className="tim-strategy-list">
        {running.map((s, i) => {
          const light = lights[i];
          const elapsed = formatCompactDuration(now - (s.started_at ?? now));
          const armedRules = s.rules.filter((r) => r.enabled && r.locked).length;
          const firedRules = s.rules.filter((r) => r.status === 'filled' || r.status === 'confirmed').length;
          return (
            <li key={s.id} className={`tim-strategy-row tim-row-${light}`}>
              <span className={`tim-light tim-light-${light}`} aria-hidden="true" />
              <span className="tim-strategy-name" title={`Slot ${s.id}`}>{s.name || `Strategy ${s.id}`}</span>
              <span className="tim-elapsed" title="Elapsed since GO (master clock)">⏱ {elapsed}</span>
              <span className="tim-rules">
                {firedRules}/{armedRules} rules fired
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Decide the traffic-light color for one strategy. */
function computeLight(
  s: StrategySlot,
  now: number,
  botLogs: BotLogEntry[],
  hardStop: boolean,
): 'red' | 'yellow' | 'green' {
  if (hardStop) return 'red';
  // Defensive — if started_at lingered through a disarm, treat as red
  if (!s.armed || !s.locked || !s.enabled) return 'red';
  // Look for recent error logs scoped to this strategy
  const cutoff = now - RECENT_ERROR_WINDOW_MS;
  const recentErr = botLogs.some((l) => l.strategyId === s.id && l.level === 'error' && l.ts > cutoff);
  if (recentErr) return 'yellow';
  return 'green';
}
