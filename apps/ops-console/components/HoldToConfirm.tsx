'use client';

/**
 * HoldToConfirm
 * -------------
 * Button that only fires `onConfirm` after the user presses and holds for
 * `holdMs` milliseconds. Releasing early cancels. Used to guard destructive
 * settings (retention, LIVE toggle, network switch, max trade size, etc.)
 * against accidental clicks.
 *
 * UX:
 *   - Shows a filling progress bar while held
 *   - Cancels on pointer leave / touch cancel / keyup
 *   - Disabled state supported
 *   - Keyboard accessible (Space/Enter to hold)
 */

import { useCallback, useEffect, useRef, useState } from 'react';

interface Props {
  onConfirm: () => void | Promise<void>;
  holdMs?: number;
  label?: string;        // text when idle, e.g. "Hold to save"
  confirmLabel?: string; // text while holding, e.g. "Holding..."
  doneLabel?: string;    // text briefly after fire, e.g. "Saved ✓"
  disabled?: boolean;
  variant?: 'default' | 'danger';
  className?: string;
}

export default function HoldToConfirm({
  onConfirm,
  holdMs = 1000,
  label = 'Hold to apply',
  confirmLabel = 'Holding…',
  doneLabel = 'Applied ✓',
  disabled = false,
  variant = 'default',
  className = '',
}: Props) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0); // 0-1
  const [justFired, setJustFired] = useState(false);

  const startTsRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const firedRef = useRef(false);

  const clearAnim = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const fire = useCallback(async () => {
    if (firedRef.current) return;
    firedRef.current = true;
    setHolding(false);
    setProgress(1);
    try {
      await onConfirm();
      setJustFired(true);
      setTimeout(() => {
        setJustFired(false);
        setProgress(0);
        firedRef.current = false;
      }, 1200);
    } catch {
      setProgress(0);
      firedRef.current = false;
    }
  }, [onConfirm]);

  const tick = useCallback(() => {
    if (startTsRef.current === null) return;
    const elapsed = performance.now() - startTsRef.current;
    const p = Math.min(elapsed / holdMs, 1);
    setProgress(p);
    if (p >= 1) {
      fire();
      return;
    }
    rafRef.current = requestAnimationFrame(tick);
  }, [fire, holdMs]);

  const begin = useCallback(() => {
    if (disabled || firedRef.current) return;
    setHolding(true);
    startTsRef.current = performance.now();
    rafRef.current = requestAnimationFrame(tick);
  }, [disabled, tick]);

  const cancel = useCallback(() => {
    if (firedRef.current) return;
    setHolding(false);
    startTsRef.current = null;
    clearAnim();
    setProgress(0);
  }, [clearAnim]);

  useEffect(() => () => clearAnim(), [clearAnim]);

  const currentLabel = justFired ? doneLabel : holding ? confirmLabel : label;

  return (
    <button
      type="button"
      className={`hold-confirm-btn ${variant} ${holding ? 'holding' : ''} ${justFired ? 'fired' : ''} ${className}`}
      disabled={disabled}
      onPointerDown={begin}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); begin(); } }}
      onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') cancel(); }}
      onBlur={cancel}
      aria-label={label}
      title={`Press and hold ${Math.round(holdMs / 1000)}s to confirm`}
      // CSS custom property drives the fill width via CSS (see globals.css
      // .hold-confirm-fill). Keeps the only "inline style" a CSS var, which
      // is the accepted pattern for dynamic values in this codebase.
      style={{ ['--hold-progress' as string]: progress } as React.CSSProperties}
    >
      <span className="hold-confirm-fill" aria-hidden />
      <span className="hold-confirm-label">{currentLabel}</span>
    </button>
  );
}
