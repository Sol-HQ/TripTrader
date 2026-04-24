'use client';

/**
 * Toast notification system.
 *
 * Responsibilities:
 *   - In-UI toast popups (ToastContainer.tsx subscribes to `subscribeToasts`).
 *   - Web Audio API beeps (different patterns for info/success/warning/alert).
 *   - Browser Notification API (OS-level banner for warning/alert).
 *   - Phone push via /api/alerts/push (fires for alert-level by default,
 *     which internally checks PUSH_MIN_LEVEL — safe to forward everything).
 *
 * The alert tone has been beefed up (per operator request for "louder,
 * faster, phone"): 'alert' is now a double-beep with a higher peak volume
 * and +0.1s sustain. `warning` is a single medium chirp. `info`/`success`
 * are silent to avoid noise fatigue.
 *
 * No external deps. Pure DOM + Web Audio + fetch.
 */

import { authHeaders } from '@/lib/auth-headers';

export type ToastLevel = 'info' | 'success' | 'warning' | 'alert';

interface ToastItem {
  id: number;
  level: ToastLevel;
  title: string;
  body?: string;
  ts: number;
}

let nextId = 1;
const MAX_TOASTS = 6;
const TOAST_DURATION_MS = 6000;

let toasts: ToastItem[] = [];
let listeners: Array<(t: ToastItem[]) => void> = [];

function notify() {
  for (const fn of listeners) fn([...toasts]);
}

export function subscribeToasts(fn: (t: ToastItem[]) => void) {
  listeners.push(fn);
  return () => {
    listeners = listeners.filter((l) => l !== fn);
  };
}

export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  notify();
}

export function showToast(level: ToastLevel, title: string, body?: string) {
  const item: ToastItem = { id: nextId++, level, title, body, ts: Date.now() };
  toasts = [...toasts.slice(-(MAX_TOASTS - 1)), item];
  notify();

  setTimeout(() => dismissToast(item.id), TOAST_DURATION_MS);

  if (level === 'alert' || level === 'warning') {
    playAlertTone(level);
    fireBrowserNotification(title, body);
    // Non-blocking: fan the push to phone provider if configured. Any
    // errors here MUST NOT block the UI toast — we catch+swallow.
    void forwardToPush(level, title, body);
  }
}

// ── Browser Notification API ──────────────────────
let notifPermission: NotificationPermission | null = null;

/** Call once on the client (e.g. after load) so our cache matches the browser if the user already granted. */
export function syncNotificationPermissionFromBrowser(): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  notifPermission = Notification.permission;
}

/**
 * Call from a click handler (user gesture). Returns current/received permission.
 * If already denied, shows how to reset in browser settings (cannot re-prompt).
 * Requires a secure context (HTTPS or localhost) per spec.
 */
export async function requestNotificationPermission(): Promise<
  NotificationPermission | 'unsupported' | 'insecure'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (!window.isSecureContext) {
    showToast(
      'warning',
      'Notifications need HTTPS (or localhost)',
      'Open the app from an https:// URL or http://localhost — some browsers block notifications on raw LAN IPs.',
    );
    return 'insecure';
  }
  if (Notification.permission === 'granted') {
    notifPermission = 'granted';
    return 'granted';
  }
  if (Notification.permission === 'denied') {
    showToast(
      'warning',
      'Notifications are blocked for this site',
      'In your browser: lock icon or ⋮ → Site settings → clear Block for Notifications, or reset permission for this origin and reload, then tap Request again.',
    );
    return 'denied';
  }
  // Race the browser prompt against a 10 s ceiling. Some Chromium builds
  // (notably with strict OS-level notification policies, or when the prompt
  // is suppressed) leave Notification.requestPermission() pending forever,
  // which in turn left the "Enable" button spinning with no escape. Timing
  // out lets the UI recover and surface a useful hint.
  let p: NotificationPermission;
  try {
    p = await Promise.race<NotificationPermission>([
      Notification.requestPermission(),
      new Promise<NotificationPermission>((_, reject) =>
        setTimeout(() => reject(new Error('notif-prompt-timeout')), 10_000),
      ),
    ]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(
      'warning',
      'Browser did not answer the notification prompt',
      'Either the OS blocked it, the prompt was dismissed, or the browser is configured to suppress it. Check the address-bar lock icon → Site settings → Notifications.',
    );
    // Re-sync from the browser in case it actually granted/denied silently.
    notifPermission = Notification.permission;
    return notifPermission === 'default' ? 'default' : notifPermission;
  }
  notifPermission = p;
  if (p === 'granted') {
    showToast('success', 'Browser notifications on', 'Alert-level toasts can show OS banners when the tab is in background.');
  } else if (p === 'denied') {
    showToast('warning', 'Permission denied', 'You can re-enable in site settings and reload.');
  }
  return p;
}

function fireBrowserNotification(title: string, body?: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (notifPermission !== 'granted' && Notification.permission !== 'granted') return;

  try {
    new Notification(`KnighTrader: ${title}`, {
      body: body ?? '',
      icon: '/favicon.ico',
      tag: 'knightrader-alert',
      // `requireInteraction` would keep the banner up until dismissed,
      // but most browsers cap at 20s and some (Firefox) ignore it. We
      // leave it off and rely on Telegram for persistence.
      silent: false,
    });
  } catch {
    // Some browsers block non-HTTPS notifications silently.
  }
}

// ── Alert tone (Web Audio API, no external files) ─
//
// Level-specific envelopes. `alert` is intentionally abrasive — two beeps
// with rising pitch, peak gain 0.35 (vs old 0.15), total duration 0.9s.
// `warning` is a gentler single chirp.

function playAlertTone(level: 'alert' | 'warning') {
  if (typeof window === 'undefined') return;
  try {
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    const gain = ctx.createGain();
    gain.connect(ctx.destination);

    if (level === 'alert') {
      // Double beep at A5 -> E6 with a brief gap. Louder and longer
      // than the old tone; designed to be heard over music/chatter.
      scheduleBeep(ctx, gain, 880, 0, 0.35, 0.35);
      scheduleBeep(ctx, gain, 1319, 0.45, 0.35, 0.4);
    } else {
      // Single mid-volume chirp for warnings.
      scheduleBeep(ctx, gain, 660, 0, 0.22, 0.3);
    }
  } catch {
    // AudioContext blocked / unsupported.
  }
}

function scheduleBeep(
  ctx: AudioContext,
  master: GainNode,
  freq: number,
  startOffset: number,
  peakGain: number,
  durationSec: number,
) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.connect(g);
  g.connect(master);
  osc.type = 'sine';
  const t0 = ctx.currentTime + startOffset;
  osc.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0, t0);
  // Quick attack, slow exponential decay for a distinctive "ping".
  g.gain.linearRampToValueAtTime(peakGain, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + durationSec);
  osc.start(t0);
  osc.stop(t0 + durationSec + 0.02);
}

// ── Phone push forwarder ──────────────────────────
async function forwardToPush(level: ToastLevel, title: string, body?: string) {
  try {
    await fetch('/api/alerts/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ level, title, body, scope: 'ui' }),
      keepalive: true,
    });
  } catch {
    // Network blip / not signed in / no provider configured — silent by
    // design. Push failure must never interrupt the in-UI toast flow.
  }
}

export type { ToastItem };
