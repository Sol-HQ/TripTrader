'use client';

/**
 * Clock timers — local countdown alarms and repeating interval alerts.
 *
 * Two kinds:
 *   - `at`    : fires once at a specific wall-clock time (today or tomorrow).
 *   - `every` : fires every N seconds starting when the timer is armed.
 *
 * Design:
 *   - Module-level singleton store + pub/sub, identical shape to StickyNotes
 *     so both sub-tabs (User Pilot "Timers", Autopilot "Timers") see the
 *     same data and no timer fires twice.
 *   - Driver ticks once per second. Only one driver is started per tab;
 *     React components mount the driver via `useClockTimersDriver()`.
 *   - Fires emit a toast (warning level so it beeps) + a browser notification
 *     when permission is granted. Repeats auto-reschedule the next fire time.
 *   - State persisted to localStorage. `nextFireMs` is recomputed on load so
 *     a reload never replays missed fires (keeps the flow sane for an
 *     operator who closed the tab for hours).
 */

import { useEffect, useState } from 'react';
import { showToast } from './toast';

export type TimerKind = 'at' | 'every';

export interface ClockTimer {
  id: string;
  label: string;
  kind: TimerKind;
  /** For `at`: target ms epoch. For `every`: interval in ms. */
  targetMs: number;
  /** Next time this timer fires, ms epoch. */
  nextFireMs: number;
  enabled: boolean;
  /** Only meaningful for `every`: how many times it's fired. */
  fireCount: number;
  /** Last fire time, ms epoch, or null. */
  lastFireMs: number | null;
  createdAt: number;
}

export interface ClockTimerFired {
  id: string;           // fire-event id (not timer id)
  timerId: string;
  label: string;
  kind: TimerKind;
  firedAt: number;
}

const STORAGE_KEY = 'kt.clockTimers.v1';
const HISTORY_KEY = 'kt.clockTimers.history.v1';
const HISTORY_MAX = 50;

type Listener = (timers: ClockTimer[], history: ClockTimerFired[]) => void;
const listeners = new Set<Listener>();

let _timers: ClockTimer[] = [];
let _history: ClockTimerFired[] = [];
let _loaded = false;
let _driverCount = 0;
let _driverInterval: ReturnType<typeof setInterval> | null = null;

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function load() {
  if (_loaded || typeof window === 'undefined') return;
  _loaded = true;
  const rawTimers = safeParse<ClockTimer[]>(localStorage.getItem(STORAGE_KEY), []);
  const now = Date.now();
  // On reload, bump any already-overdue `at` timers forward (next same wall-clock
  // time in the future) and reset `every` timers so they fire relative to load,
  // not relative to whenever the tab was closed. Prevents a flood of catch-up
  // fires on return.
  _timers = rawTimers.map((t) => {
    if (!t.enabled) return t;
    if (t.kind === 'every') {
      return { ...t, nextFireMs: now + t.targetMs };
    }
    // at: if nextFireMs is in the past, roll forward by whole days until >now
    let nextFireMs = t.nextFireMs;
    if (nextFireMs <= now) {
      const dayMs = 24 * 60 * 60 * 1000;
      const advance = Math.ceil((now - nextFireMs) / dayMs);
      nextFireMs = nextFireMs + advance * dayMs;
      if (nextFireMs <= now) nextFireMs = now + 60 * 1000;
    }
    return { ...t, nextFireMs };
  });
  _history = safeParse<ClockTimerFired[]>(localStorage.getItem(HISTORY_KEY), []);
}

function persist() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(_timers));
    localStorage.setItem(HISTORY_KEY, JSON.stringify(_history));
  } catch {
    /* quota — accept data loss over crash */
  }
}

function emit() {
  persist();
  const t = _timers.slice();
  const h = _history.slice();
  listeners.forEach((l) => l(t, h));
}

export function subscribeClockTimers(l: Listener): () => void {
  load();
  listeners.add(l);
  l(_timers.slice(), _history.slice());
  return () => { listeners.delete(l); };
}

export function listClockTimers(): ClockTimer[] {
  load();
  return _timers.slice();
}

export function listClockTimerHistory(): ClockTimerFired[] {
  load();
  return _history.slice();
}

/**
 * Add an `at`-kind timer that fires at a specific wall-clock time.
 * `hour` 0-23, `minute` 0-59. If the target has passed today, schedules tomorrow.
 */
export function addAtTimer(label: string, hour: number, minute: number): ClockTimer {
  load();
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  const timer: ClockTimer = {
    id: crypto.randomUUID(),
    label: label.trim() || `Alarm @ ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    kind: 'at',
    targetMs: target.getTime(),
    nextFireMs: target.getTime(),
    enabled: true,
    fireCount: 0,
    lastFireMs: null,
    createdAt: Date.now(),
  };
  _timers = [..._timers, timer];
  emit();
  return timer;
}

/**
 * Add an `every`-kind timer that fires every N seconds.
 * `intervalSec` must be > 0.
 */
export function addEveryTimer(label: string, intervalSec: number): ClockTimer {
  load();
  const ms = Math.max(1, Math.floor(intervalSec)) * 1000;
  const now = Date.now();
  const timer: ClockTimer = {
    id: crypto.randomUUID(),
    label: label.trim() || `Every ${intervalSec}s`,
    kind: 'every',
    targetMs: ms,
    nextFireMs: now + ms,
    enabled: true,
    fireCount: 0,
    lastFireMs: null,
    createdAt: now,
  };
  _timers = [..._timers, timer];
  emit();
  return timer;
}

export function toggleClockTimer(id: string): void {
  load();
  const now = Date.now();
  _timers = _timers.map((t) => {
    if (t.id !== id) return t;
    const enabled = !t.enabled;
    // When re-enabling, reset nextFireMs so the timer doesn't fire immediately
    // with a stale schedule.
    const nextFireMs = enabled
      ? (t.kind === 'every' ? now + t.targetMs : Math.max(t.nextFireMs, now + 1000))
      : t.nextFireMs;
    return { ...t, enabled, nextFireMs };
  });
  emit();
}

export function removeClockTimer(id: string): void {
  load();
  _timers = _timers.filter((t) => t.id !== id);
  emit();
}

export function clearClockTimerHistory(): void {
  load();
  _history = [];
  emit();
}

/**
 * Snooze a timer by N minutes — shifts nextFireMs forward. For `every` timers
 * this only delays the NEXT fire; the cadence resumes after.
 */
export function snoozeClockTimer(id: string, minutes: number): void {
  load();
  const delta = Math.max(1, Math.floor(minutes)) * 60 * 1000;
  _timers = _timers.map((t) => (t.id === id ? { ...t, nextFireMs: t.nextFireMs + delta } : t));
  emit();
}

function fireTimer(timer: ClockTimer, now: number) {
  // Fire side effects
  try {
    showToast('warning', `⏰ ${timer.label}`, timer.kind === 'every' ? `Every ${Math.round(timer.targetMs / 1000)}s timer` : 'Scheduled alarm');
  } catch { /* toast unavailable — keep fire record anyway */ }
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification('⏰ Timer', { body: timer.label, tag: `kt-timer-${timer.id}` });
    } catch { /* browser blocked it */ }
  }

  // Record
  _history = [
    {
      id: crypto.randomUUID(),
      timerId: timer.id,
      label: timer.label,
      kind: timer.kind,
      firedAt: now,
    },
    ..._history,
  ].slice(0, HISTORY_MAX);

  // Update timer state
  if (timer.kind === 'every') {
    _timers = _timers.map((t) => (
      t.id === timer.id
        ? { ...t, nextFireMs: now + t.targetMs, fireCount: t.fireCount + 1, lastFireMs: now }
        : t
    ));
  } else {
    // one-shot: disable after fire
    _timers = _timers.map((t) => (
      t.id === timer.id
        ? { ...t, enabled: false, fireCount: t.fireCount + 1, lastFireMs: now }
        : t
    ));
  }
}

function tick() {
  load();
  const now = Date.now();
  let anyFired = false;
  // Copy so we don't mutate while iterating
  const snapshot = _timers.slice();
  for (const t of snapshot) {
    if (!t.enabled) continue;
    if (t.nextFireMs <= now) {
      fireTimer(t, now);
      anyFired = true;
    }
  }
  if (anyFired) emit();
}

/**
 * Hook — mount once at the page level to start the 1-second tick driver.
 * Reference-counted so multiple mounts don't spawn duplicate intervals.
 * Also returns the current timers and history for convenience.
 */
export function useClockTimers() {
  const [state, setState] = useState<{ timers: ClockTimer[]; history: ClockTimerFired[] }>(() => {
    load();
    return { timers: _timers.slice(), history: _history.slice() };
  });

  useEffect(() => {
    const unsub = subscribeClockTimers((timers, history) => setState({ timers, history }));
    // Start driver (reference-counted)
    _driverCount++;
    if (_driverCount === 1 && typeof window !== 'undefined') {
      _driverInterval = setInterval(tick, 1000);
    }
    return () => {
      unsub();
      _driverCount--;
      if (_driverCount <= 0 && _driverInterval) {
        clearInterval(_driverInterval);
        _driverInterval = null;
        _driverCount = 0;
      }
    };
  }, []);

  return state;
}
