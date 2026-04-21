'use client';

/**
 * ClockTimers — shared timer/alarm UI mounted inside User Pilot and
 * Autopilot sub-tabs. Same store, same driver, no duplicate fires.
 *
 * Supports:
 *   - "At HH:MM" one-shot alarms (auto-roll to tomorrow when the time passed).
 *   - "Every N seconds" repeating chimes.
 *   - Arm / disarm / snooze 5m / delete per row.
 *   - Live countdown that re-renders once per second (driven by the
 *     useClockTimers() hook, which already ticks at 1 Hz for fire checks).
 *
 * Rendering contract:
 *   - `variant="full"` renders everything (create form + active list + history).
 *     Used by the User Pilot sub-tab.
 *   - `variant="compact"` hides the history section. Used in Autopilot where
 *     timers are complementary to bot-log / strategy content.
 */

import { useState, useEffect } from 'react';
import {
  addAtTimer,
  addEveryTimer,
  toggleClockTimer,
  removeClockTimer,
  snoozeClockTimer,
  clearClockTimerHistory,
  useClockTimers,
  type ClockTimer,
} from '@/lib/clock-timers';

interface Props {
  variant?: 'full' | 'compact';
  addLog?: (source: string, msg: string) => void;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatCountdown(ms: number): string {
  if (ms <= 0) return '0s';
  const totalSec = Math.ceil(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (m < 60) return `${m}m ${pad(s)}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${pad(m % 60)}m ${pad(s)}s`;
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function ClockTimers({ variant = 'full', addLog }: Props) {
  const { timers, history } = useClockTimers();

  // One re-render per second so the countdown visually ticks.
  // The fire driver inside useClockTimers already emits once per second,
  // but only when something *changes*. We still want a cheap 1Hz rerender
  // for the countdown label, so we keep a local tick.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const iv = setInterval(() => setTick((n) => (n + 1) % 60), 1000);
    return () => clearInterval(iv);
  }, []);

  // Create form state
  const [mode, setMode] = useState<'at' | 'every'>('at');
  const [label, setLabel] = useState('');
  const [hhmm, setHhmm] = useState(() => {
    const d = new Date(Date.now() + 5 * 60 * 1000);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
  const [intervalSec, setIntervalSec] = useState('60');

  const handleCreate = () => {
    if (mode === 'at') {
      const [h, m] = hhmm.split(':').map((v) => parseInt(v, 10));
      if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return;
      const t = addAtTimer(label, h, m);
      addLog?.('timer', `Alarm armed: ${t.label} → ${formatClock(t.nextFireMs)}`);
    } else {
      const sec = parseInt(intervalSec, 10);
      if (isNaN(sec) || sec <= 0) return;
      const t = addEveryTimer(label, sec);
      addLog?.('timer', `Repeating timer armed: ${t.label} (every ${sec}s)`);
    }
    setLabel('');
  };

  const activeTimers = timers.filter((t) => t.enabled);
  const disabledTimers = timers.filter((t) => !t.enabled);

  return (
    <div className="clock-timers-panel">
      {/* ── Create form ── */}
      <div className="clock-timer-create">
        <div className="clock-timer-kind-toggle">
          <button
            className={`clock-timer-kind-btn ${mode === 'at' ? 'active' : ''}`}
            onClick={() => setMode('at')}
            title="Fire once at a specific time of day"
          >
            🕰 At time
          </button>
          <button
            className={`clock-timer-kind-btn ${mode === 'every' ? 'active' : ''}`}
            onClick={() => setMode('every')}
            title="Repeating — fire every N seconds"
          >
            🔁 Every N sec
          </button>
        </div>
        <input
          className="clock-timer-label"
          type="text"
          placeholder={mode === 'at' ? 'Label (e.g. Check SOL)' : 'Label (e.g. Heartbeat)'}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={80}
        />
        {mode === 'at' ? (
          <input
            className="clock-timer-value"
            type="time"
            value={hhmm}
            onChange={(e) => setHhmm(e.target.value)}
            step={60}
            title="Fire time (HH:MM, 24h). Past times roll to tomorrow."
          />
        ) : (
          <input
            className="clock-timer-value"
            type="number"
            min="5"
            step="5"
            placeholder="Interval (sec)"
            value={intervalSec}
            onChange={(e) => setIntervalSec(e.target.value)}
            title="Repeat interval in seconds. Minimum 5s."
          />
        )}
        <button
          className="clock-timer-create-btn"
          onClick={handleCreate}
          disabled={mode === 'every' && (parseInt(intervalSec, 10) || 0) < 5}
        >
          + Arm
        </button>
      </div>

      {/* ── Active timers ── */}
      <div className="clock-timer-section-title">
        Active {activeTimers.length > 0 && <span className="clock-timer-count">{activeTimers.length}</span>}
      </div>
      {activeTimers.length === 0 ? (
        <div className="clock-timer-empty">No timers armed. Use the form above to add one.</div>
      ) : (
        <div className="clock-timer-list">
          {activeTimers.map((t) => <TimerRow key={t.id} timer={t} />)}
        </div>
      )}

      {/* ── Disabled / fired timers (full variant only) ── */}
      {variant === 'full' && disabledTimers.length > 0 && (
        <>
          <div className="clock-timer-section-title clock-timer-section-title--muted">
            Disabled
          </div>
          <div className="clock-timer-list">
            {disabledTimers.map((t) => <TimerRow key={t.id} timer={t} />)}
          </div>
        </>
      )}

      {/* ── History (full variant only) ── */}
      {variant === 'full' && (
        <>
          <div className="clock-timer-section-title clock-timer-section-title--muted">
            History
            {history.length > 0 && (
              <button className="clock-timer-clear-btn" onClick={() => clearClockTimerHistory()}>
                Clear
              </button>
            )}
          </div>
          {history.length === 0 ? (
            <div className="clock-timer-empty">No fired timers yet.</div>
          ) : (
            <div className="clock-timer-history">
              {history.map((h) => (
                <div key={h.id} className="clock-timer-history-row">
                  <span className="clock-timer-history-time">{formatClock(h.firedAt)}</span>
                  <span className="clock-timer-history-icon">{h.kind === 'every' ? '🔁' : '🕰'}</span>
                  <span className="clock-timer-history-label">{h.label}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ─── One row ────────────────────────────────────────── */

function TimerRow({ timer }: { timer: ClockTimer }) {
  const now = Date.now();
  const remaining = timer.nextFireMs - now;
  const overdue = timer.enabled && remaining <= 0;

  return (
    <div className={`clock-timer-row ${timer.enabled ? 'enabled' : 'disabled'} ${overdue ? 'overdue' : ''}`}>
      <span className="clock-timer-kind">{timer.kind === 'every' ? '🔁' : '🕰'}</span>
      <div className="clock-timer-label-wrap">
        <span className="clock-timer-row-label">{timer.label}</span>
        <span className="clock-timer-meta">
          {timer.kind === 'every'
            ? `every ${Math.round(timer.targetMs / 1000)}s · fired ${timer.fireCount}×`
            : `fires @ ${formatClock(timer.nextFireMs)}`}
        </span>
      </div>
      <span className={`clock-timer-countdown ${overdue ? 'overdue' : ''}`}>
        {timer.enabled ? (overdue ? '…firing' : formatCountdown(remaining)) : 'off'}
      </span>
      <button
        className={`rule-toggle-btn ${timer.enabled ? 'on' : ''}`}
        onClick={() => toggleClockTimer(timer.id)}
        title={timer.enabled ? 'Disable timer' : 'Re-enable timer'}
      >
        {timer.enabled ? '● ON' : '○ OFF'}
      </button>
      {timer.enabled && (
        <button
          className="clock-timer-snooze-btn"
          onClick={() => snoozeClockTimer(timer.id, 5)}
          title="Snooze 5 minutes"
        >
          +5m
        </button>
      )}
      <button
        className="rule-delete-btn"
        onClick={() => removeClockTimer(timer.id)}
        title="Delete timer"
      >
        ✕
      </button>
    </div>
  );
}
