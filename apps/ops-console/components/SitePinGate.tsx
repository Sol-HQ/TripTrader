'use client';

import { useState, useEffect, useCallback } from 'react';

/**
 * Site-wide PIN gate.
 *
 * Session model (2026-04-21, F5/F6/F13/F38 rework):
 *   - PIN is verified server-side by POST /api/auth/pin.
 *   - Server responds with an HttpOnly `kt_auth` cookie (HMAC over
 *     SITE_PIN, 24h TTL). JS cannot read the cookie, but same-origin
 *     requests (fetch, EventSource, <img>) send it automatically.
 *   - On mount we GET /api/auth/pin to see whether the cookie is valid.
 *     If it is, we skip the prompt.
 *   - Idle timeout (5 min) fires DELETE /api/auth/pin to clear the cookie.
 *
 * What we no longer do:
 *   - No longer read NEXT_PUBLIC_SITE_PIN in the client bundle. That
 *     variable is deprecated (kept as a legacy fallback only during the
 *     rollout; Rail 0.G removes it entirely).
 *   - No longer compare PINs in browser JS.
 *   - No longer store an unlocked flag in sessionStorage — the cookie
 *     is the single source of truth.
 */

const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

interface SitePinGateProps {
  children: React.ReactNode;
}

export default function SitePinGate({ children }: SitePinGateProps) {
  const [unlocked, setUnlocked] = useState(false);
  // `required` mirrors whether the server actually enforces a PIN. If
  // SITE_PIN is unset on the server (local dev with ALLOW_UNAUTHED_LOCAL),
  // the gate passes through.
  const [required, setRequired] = useState(true);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // On mount, ask the server whether our cookie is valid.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/pin', {
          method: 'GET',
          credentials: 'same-origin',
        });
        const data = (await res.json().catch(() => ({}))) as {
          authenticated?: boolean;
          configured?: boolean;
        };
        if (cancelled) return;
        const configured = data.configured ?? true;
        setRequired(configured);
        setUnlocked(!!data.authenticated);
      } catch {
        if (cancelled) return;
        setRequired(true);
        setUnlocked(false);
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Idle timeout — re-lock after 5 minutes of no interaction.
  useEffect(() => {
    if (!unlocked || !required) return;

    let timer: ReturnType<typeof setTimeout>;

    const lockNow = () => {
      // Fire-and-forget DELETE so the cookie is gone even if we refresh
      // before the next render completes. credentials: same-origin is
      // implicit for same-origin fetches but we're explicit for clarity.
      void fetch('/api/auth/pin', {
        method: 'DELETE',
        credentials: 'same-origin',
      }).catch(() => {});
      setUnlocked(false);
      setPin('');
    };

    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(lockNow, IDLE_TIMEOUT_MS);
    };

    const events = ['mousedown', 'keydown', 'touchstart', 'scroll'] as const;
    events.forEach((e) => window.addEventListener(e, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, resetTimer));
    };
  }, [unlocked, required]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (submitting) return;
      setSubmitting(true);
      setError('');
      try {
        const res = await fetch('/api/auth/pin', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin }),
        });
        if (res.ok) {
          setUnlocked(true);
          setPin('');
        } else {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setError(data.error ?? 'Incorrect PIN');
          setPin('');
        }
      } catch {
        setError('Network error — try again');
      } finally {
        setSubmitting(false);
      }
    },
    [pin, submitting],
  );

  if (checking) return null;
  if (!required) return <>{children}</>;
  if (unlocked) return <>{children}</>;

  return (
    <div className="site-pin-gate">
      <div className="site-pin-gate-card">
        <div className="site-pin-gate-logo">⚔</div>
        <h1 className="site-pin-gate-title">KnighTrader</h1>
        <p className="site-pin-gate-subtitle">Enter PIN to continue</p>
        <form onSubmit={handleSubmit} className="site-pin-gate-form">
          <input
            className="site-pin-gate-input"
            type="password"
            inputMode="numeric"
            placeholder="• • • •"
            value={pin}
            onChange={(e) => {
              setPin(e.target.value);
              setError('');
            }}
            autoFocus
            autoComplete="off"
            maxLength={8}
            disabled={submitting}
          />
          <button
            className="site-pin-gate-submit"
            type="submit"
            disabled={!pin || submitting}
          >
            {submitting ? 'Checking…' : 'Enter'}
          </button>
        </form>
        {error && <p className="site-pin-gate-error">{error}</p>}
        <p className="site-pin-gate-note">
          24-hour server session · re-locks after 5 min idle
        </p>
      </div>
    </div>
  );
}
