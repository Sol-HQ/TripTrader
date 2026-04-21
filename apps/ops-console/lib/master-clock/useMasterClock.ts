/**
 * useMasterClock — single source of truth for "what time does KnighTrader
 * think it is?" inside the UI.
 *
 * Responsibilities:
 *   1. Drive a 1 Hz React re-render for the LCD time display.
 *   2. Poll /api/clock/solana-time every 30s to capture Solana drift.
 *   3. Survive transient RPC failures — last good snapshot is kept until a
 *      new one lands, with a `healthy` flag that drops immediately on error.
 *
 * Design choices:
 *   - Runs against a shared ClockSource instance (RealtimeClock by default)
 *     so future ReplayClock / TestClock consumers can pass in an override.
 *   - Does NOT poll while the document is hidden (saves battery + RPC).
 *   - Uses SWR-style "keep last good" behavior instead of throwing — the
 *     UI should always show *something*, even during brief RPC blips.
 */

'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RealtimeClock } from './clocks';
import { authHeaders } from '@/lib/auth-headers';
import type {
  ClockSource,
  MasterClockState,
  TimeSyncSnapshot,
} from './types';

interface UseMasterClockOptions {
  /** How often the UI re-renders for ET/UTC tick. Default 1 Hz. */
  refreshMs?: number;
  /** How often to poll Solana drift. Default 30s. */
  solanaPollMs?: number;
  /** Inject a clock for tests. Default: shared RealtimeClock. */
  clock?: ClockSource;
  /** Fetch override for tests. Default: global fetch. */
  fetcher?: typeof fetch;
}

// One shared instance per browser tab. Components that call useMasterClock
// don't create their own timer — they subscribe to the same tick stream.
const defaultClock = new RealtimeClock();

export function useMasterClock(opts: UseMasterClockOptions = {}): MasterClockState {
  const {
    refreshMs = 1_000,
    solanaPollMs = 30_000,
    clock = defaultClock,
    fetcher = fetch,
  } = opts;

  const [now, setNow] = useState<number>(() => clock.nowMs());
  const [sync, setSync] = useState<TimeSyncSnapshot | null>(null);
  const [reason, setReason] = useState<string>('');

  // Keep a live ref so the poll callback never closes over a stale fetcher.
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  // 1 Hz tick — re-renders the UI. Unsubscribes on unmount.
  useEffect(() => {
    const unsub = clock.subscribe(refreshMs, (t) => setNow(t));
    return unsub;
  }, [clock, refreshMs]);

  // Solana drift poller. Pauses while the tab is hidden.
  const poll = useCallback(async () => {
    try {
      const res = await fetcherRef.current('/api/clock/solana-time', {
        headers: authHeaders(),
        cache: 'no-store',
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setReason(j?.error ?? `Solana RPC error (${res.status})`);
        setSync((prev) => (prev ? { ...prev, healthy: false } : prev));
        return;
      }
      const j = (await res.json()) as { snapshot: TimeSyncSnapshot };
      if (j?.snapshot) {
        setSync(j.snapshot);
        setReason('');
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setReason(msg);
      setSync((prev) => (prev ? { ...prev, healthy: false } : prev));
    }
  }, []);

  useEffect(() => {
    let id: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      if (id != null) return;
      void poll();
      id = setInterval(poll, solanaPollMs);
    };

    const stop = () => {
      if (id != null) clearInterval(id);
      id = null;
    };

    const onVis = () => {
      if (typeof document === 'undefined') return;
      if (document.hidden) stop();
      else start();
    };

    start();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      stop();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }, [poll, solanaPollMs]);

  return useMemo<MasterClockState>(() => {
    const localDate = new Date(now);
    // Always emit a ticking solana time. Before the first RPC sample arrives
    // (or while it's failing) we fall back to the local clock and mark it
    // `solanaEstimated` so the UI can annotate. Drift is shown as "—" in
    // that mode since we have no real sample to measure against.
    const solanaDate = sync
      ? new Date(sync.solanaUtcMs + (now - sync.sampledAtMs))
      : localDate;
    return {
      local: localDate,
      utc: localDate,
      solana: solanaDate,
      solanaEstimated: !sync,
      sync,
      healthy: sync?.healthy ?? false,
      reason,
    };
  }, [now, sync, reason]);
}
