'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { authHeaders } from '@/lib/auth-headers';

/**
 * TEO liveness badge.
 *
 * Polls /api/agent/teo/health every 30 seconds and shows a single-glance
 * indicator: green/amber/red + uptime + active provider.
 *
 * The route this hits is a server-side proxy (lib/teo-config.ts) — that
 * way this component works from both PRIMARY (localhost) and Vercel
 * without mixed-content errors.
 *
 * Click to open a tooltip panel with more detail + manual refresh.
 *
 * Visual states:
 *   🟢 TEO · {provider} · up {uptime}     — healthy, <1s latency
 *   🟡 TEO · slow ({latency}ms)           — reachable but slow
 *   🔴 TEO · unreachable                  — gateway down or misconfigured
 *   ⚫ TEO · not configured               — no HEADLESS_URL/KEY set
 */

interface TeoHealth {
  ok: boolean;
  source: 'server' | 'public' | 'none' | 'unreachable';
  latencyMs: number;
  error?: string;
  hint?: string;
  teoStatus?: number;
  teo?: {
    status?: string;
    uptime?: number;
    hostname?: string;
    provider?: string;
    ollama?: boolean | null;
    agents?: {
      system?: { model?: string };
      project?: { model?: string };
    };
    timeoutMs?: number;
  };
}

function fmtUptime(seconds?: number): string {
  if (!seconds || seconds <= 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${Math.floor(seconds % 60)}s`;
  return `${Math.floor(seconds)}s`;
}

export default function TeoLivenessBadge() {
  const [health, setHealth] = useState<TeoHealth | null>(null);
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(true);

  const fetchHealth = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/agent/teo/health', {
        headers: authHeaders(),
        cache: 'no-store',
      });
      const data: TeoHealth = await res.json();
      if (mounted.current) setHealth(data);
    } catch (e) {
      if (mounted.current) {
        setHealth({
          ok: false,
          source: 'unreachable',
          latencyMs: 0,
          error: e instanceof Error ? e.message : 'fetch failed',
        });
      }
    } finally {
      if (mounted.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    fetchHealth();
    const id = setInterval(fetchHealth, 30_000);
    return () => {
      mounted.current = false;
      clearInterval(id);
    };
  }, [fetchHealth]);

  const pill = (() => {
    if (!health) return { dot: '⏳', label: 'TEO · checking' };
    if (health.source === 'none') return { dot: '⚫', label: 'TEO · not configured' };
    if (!health.ok) return { dot: '🔴', label: 'TEO · unreachable' };
    if (health.latencyMs > 2000) return { dot: '🟡', label: `TEO · slow (${health.latencyMs}ms)` };
    const provider = health.teo?.provider ?? '?';
    return { dot: '🟢', label: `TEO · ${provider} · ${fmtUptime(health.teo?.uptime)}` };
  })();

  return (
    <div className="teo-badge-root" style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        type="button"
        className="teo-badge-pill"
        onClick={() => setOpen((v) => !v)}
        title={
          health?.ok
            ? `TEO/Optimus ${health.teo?.hostname ?? ''} · provider=${health.teo?.provider} · uptime=${fmtUptime(
                health.teo?.uptime,
              )} · latency=${health.latencyMs}ms (agent gateway on your trading host — UI in the browser, signing on that machine)`
            : `${health?.error ?? 'checking TEO gateway'} — Optimus/TEO is the machine that should run :4400. Private LAN is not routable from the public internet.`
        }
        style={{
          fontSize: 11,
          padding: '2px 8px',
          borderRadius: 10,
          border: '1px solid rgba(255,255,255,0.08)',
          background: 'rgba(0,0,0,0.35)',
          color: 'inherit',
          cursor: 'pointer',
          lineHeight: 1.6,
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ marginRight: 4 }}>{pill.dot}</span>
        {pill.label}
      </button>
      {open && (
        <div
          className="teo-badge-popover"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            right: 0,
            zIndex: 50,
            minWidth: 280,
            padding: 12,
            borderRadius: 8,
            border: '1px solid rgba(255,255,255,0.08)',
            background: 'rgba(10,12,18,0.98)',
            color: '#e6edf3',
            fontSize: 12,
            boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 13 }}>🖥 TEO / Optimus Gateway</strong>
            <button
              type="button"
              onClick={fetchHealth}
              disabled={refreshing}
              style={{
                fontSize: 10,
                padding: '2px 6px',
                borderRadius: 4,
                border: '1px solid rgba(255,255,255,0.1)',
                background: 'transparent',
                color: 'inherit',
                cursor: 'pointer',
              }}
            >
              {refreshing ? '...' : '↻ refresh'}
            </button>
          </div>

          {!health && <div>Checking…</div>}

          {health && health.source === 'none' && (
            <div>
              <div style={{ color: '#f59e0b', marginBottom: 6 }}>Not configured.</div>
              <div style={{ opacity: 0.8 }}>
                Set <code>HEADLESS_URL</code> and <code>HEADLESS_KEY</code> in <code>.env.local</code>
                {' '}on PRIMARY (or on Vercel). Or set the legacy{' '}
                <code>NEXT_PUBLIC_HEADLESS_URL / _KEY</code> pair.
              </div>
            </div>
          )}

          {health && health.source !== 'none' && !health.ok && (
            <div>
              <div style={{ color: '#ef4444', marginBottom: 6 }}>Unreachable from this browser tab.</div>
              <div style={{ opacity: 0.75, fontSize: 11, marginBottom: 8 }}>
                Expected when this page is on Vercel and HEADLESS_URL is a home LAN (192.168.x) — the public internet cannot route there.
                Use ops-console on the machine on that LAN, a Tailscale/Cloudflare tunnel URL in env, or localhost.
              </div>
              <div style={{ opacity: 0.85, marginBottom: 6 }}>{health.error}</div>
              {health.hint && <div style={{ opacity: 0.6 }}>{health.hint}</div>}
              <div style={{ opacity: 0.5, marginTop: 8 }}>
                latency: {health.latencyMs}ms · source: {health.source}
              </div>
            </div>
          )}

          {health && health.ok && health.teo && (
            <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px' }}>
              <dt style={{ opacity: 0.6 }}>host</dt>
              <dd style={{ margin: 0 }}>{health.teo.hostname}</dd>
              <dt style={{ opacity: 0.6 }}>provider</dt>
              <dd style={{ margin: 0 }}>
                {health.teo.provider}
                {health.teo.ollama === true && ' (ollama up)'}
                {health.teo.ollama === false && ' (ollama down)'}
              </dd>
              <dt style={{ opacity: 0.6 }}>system model</dt>
              <dd style={{ margin: 0 }}>{health.teo.agents?.system?.model ?? '—'}</dd>
              <dt style={{ opacity: 0.6 }}>project model</dt>
              <dd style={{ margin: 0 }}>{health.teo.agents?.project?.model ?? '—'}</dd>
              <dt style={{ opacity: 0.6 }}>uptime</dt>
              <dd style={{ margin: 0 }}>{fmtUptime(health.teo.uptime)}</dd>
              <dt style={{ opacity: 0.6 }}>timeout</dt>
              <dd style={{ margin: 0 }}>
                {health.teo.timeoutMs ? `${health.teo.timeoutMs / 1000}s` : '—'}
              </dd>
              <dt style={{ opacity: 0.6 }}>latency</dt>
              <dd style={{ margin: 0 }}>{health.latencyMs}ms</dd>
              <dt style={{ opacity: 0.6 }}>keys via</dt>
              <dd style={{ margin: 0 }}>
                {health.source === 'server' ? 'server env ✅' : 'public env ⚠'}
              </dd>
            </dl>
          )}
        </div>
      )}
    </div>
  );
}
