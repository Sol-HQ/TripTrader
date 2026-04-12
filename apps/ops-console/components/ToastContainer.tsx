'use client';

import { useEffect, useState } from 'react';
import { subscribeToasts, dismissToast, type ToastItem, type ToastLevel } from '@/lib/toast';

const LEVEL_ICONS: Record<ToastLevel, string> = {
  info: 'ℹ',
  success: '✓',
  warning: '⚠',
  alert: '🔔',
};

export default function ToastContainer() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    return subscribeToasts(setToasts);
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div className="toast-container">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast toast-${t.level}`}
        >
          <span className="toast-icon">{LEVEL_ICONS[t.level]}</span>
          <div className="toast-body">
            <span className="toast-title">{t.title}</span>
            {t.body && <span className="toast-detail">{t.body}</span>}
          </div>
          <button
            className="toast-dismiss"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss notification"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
