'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  requestNotificationPermission,
  syncNotificationPermissionFromBrowser,
} from '@/lib/toast';

const DISMISS_KEY = 'kt-notif-nudge-dismissed';

/**
 * Shown when the browser has not yet been asked (permission === "default")
 * and the page is a secure context. A direct tap satisfies the user-gesture
 * requirement for Notification.requestPermission — unlike an automatic
 * call on first paint.
 */
export default function NotificationPermissionBar() {
  const [visible, setVisible] = useState(false);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    syncNotificationPermissionFromBrowser();
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setVisible(false);
      return;
    }
    if (!window.isSecureContext) {
      setVisible(false);
      return;
    }
    const p = Notification.permission;
    if (p === 'granted') {
      setDenied(false);
      setVisible(false);
      return;
    }
    if (p === 'denied') {
      setDenied(true);
      setVisible(sessionStorage.getItem('kt-notif-denied-hint') !== '1');
      return;
    }
    // default — not asked yet
    setDenied(false);
    if (sessionStorage.getItem(DISMISS_KEY) === '1') {
      setVisible(false);
      return;
    }
    setVisible(true);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!visible) return null;

  if (denied) {
    return (
      <div className="notification-permission-bar notification-permission-bar--denied" role="status">
        <span className="notification-permission-bar__text">
          <strong>OS notifications are blocked</strong> for this site. Unblock in the address bar (lock or site settings → Notifications) and reload, then use User Pilot → Test → Request Permission.
        </span>
        <button
          type="button"
          className="notification-permission-bar__dismiss"
          onClick={() => {
            sessionStorage.setItem('kt-notif-denied-hint', '1');
            setVisible(false);
          }}
        >
          Dismiss
        </button>
      </div>
    );
  }

  return (
    <div className="notification-permission-bar" role="region" aria-label="Notification permission">
      <span className="notification-permission-bar__icon" aria-hidden>🔔</span>
      <span className="notification-permission-bar__text">
        <strong>Enable OS notifications</strong> so warn/alert toasts can show a banner when this tab is in the background. Telegram/SMS are separate (server env).
      </span>
      <div className="notification-permission-bar__actions">
        <button
          type="button"
          className="notification-permission-bar__enable"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const p = await requestNotificationPermission();
              if (p === 'granted') setVisible(false);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? '…' : 'Enable'}
        </button>
        <button
          type="button"
          className="notification-permission-bar__dismiss"
          onClick={() => {
            sessionStorage.setItem(DISMISS_KEY, '1');
            setVisible(false);
          }}
        >
          Not now
        </button>
      </div>
    </div>
  );
}
