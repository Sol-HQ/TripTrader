'use client';

import { useState, useEffect, useCallback } from 'react';
import HoldToConfirm from '@/components/HoldToConfirm';
import { authHeaders } from '@/lib/auth-headers';

export interface SettingsData {
  helius_plan: string;
  jupiter_plan: string;
  supabase_plan: string;
  helius_rps_override: number | null;
  jupiter_rps_override: number | null;
  retention_hours: number;
  jupiter_price_poll_ms: number;
  helius_health_poll_ms: number;
  execution_mode: string;
  dry_run: boolean;
  network: string;
  max_trade_size_sol: number;
  slippage_bps: number;
  log_level: string;
  // ── Expanded trading config ──
  stop_loss_pct: number;
  take_profit_pct: number;
  trailing_stop_pct: number;
  max_open_positions: number;
  min_sol_reserve: number;
  buy_cooldown_ms: number;
  sell_cooldown_ms: number;
  consecutive_logic: boolean;
  dca_enabled: boolean;
  dca_interval_ms: number;
  dca_amount_sol: number;
  execution_backend: string;  // 'jupiter' | 'helius'
  // ── Retention knobs (migration 010) ──
  agent_conversation_days?: number;
  agent_context_days?: number;
  closed_position_days?: number;
  agent_task_days?: number;
}

interface Props {
  settings: SettingsData;
  onSave: (key: string, value: unknown) => void;
}

export default function SettingsPanel({ settings, onSave }: Props) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Staged edits for destructive settings — user picks a value in the UI but
  // it doesn't persist until they press-and-hold the confirm button. Prevents
  // accidental changes to retention, network, execution backend, etc.
  const [stagedNetwork, setStagedNetwork] = useState<string | null>(null);
  const [stagedBackend, setStagedBackend] = useState<string | null>(null);
  const [stagedRetentionHours, setStagedRetentionHours] = useState<number | null>(null);
  const [stagedAgentConvDays, setStagedAgentConvDays] = useState<number | null>(null);
  const [stagedAgentCtxDays, setStagedAgentCtxDays] = useState<number | null>(null);
  const [stagedClosedPosDays, setStagedClosedPosDays] = useState<number | null>(null);
  const [stagedAgentTaskDays, setStagedAgentTaskDays] = useState<number | null>(null);

  const update = (key: keyof SettingsData, value: unknown) => {
    onSave(key, value);
  };

  // Retention preview + manual purge run
  interface PreviewRow { table_name: string; total_rows: number; to_purge: number; cutoff: string }
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [purgeStatus, setPurgeStatus] = useState<string>('');
  const [purgeStatusKind, setPurgeStatusKind] = useState<'ok' | 'err' | ''>('');

  const loadPreview = useCallback(async () => {
    try {
      const res = await fetch('/api/settings/retention', { headers: authHeaders() });
      if (!res.ok) { setPreview([]); return; }
      const data = await res.json();
      setPreview(Array.isArray(data.preview) ? data.preview : []);
    } catch { setPreview([]); }
  }, []);

  const runPurge = useCallback(async () => {
    setPurgeStatus('Running…');
    setPurgeStatusKind('');
    try {
      const res = await fetch('/api/settings/retention', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
      });
      const data = await res.json();
      if (!res.ok) {
        setPurgeStatus(`Error: ${data.error ?? 'purge failed'}`);
        setPurgeStatusKind('err');
        return;
      }
      setPurgeStatus(`Purged ${data.total ?? 0} rows`);
      setPurgeStatusKind('ok');
      loadPreview();
    } catch (e) {
      setPurgeStatus(`Error: ${(e as Error).message}`);
      setPurgeStatusKind('err');
    }
  }, [loadPreview]);

  // Load preview once when advanced section opens
  useEffect(() => {
    if (showAdvanced && preview === null) loadPreview();
  }, [showAdvanced, preview, loadPreview]);

  return (
    <div className="settings-grid">
      {/* ── Live Status Dashboard ─────────────── */}
      <div className="settings-section">
        <div className="settings-section-title">Live Status</div>
        <div className="setting-row">
          <span className="setting-key">Execution Mode</span>
          <span className={`badge ${settings.execution_mode}`}>{settings.execution_mode.toUpperCase()}</span>
        </div>
        <div className="setting-row">
          <span className="setting-key">Trading</span>
          <span className={`badge ${settings.dry_run ? 'alert' : 'autopilot'}`}>
            {settings.dry_run ? 'DRY RUN' : 'LIVE'}
          </span>
        </div>
        {/* Network — hold-to-confirm. Switching mainnet↔devnet mid-session is
            destructive (invalidates in-flight quotes, reroutes wallet calls).
            User stages a choice then press-and-holds to apply. */}
        <div className={`setting-row ${stagedNetwork !== null ? 'staged' : ''}`}>
          <span className="setting-key">Network</span>
          <select
            className="setting-select setting-select-compact"
            title="Solana network — devnet for testing, mainnet for real trades"
            value={stagedNetwork ?? settings.network ?? 'mainnet'}
            onChange={(e) => {
              const v = e.target.value;
              setStagedNetwork(v === (settings.network ?? 'mainnet') ? null : v);
            }}
          >
            <option value="mainnet">Mainnet-Beta</option>
            <option value="devnet">Devnet (testing)</option>
          </select>
          {stagedNetwork !== null && (
            <span className="setting-staged-actions">
              <HoldToConfirm
                variant="danger"
                label="Hold to switch"
                confirmLabel="Holding…"
                doneLabel="Switched ✓"
                onConfirm={() => {
                  onSave('network', stagedNetwork);
                  setStagedNetwork(null);
                }}
              />
              <button className="setting-cancel-btn" onClick={() => setStagedNetwork(null)}>Cancel</button>
            </span>
          )}
        </div>
        <div className="setting-row">
          <span className="setting-key">Max Trade Size</span>
          <span className="setting-value">{settings.max_trade_size_sol} SOL</span>
        </div>
        <div className="setting-row">
          <span className="setting-key">Slippage</span>
          <span className="setting-value">{(settings.slippage_bps / 100).toFixed(2)}%</span>
        </div>
        {/* Execution Backend — hold-to-confirm. Swapping backends mid-session
            changes tx routing (Jupiter managed vs Helius staked sender). */}
        <div className={`setting-row ${stagedBackend !== null ? 'staged' : ''}`}>
          <span className="setting-key">
            Execution Backend
            <span className="setting-tip" title="Jupiter: managed landing via /execute (recommended). Helius: staked connections for direct send.">ⓘ</span>
          </span>
          <select
            className="setting-select setting-select-compact"
            title="Execution backend — Jupiter managed landing or Helius staked connections"
            value={stagedBackend ?? settings.execution_backend ?? 'jupiter'}
            onChange={(e) => {
              const v = e.target.value;
              setStagedBackend(v === (settings.execution_backend ?? 'jupiter') ? null : v);
            }}
          >
            <option value="jupiter">Jupiter (managed)</option>
            <option value="helius">Helius (staked)</option>
          </select>
          {stagedBackend !== null && (
            <span className="setting-staged-actions">
              <HoldToConfirm
                variant="danger"
                label="Hold to swap"
                confirmLabel="Holding…"
                doneLabel="Swapped ✓"
                onConfirm={() => {
                  onSave('execution_backend', stagedBackend);
                  setStagedBackend(null);
                }}
              />
              <button className="setting-cancel-btn" onClick={() => setStagedBackend(null)}>Cancel</button>
            </span>
          )}
        </div>
        <div className="setting-row">
          <span className="setting-key">SOL Reserve</span>
          <span className="setting-value">{settings.min_sol_reserve ?? 0.05} SOL</span>
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Global Max Positions
            <span className="setting-tip" title="Total max open positions across ALL strategies combined. Each strategy also has its own per-strategy limit in Config.">ⓘ</span>
          </span>
          <input className="setting-input setting-input-sm" type="number" min={1} max={20} step={1}
            title="Global max open positions across all strategies"
            value={settings.max_open_positions ?? 3}
            onChange={(e) => onSave('max_open_positions', Number(e.target.value))} />
        </div>
      </div>

      {/* ── Risk Summary ─────────────── */}
      <div className="settings-section">
        <div className="settings-section-title">Risk Profile</div>
        {(settings.stop_loss_pct ?? 0) > 0 ? (
          <div className="setting-row">
            <span className="setting-key">Stop Loss</span>
            <span className="setting-value setting-value-red">{settings.stop_loss_pct}%</span>
          </div>
        ) : (
          <div className="setting-row">
            <span className="setting-key">Stop Loss</span>
            <span className="setting-value dim">OFF</span>
          </div>
        )}
        {(settings.take_profit_pct ?? 0) > 0 ? (
          <div className="setting-row">
            <span className="setting-key">Take Profit</span>
            <span className="setting-value setting-value-green">{settings.take_profit_pct}%</span>
          </div>
        ) : (
          <div className="setting-row">
            <span className="setting-key">Take Profit</span>
            <span className="setting-value dim">OFF</span>
          </div>
        )}
        {(settings.trailing_stop_pct ?? 0) > 0 ? (
          <div className="setting-row">
            <span className="setting-key">Trailing Stop</span>
            <span className="setting-value">{settings.trailing_stop_pct}%</span>
          </div>
        ) : (
          <div className="setting-row">
            <span className="setting-key">Trailing Stop</span>
            <span className="setting-value dim">OFF</span>
          </div>
        )}
        <div className="setting-row">
          <span className="setting-key">Sequence Discipline</span>
          <span className={`badge ${settings.consecutive_logic ? 'alert' : 'observe'}`}>
            {settings.consecutive_logic ? 'ENFORCED' : 'OFF'}
          </span>
        </div>
        <div className="setting-row">
          <span className="setting-key">DCA</span>
          <span className={`badge ${settings.dca_enabled ? 'alert' : 'observe'}`}>
            {settings.dca_enabled ? `ON · ${(settings.dca_amount_sol ?? 0.01)} SOL / ${Math.floor((settings.dca_interval_ms ?? 60000) / 60000)}min` : 'OFF'}
          </span>
        </div>
        <div className="setting-row">
          <span className="setting-key">Buy Cooldown</span>
          <span className="setting-value">{Math.floor((settings.buy_cooldown_ms ?? 5000) / 1000)}s</span>
        </div>
        <div className="setting-row">
          <span className="setting-key">Sell Cooldown</span>
          <span className="setting-value">{Math.floor((settings.sell_cooldown_ms ?? 5000) / 1000)}s</span>
        </div>
      </div>

      {/* ── Advanced / Integrations (collapsible) ── */}
      <div className="settings-section">
        <button
          className="settings-section-title settings-advanced-toggle"
          onClick={() => setShowAdvanced(!showAdvanced)}
        >
          Advanced & Integrations {showAdvanced ? '▾' : '▸'}
        </button>

        {showAdvanced && (
          <>
            <div className="setting-row">
              <span className="setting-key">Log Level</span>
              <select
                className="setting-select"
                title="Log verbosity level"
                value={settings.log_level}
                onChange={(e) => update('log_level', e.target.value)}
              >
                <option value="debug">Debug</option>
                <option value="info">Info</option>
                <option value="warn">Warn</option>
                <option value="error">Error</option>
              </select>
            </div>

            {/* ── Data Retention (hold-to-confirm on all knobs) ──
                Each value stages locally; user presses and holds to persist.
                Preview table shows exactly how many rows will be purged with
                the current saved settings (NOT the staged values). Running
                the purge requires hold-to-confirm on the red button. */}
            <div className="retention-card">
              <div className="settings-sub-label">Data Retention</div>

              {/* Hot: execution attempts + incidents */}
              <StagedHoursRow
                label="Hot Data"
                tip="execution_attempts + incident_log. Open positions are always preserved regardless."
                value={settings.retention_hours}
                staged={stagedRetentionHours}
                setStaged={setStagedRetentionHours}
                min={1}
                max={24 * 90}
                unit="hrs"
                onConfirm={(v) => onSave('retention_hours', v)}
              />
              <StagedDaysRow
                label="Chat History"
                tip="agent_conversations"
                value={settings.agent_conversation_days ?? 90}
                staged={stagedAgentConvDays}
                setStaged={setStagedAgentConvDays}
                min={1}
                max={730}
                onConfirm={(v) => onSave('agent_conversation_days', v)}
              />
              <StagedDaysRow
                label="Agent Context"
                tip="agent_context (snapshots, decisions)"
                value={settings.agent_context_days ?? 180}
                staged={stagedAgentCtxDays}
                setStaged={setStagedAgentCtxDays}
                min={1}
                max={730}
                onConfirm={(v) => onSave('agent_context_days', v)}
              />
              <StagedDaysRow
                label="Closed Positions"
                tip="positions (closed only — open rows never purged)"
                value={settings.closed_position_days ?? 365}
                staged={stagedClosedPosDays}
                setStaged={setStagedClosedPosDays}
                min={7}
                max={365 * 5}
                onConfirm={(v) => onSave('closed_position_days', v)}
              />
              <StagedDaysRow
                label="Agent Tasks"
                tip="agent_tasks (completed + failed only — pending/running kept)"
                value={settings.agent_task_days ?? 14}
                staged={stagedAgentTaskDays}
                setStaged={setStagedAgentTaskDays}
                min={1}
                max={180}
                onConfirm={(v) => onSave('agent_task_days', v)}
              />

              {preview && preview.length > 0 && (
                <table className="retention-preview-table">
                  <thead>
                    <tr><th>Table</th><th className="num">Rows</th><th className="num">Will purge</th></tr>
                  </thead>
                  <tbody>
                    {preview.map((row) => (
                      <tr key={row.table_name}>
                        <td>{row.table_name}</td>
                        <td className="num">{Number(row.total_rows).toLocaleString()}</td>
                        <td className={`purge-count ${row.to_purge === 0 ? 'zero' : ''}`}>
                          {row.to_purge === 0 ? '—' : Number(row.to_purge).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <div className="retention-actions">
                <button className="setting-cancel-btn" onClick={loadPreview} title="Refresh preview counts">
                  ↻ Refresh
                </button>
                <HoldToConfirm
                  variant="danger"
                  label="Hold to purge now"
                  confirmLabel="Purging…"
                  doneLabel="Purged ✓"
                  onConfirm={runPurge}
                />
                {purgeStatus && (
                  <span className={`retention-status ${purgeStatusKind}`}>{purgeStatus}</span>
                )}
              </div>
            </div>

            <div className="settings-sub-label">Infrastructure</div>
            <div className="setting-row">
              <span className="setting-key">Helius</span>
              <span className="setting-value-label">{settings.helius_plan}</span>
            </div>
            <div className="setting-row">
              <span className="setting-key">Jupiter</span>
              <span className="setting-value-label">{settings.jupiter_plan}</span>
            </div>
            <div className="setting-row">
              <span className="setting-key">Supabase</span>
              <span className="setting-value-label">{settings.supabase_plan}</span>
            </div>

            <div className="settings-sub-label">Price Stream</div>
            <div className="setting-row">
              <span className="setting-key">Jupiter Poll</span>
              <span className="setting-value">{settings.jupiter_price_poll_ms}ms</span>
            </div>
            <div className="setting-row">
              <span className="setting-key">Helius Health</span>
              <span className="setting-value">{settings.helius_health_poll_ms}ms</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ── StagedHoursRow / StagedDaysRow ───────────────────────
   Small helpers for the retention card. Each one renders a label + input
   and — when the input value diverges from the currently saved value —
   a hold-to-confirm button that commits the change. Lets the user type
   freely without accidentally triggering a save on every keystroke. */

interface StagedRowProps {
  label: string;
  tip?: string;
  value: number;
  staged: number | null;
  setStaged: (v: number | null) => void;
  min: number;
  max: number;
  onConfirm: (v: number) => void;
}

function StagedHoursRow(props: StagedRowProps & { unit: string }) {
  return <StagedNumberRow {...props} />;
}
function StagedDaysRow(props: StagedRowProps) {
  return <StagedNumberRow {...props} unit="days" />;
}

function StagedNumberRow({
  label, tip, value, staged, setStaged, min, max, unit, onConfirm,
}: StagedRowProps & { unit: string }) {
  const current = staged ?? value;
  const pending = staged !== null && staged !== value;
  return (
    <div className={`setting-row ${pending ? 'staged' : ''}`}>
      <span className="setting-key">
        {label}
        {tip && <span className="setting-tip" title={tip}>ⓘ</span>}
      </span>
      <div className="setting-input-group">
        <input
          className="setting-input"
          type="number"
          min={min}
          max={max}
          value={current}
          title={`${label} (${min}–${max} ${unit})`}
          aria-label={label}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (!Number.isFinite(n)) return;
            setStaged(n === value ? null : n);
          }}
        />
        <span className="setting-unit">{unit}</span>
      </div>
      {pending && (
        <span className="setting-staged-actions">
          <HoldToConfirm
            label="Hold to save"
            confirmLabel="Holding…"
            doneLabel="Saved ✓"
            onConfirm={() => {
              if (staged === null) return;
              const clamped = Math.min(Math.max(staged, min), max);
              onConfirm(clamped);
              setStaged(null);
            }}
          />
          <button className="setting-cancel-btn" onClick={() => setStaged(null)}>Cancel</button>
        </span>
      )}
    </div>
  );
}
