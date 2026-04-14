'use client';

import { useState, useEffect, useCallback } from 'react';

const SITE_PIN = process.env.NEXT_PUBLIC_SITE_PIN;
const SESSION_KEY = 'ktr_site_unlocked';
const IDLE_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes idle → re-lock

interface SitePinGateProps {
  children: React.ReactNode;
}

export default function SitePinGate({ children }: SitePinGateProps) {
  const [unlocked, setUnlocked] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(true);

  // On mount, check sessionStorage
  useEffect(() => {
    if (!SITE_PIN) {
      // No PIN configured → allow through (local dev without PIN)
      setUnlocked(true);
      setChecking(false);
      return;
    }
    const stored = sessionStorage.getItem(SESSION_KEY);
    if (stored === 'true') {
      setUnlocked(true);
    }
    setChecking(false);
  }, []);

  // Idle timeout — re-lock after 5 minutes of no interaction
  useEffect(() => {
    if (!unlocked || !SITE_PIN) return;

    let timer: ReturnType<typeof setTimeout>;

    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        sessionStorage.removeItem(SESSION_KEY);
        setUnlocked(false);
        setPin('');
      }, IDLE_TIMEOUT_MS);
    };

    // Listen for any user activity
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll'] as const;
    events.forEach((e) => window.addEventListener(e, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, resetTimer));
    };
  }, [unlocked]);

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (pin === SITE_PIN) {
        sessionStorage.setItem(SESSION_KEY, 'true');
        setUnlocked(true);
        setError('');
      } else {
        setError('Incorrect PIN');
        setPin('');
      }
    },
    [pin],
  );

  // Still checking sessionStorage
  if (checking) return null;

  // No PIN set → pass through
  if (!SITE_PIN) return <>{children}</>;

  // Unlocked → render app
  if (unlocked) return <>{children}</>;

  // Locked → show PIN screen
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
          />
          <button className="site-pin-gate-submit" type="submit" disabled={!pin}>
            Enter
          </button>
        </form>
        {error && <p className="site-pin-gate-error">{error}</p>}
        <p className="site-pin-gate-note">Session-based — closes with your browser tab</p>
      </div>
    </div>
  );
}
