'use client';

/**
 * MasterClock — the LCD-style time display, bottom-right of the screen.
 *
 * Per docs/proposals/MASTER-CLOCK.md §4:
 *   Row 1: ET (Florida), 12-hour with AM/PM
 *   Row 2: UTC, 24-hour
 *   Row 3: Solana cluster time (24h) + drift badge (color-coded)
 *
 * Click the card to open a flyout with slot number, RPC latency, last
 * sample timestamp, and a "Force re-sync" button.
 *
 * The whole component is ~5KB gzipped and imports no runtime UI library —
 * inline styles only. This keeps it isolated from the rest of the app's
 * CSS and makes it trivial to extract into packages/master-clock later.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  useMasterClock,
  formatEt,
  formatEtDate,
  formatUtc,
  formatSolana,
  formatDrift,
  driftColor,
  formatCompactDuration,
} from '@/lib/master-clock';

interface MasterClockProps {
  /** Optional override for placement. Defaults to bottom-right. */
  corner?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
  /** Hide the widget entirely without unmounting the hook (good for testing). */
  hidden?: boolean;
}

const CORNER_POSITIONS: Record<
  NonNullable<MasterClockProps['corner']>,
  React.CSSProperties
> = {
  'bottom-right': { right: 12, bottom: 12 },
  'bottom-left': { left: 12, bottom: 12 },
  'top-right': { right: 12, top: 12 },
  'top-left': { left: 12, top: 12 },
};

export default function MasterClock({
  corner = 'bottom-right',
  hidden = false,
}: MasterClockProps) {
  const state = useMasterClock();
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('kt.masterClock.collapsed') === '1';
  });
  const cardRef = useRef<HTMLDivElement | null>(null);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('kt.masterClock.collapsed', next ? '1' : '0');
      }
      return next;
    });
  }, []);

  // Close flyout on outside click.
  useEffect(() => {
    if (!flyoutOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!cardRef.current) return;
      if (!cardRef.current.contains(e.target as Node)) setFlyoutOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [flyoutOpen]);

  if (hidden) return null;

  const pos = CORNER_POSITIONS[corner];
  const etTime = formatEt(state.local);
  const etDate = formatEtDate(state.local);
  const utcTime = formatUtc(state.utc);
  const solTime = state.solana ? formatSolana(state.solana) : '— — : — — : — —';
  const drift = state.sync?.driftMs ?? null;
  const driftLabel = formatDrift(drift);
  const driftCol = driftColor(drift);

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={toggleCollapsed}
        aria-label="Expand master clock"
        title={`Click to expand · ${etTime} ET`}
        style={{
          position: 'fixed',
          ...pos,
          zIndex: 50,
          background: 'rgba(10, 12, 18, 0.92)',
          color: '#e2e8f0',
          border: '1px solid rgba(120, 134, 156, 0.35)',
          borderRadius: 8,
          padding: '6px 10px',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          fontSize: 12,
          letterSpacing: 0.5,
          backdropFilter: 'blur(6px)',
          cursor: 'pointer',
          boxShadow: '0 4px 10px rgba(0,0,0,0.35)',
        }}
      >
        ⏱ {etTime}
      </button>
    );
  }

  return (
    <div
      ref={cardRef}
      style={{
        position: 'fixed',
        ...pos,
        zIndex: 50,
        background: 'linear-gradient(145deg, rgba(10,12,18,0.95), rgba(18,22,32,0.95))',
        color: '#e2e8f0',
        border: '1px solid rgba(120, 134, 156, 0.35)',
        borderRadius: 10,
        padding: '10px 14px 10px 14px',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: 13,
        letterSpacing: 0.8,
        minWidth: 236,
        backdropFilter: 'blur(8px)',
        boxShadow: '0 8px 24px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.04)',
        userSelect: 'none',
      }}
    >
      {/* Title bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 10,
          letterSpacing: 1.2,
          textTransform: 'uppercase',
          color: '#94a3b8',
          marginBottom: 6,
        }}
      >
        <span>Master Clock</span>
        <span style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            onClick={() => setFlyoutOpen((v) => !v)}
            aria-label="Show clock details"
            title="Details"
            style={{
              background: 'transparent',
              border: 'none',
              color: '#94a3b8',
              cursor: 'pointer',
              padding: '0 4px',
              fontSize: 11,
            }}
          >
            {flyoutOpen ? '▾' : '▸'}
          </button>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label="Collapse master clock"
            title="Collapse"
            style={{
              background: 'transparent',
              border: 'none',
              color: '#94a3b8',
              cursor: 'pointer',
              padding: '0 4px',
              fontSize: 11,
            }}
          >
            ▬
          </button>
        </span>
      </div>

      {/* Rows */}
      <ClockRow
        label="ET"
        time={etTime}
        color="#22d3ee"
        tooltip={`${etDate} · ${state.local.toISOString()}`}
      />
      <ClockRow
        label="UTC"
        time={utcTime}
        color="#e2e8f0"
        tooltip={state.utc.toISOString()}
      />
      <ClockRow
        label="SOL"
        time={solTime}
        color={driftCol}
        trailing={<span style={{ color: driftCol, fontSize: 11 }}>Δ {driftLabel}</span>}
        tooltip={
          state.sync
            ? `slot ${state.sync.slot} · rpc ${state.sync.rpcLatencyMs}ms${
                state.healthy ? '' : ' · drift out of bounds'
              }`
            : state.reason || 'Waiting for first Solana sample…'
        }
      />

      {/* Flyout */}
      {flyoutOpen && <ClockFlyout state={state} />}
    </div>
  );
}

function ClockRow({
  label,
  time,
  color,
  trailing,
  tooltip,
}: {
  label: string;
  time: string;
  color: string;
  trailing?: React.ReactNode;
  tooltip?: string;
}) {
  return (
    <div
      title={tooltip}
      style={{
        display: 'grid',
        gridTemplateColumns: '34px 1fr auto',
        alignItems: 'baseline',
        gap: 8,
        padding: '2px 0',
      }}
    >
      <span style={{ color: '#64748b', fontSize: 11 }}>{label}</span>
      <span
        style={{
          color,
          fontVariantNumeric: 'tabular-nums',
          textShadow: `0 0 6px ${color}55`,
          fontSize: 17,
        }}
      >
        {time}
      </span>
      <span>{trailing}</span>
    </div>
  );
}

function ClockFlyout({
  state,
}: {
  state: ReturnType<typeof useMasterClock>;
}) {
  const ageMs =
    state.sync != null ? Date.now() - state.sync.sampledAtMs : null;
  return (
    <div
      style={{
        marginTop: 8,
        paddingTop: 8,
        borderTop: '1px solid rgba(120, 134, 156, 0.22)',
        fontSize: 11,
        letterSpacing: 0.4,
        color: '#94a3b8',
        display: 'grid',
        gap: 3,
      }}
    >
      <FlyoutRow
        label="Solana slot"
        value={state.sync ? String(state.sync.slot) : '—'}
      />
      <FlyoutRow
        label="RPC latency"
        value={state.sync ? `${state.sync.rpcLatencyMs} ms` : '—'}
      />
      <FlyoutRow
        label="Last sample"
        value={
          ageMs != null ? `${formatCompactDuration(ageMs)} ago` : '—'
        }
      />
      <FlyoutRow
        label="Drift healthy"
        value={
          state.sync
            ? `${state.sync.healthy ? 'yes' : 'no'}  (threshold ±${Math.round(
                state.sync.healthyDriftMs / 1000,
              )}s)`
            : '—'
        }
      />
      {state.reason && (
        <div
          style={{
            color: '#f87171',
            marginTop: 4,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {state.reason}
        </div>
      )}
      <div
        style={{
          marginTop: 6,
          fontSize: 10,
          color: '#475569',
        }}
      >
        ET / UTC from OS clock · SOL from Helius RPC · polled every 30s
      </div>
    </div>
  );
}

function FlyoutRow({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '110px 1fr',
        gap: 6,
      }}
    >
      <span>{label}</span>
      <span style={{ color: '#cbd5e1', fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </span>
    </div>
  );
}
