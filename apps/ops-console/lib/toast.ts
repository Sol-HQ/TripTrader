'use client';

/**
 * Toast notification system — fires browser Notification API + in-UI toast popups.
 * No external deps. Pure DOM + CSS class toggling.
 */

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

// In-memory queue — listeners subscribe to changes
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

  // Auto-dismiss
  setTimeout(() => dismissToast(item.id), TOAST_DURATION_MS);

  // Play alert sound for warning/alert levels
  if (level === 'alert' || level === 'warning') {
    playAlertTone();
  }

  // Browser Notification API (non-blocking request)
  if (level === 'alert' || level === 'warning') {
    fireBrowserNotification(title, body);
  }
}

// ── Browser Notification API ──────────────────────
let notifPermission: NotificationPermission | null = null;

export function requestNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    notifPermission = 'granted';
    return;
  }
  if (Notification.permission !== 'denied') {
    Notification.requestPermission().then((p) => {
      notifPermission = p;
    });
  }
}

function fireBrowserNotification(title: string, body?: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (notifPermission !== 'granted' && Notification.permission !== 'granted') return;

  try {
    new Notification(`KnighTrader: ${title}`, {
      body: body ?? '',
      icon: '/favicon.ico',
      tag: 'knightrader-alert',
    });
  } catch {
    // Silent — some browsers block notifications from non-HTTPS
  }
}

// ── Alert tone (Web Audio API, no external files) ─
function playAlertTone() {
  if (typeof window === 'undefined') return;
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);        // A5
    osc.frequency.setValueAtTime(1100, ctx.currentTime + 0.1); // C#6
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.4);
  } catch {
    // AudioContext not available
  }
}

export type { ToastItem };
