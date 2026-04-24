'use client';

/**
 * KillSwitchBanner
 * ────────────────
 * Top-of-page, impossible-to-miss banner that appears whenever the global
 * kill switch (`trading_halted`) or circuit breaker (`circuit_breaker_tripped`)
 * is engaged. Includes a hold-to-clear button so the operator can resume
 * trading from the banner itself (no need to dig into the Safety tab).
 *
 * Why this exists:
 *   The kill switch is *persistent* in `bot_settings` — once tripped (manual
 *   toggle, rule firing, or circuit breaker), it stays tripped across UI
 *   restarts. That is correct safety behavior, but operators kept opening the
 *   UI hours later, not realizing trading was still halted. This banner makes
 *   the state explicit and one-click clearable.
 *
 * Sources of trips (recorded in `trading_halted_by` when available):
 *   - "manual"        — operator clicked the Safety tab toggle
 *   - "rule:<name>"   — a strategy `trip_kill` rule fired
 *   - "cb:auto"       — circuit breaker auto-trip (rate limit hit)
 *   - null            — legacy / unknown (no metadata recorded)
 */

import HoldToConfirm from './HoldToConfirm';
import { authHeaders } from '@/lib/auth-headers';
import { showToast } from '@/lib/toast';

interface Props {
  tradingHalted: boolean;
  circuitBreakerTripped: boolean;
  /** ISO timestamp of when the kill switch was tripped, if known. */
  haltedAt?: string | null;
  /** Free-form source of the trip ("manual", "rule:<name>", "cb:auto"). */
  haltedBy?: string | null;
  /** Called after a successful clear so parent state can refresh. */
  onCleared: (key: 'trading_halted' | 'circuit_breaker_tripped') => void;
}

function formatAge(iso?: string | null): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const ms = Date.now() - t;
  if (ms < 0) return 'just now';
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return `${day}d ago`;
}

function describeSource(by?: string | null): string {
  if (!by) return 'unknown source';
  if (by === 'manual') return 'manual toggle';
  if (by === 'cb:auto') return 'circuit breaker (rate limit)';
  if (by.startsWith('rule:')) return `strategy rule "${by.slice(5)}"`;
  return by;
}

async function patchSetting(key: string, value: unknown): Promise<boolean> {
  try {
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ key, value }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export default function KillSwitchBanner({
  tradingHalted,
  circuitBreakerTripped,
  haltedAt,
  haltedBy,
  onCleared,
}: Props) {
  if (!tradingHalted && !circuitBreakerTripped) return null;

  const age = formatAge(haltedAt);
  const source = describeSource(haltedBy);

  const clearKill = async () => {
    const ok = await patchSetting('trading_halted', false);
    if (ok) {
      // Best-effort metadata clear — ignore failures.
      void patchSetting('trading_halted_at', null);
      void patchSetting('trading_halted_by', null);
      showToast('alert', 'Kill switch cleared', 'Live trading is allowed again. Strategies still need to be GO\'d.');
      onCleared('trading_halted');
    } else {
      showToast('alert', 'Clear failed', 'Could not clear kill switch — check API auth.');
    }
  };

  const clearCircuit = async () => {
    const ok = await patchSetting('circuit_breaker_tripped', false);
    if (ok) {
      showToast('alert', 'Circuit breaker cleared', 'Hourly trade counter reset. Trading allowed again.');
      onCleared('circuit_breaker_tripped');
    } else {
      showToast('alert', 'Clear failed', 'Could not clear circuit breaker — check API auth.');
    }
  };

  return (
    <div className="kill-switch-banner" role="alert" aria-live="assertive">
      {tradingHalted && (
        <div className="ksb-row ksb-row-kill">
          <div className="ksb-icon" aria-hidden="true">⛔</div>
          <div className="ksb-text">
            <div className="ksb-title">KILL SWITCH IS ON — live trading blocked</div>
            <div className="ksb-meta">
              Halted by <strong>{source}</strong>
              {age ? <> · <span title={haltedAt ?? ''}>{age}</span></> : null}
              {!age && !haltedBy ? ' · persisted from a previous session' : null}
            </div>
          </div>
          <div className="ksb-action">
            <HoldToConfirm
              onConfirm={clearKill}
              holdMs={1500}
              variant="danger"
              label="Hold to clear & resume"
              confirmLabel="Clearing…"
              doneLabel="Cleared ✓"
            />
          </div>
        </div>
      )}
      {circuitBreakerTripped && (
        <div className="ksb-row ksb-row-cb">
          <div className="ksb-icon" aria-hidden="true">⚠️</div>
          <div className="ksb-text">
            <div className="ksb-title">CIRCUIT BREAKER TRIPPED — hourly trade limit hit</div>
            <div className="ksb-meta">Live trades blocked until cleared.</div>
          </div>
          <div className="ksb-action">
            <HoldToConfirm
              onConfirm={clearCircuit}
              holdMs={1500}
              variant="danger"
              label="Hold to reset"
              confirmLabel="Resetting…"
              doneLabel="Reset ✓"
            />
          </div>
        </div>
      )}
    </div>
  );
}
