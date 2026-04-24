'use client';

/**
 * DeployButton — Rail 0.D manual trigger.
 *
 * Header-mounted button that:
 *   1. POSTs to /api/deploy with `{ trigger: 'manual', stream: true }`.
 *   2. Reads the SSE event stream and renders a live log overlay.
 *   3. Auto-closes 8s after success (operator can pin it open).
 *   4. Also polls /api/deploy GET on mount to surface in-flight deploys
 *      (e.g. one started by webhook or watchdog) so the operator can
 *      attach to them.
 *
 * The button itself shows three states:
 *   idle   — "Deploy" + cloud icon
 *   armed  — pulsing while a deploy is running anywhere on Optimus
 *   error  — last deploy failed (until dismissed)
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { authHeaders } from '@/lib/auth-headers';

interface DeployEvent {
  ts: number;
  step: string;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
}

type ButtonState = 'idle' | 'running' | 'success' | 'error';

interface InFlight {
  id: string;
  trigger: string;
  ageMs: number;
}

export default function DeployButton() {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [state, setState] = useState<ButtonState>('idle');
  const [events, setEvents] = useState<DeployEvent[]>([]);
  const [inFlight, setInFlight] = useState<InFlight | null>(null);
  const [resultSummary, setResultSummary] = useState<string>('');
  const abortRef = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const autoCloseRef = useRef<number | null>(null);

  // Poll for in-flight deploys every 10s when idle so the badge surfaces
  // anything kicked off by webhook/watchdog from another origin.
  useEffect(() => {
    if (state === 'running') return;
    let cancel = false;
    const poll = async () => {
      try {
        const res = await fetch('/api/deploy', { headers: authHeaders() });
        if (!res.ok) return;
        const j = (await res.json()) as { inFlight?: InFlight | null };
        if (cancel) return;
        setInFlight(j.inFlight ?? null);
      } catch { /* noop */ }
    };
    void poll();
    const id = window.setInterval(poll, 10_000);
    return () => { cancel = true; clearInterval(id); };
  }, [state]);

  const cancel = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  const startDeploy = useCallback(async () => {
    if (state === 'running') {
      setOpen(true);
      return;
    }
    setState('running');
    setEvents([]);
    setResultSummary('');
    setOpen(true);
    if (autoCloseRef.current) { window.clearTimeout(autoCloseRef.current); autoCloseRef.current = null; }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch('/api/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ trigger: 'manual', stream: true }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const txt = await res.text().catch(() => '');
        setState('error');
        setResultSummary(`HTTP ${res.status}: ${txt.slice(0, 200)}`);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let finalStatus: 'success' | 'failed' | 'skipped' | null = null;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        // Parse complete SSE messages (terminated by \n\n).
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let evtName = 'message';
          let dataLine = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) evtName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (!dataLine) continue;
          try {
            const data = JSON.parse(dataLine);
            if (evtName === 'result') {
              finalStatus = data.status;
              setResultSummary(
                `${String(data.status).toUpperCase()} · ${(data.prevSha ?? '?').slice(0, 7)} → ${(data.targetSha ?? '?').slice(0, 7)} · ${Math.round((data.durationMs ?? 0) / 1000)}s`,
              );
            } else if (evtName === 'error') {
              finalStatus = 'failed';
              setResultSummary(`ERROR: ${String(data.error ?? '').slice(0, 200)}`);
            } else if (evtName === 'start') {
              // Initial event with id — no log needed.
            } else {
              setEvents((prev) => [...prev, data as DeployEvent]);
            }
          } catch { /* noop bad JSON */ }
        }
      }
      if (finalStatus === 'failed') setState('error');
      else if (finalStatus === 'skipped' || finalStatus === 'success') {
        setState('success');
        if (!pinned) {
          autoCloseRef.current = window.setTimeout(() => setOpen(false), 8000);
        }
      } else setState('error');
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') {
        setState('idle');
        return;
      }
      setState('error');
      setResultSummary(`Network: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      abortRef.current = null;
    }
  }, [state, pinned]);

  // Auto-scroll log
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [events]);

  const externalDeployBadge = state === 'idle' && inFlight;
  const buttonClass = ['deploy-btn', state, externalDeployBadge ? 'external' : ''].filter(Boolean).join(' ');

  return (
    <div className="deploy-btn-wrap">
      <button
        type="button"
        className={buttonClass}
        onClick={() => {
          if (externalDeployBadge) {
            // attach to in-flight: just open the log (no new deploy)
            setOpen(true);
            return;
          }
          if (state === 'running') {
            setOpen((v) => !v);
            return;
          }
          void startDeploy();
        }}
        title={
          state === 'running' ? 'Deploy in progress · click to view log'
          : externalDeployBadge ? `Deploy in flight (${inFlight?.trigger}) · click to view`
          : state === 'error' ? `Last deploy failed · ${resultSummary}`
          : 'Pull origin/main and rebuild ops-console on Optimus'
        }
      >
        <span className="deploy-btn-dot" />
        <span className="deploy-btn-label">
          {state === 'running' ? 'Deploying…' :
           externalDeployBadge ? `Deploy (${inFlight?.trigger})` :
           state === 'error' ? 'Deploy failed' :
           state === 'success' ? 'Deployed ✓' :
           'Deploy'}
        </span>
      </button>

      {open && (
        <div className="deploy-panel" role="dialog" aria-label="Deploy log">
          <div className="deploy-panel-head">
            <span className="deploy-panel-title">
              Optimus Deploy {state === 'running' ? '· streaming' : state === 'success' ? '· complete' : state === 'error' ? '· FAILED' : ''}
            </span>
            <label className="deploy-panel-pin">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => {
                  setPinned(e.target.checked);
                  if (e.target.checked && autoCloseRef.current) {
                    window.clearTimeout(autoCloseRef.current);
                    autoCloseRef.current = null;
                  }
                }}
              />
              pin
            </label>
            {state === 'running' && (
              <button type="button" className="deploy-panel-cancel" onClick={cancel} title="Disconnect from log stream (deploy keeps running on Optimus)">
                detach
              </button>
            )}
            <button type="button" className="deploy-panel-close" onClick={() => setOpen(false)} aria-label="Close">×</button>
          </div>
          {resultSummary && (
            <div className={`deploy-panel-summary level-${state}`}>{resultSummary}</div>
          )}
          <div ref={logRef} className="deploy-panel-log">
            {events.length === 0 ? (
              <div className="deploy-panel-empty">waiting for stream…</div>
            ) : (
              events.map((e, i) => (
                <div key={i} className={`deploy-line level-${e.level}`}>
                  <span className="deploy-line-step">[{e.step}]</span>{' '}
                  <span className="deploy-line-msg">{e.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
