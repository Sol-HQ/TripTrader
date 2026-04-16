'use client';

import { useState, useEffect, useCallback } from 'react';
import HoldToConfirm from '@/components/HoldToConfirm';
import { authHeaders } from '@/lib/auth-headers';

/** Small inline tooltip indicator used next to setting labels. Same visual
 *  contract as the one in AutopilotPanel — kept local so SettingsPanel has
 *  zero cross-component coupling. */
function Tip({ text }: { text: string }) {
  return (
    <span className="setting-tip" title={text} aria-label={text}>ⓘ</span>
  );
}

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
  /** REAL network mode — single source of truth for what the app is actually
   *  talking to. Lives in page.tsx (localStorage 'kt-network-mode') and is
   *  toggled via the header switcher. This panel only DISPLAYS it; changing
   *  it must be done through the header so that wallet providers, RPC
   *  clients, and Jupiter Terminal all switch together. */
  networkMode?: 'devnet' | 'mainnet';
}

export default function SettingsPanel({ settings, onSave, networkMode = 'devnet' }: Props) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Staged edits for destructive settings — user picks a value in the UI but
  // it doesn't persist until they press-and-hold the confirm button. Prevents
  // accidental changes to execution backend, retention, etc. Note: Network is
  // NOT staged here — it's owned by the header toggle (see networkMode prop).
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
          <span className="setting-key">
            Execution Mode
            <Tip text="OBSERVE = bot only watches and logs. ALERT = bot logs + fires notifications but does not trade. AUTO = bot places real trades through Jupiter when rules fire. Change from the Autopilot panel." />
          </span>
          <span className={`badge ${settings.execution_mode}`}>{settings.execution_mode.toUpperCase()}</span>
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Trading
            <Tip text="DRY RUN = simulated fills only (nothing on-chain). LIVE = real on-chain trades. Flip this from the Autopilot panel where safety checks apply." />
          </span>
          <span className={`badge ${settings.dry_run ? 'alert' : 'autopilot'}`}>
            {settings.dry_run ? 'DRY RUN' : 'LIVE'}
          </span>
        </div>
        {/* Network — READ-ONLY reflection of real `networkMode` (lives in
            page.tsx / localStorage, toggled via the header). Switching
            networks must happen from the header so wallet providers, RPC
            clients, and Jupiter all rewire together. Previously this was a
            select bound to a ghost `settings.network` DB row that no
            consumer read — causing the displayed value to drift from reality. */}
        <div className="setting-row">
          <span className="setting-key">
            Network
            <Tip text="Read-only. Switch networks from the header toggle so wallet, RPC, and Jupiter all swap together." />
          </span>
          <span className={`badge ${networkMode === 'mainnet' ? 'autopilot' : 'observe'}`}>
            {networkMode === 'mainnet' ? 'MAINNET-BETA' : 'DEVNET'}
          </span>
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
        <div className="setting-row">
          <span className="setting-key">
            Stop Loss
            <Tip text="Auto-sell a position if price drops this % below entry. Hard floor on losses. OFF = no automatic stop — position rides it out until a rule or manual sell. Change per-strategy in the Autopilot panel." />
          </span>
          {(settings.stop_loss_pct ?? 0) > 0
            ? <span className="setting-value setting-value-red">{settings.stop_loss_pct}%</span>
            : <span className="setting-value dim">OFF</span>}
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Take Profit
            <Tip text="Auto-sell a position if price rises this % above entry. Locks in gains. OFF = no automatic exit on the upside. Change per-strategy in the Autopilot panel." />
          </span>
          {(settings.take_profit_pct ?? 0) > 0
            ? <span className="setting-value setting-value-green">{settings.take_profit_pct}%</span>
            : <span className="setting-value dim">OFF</span>}
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Trailing Stop
            <Tip text="Dynamic stop that follows price up. As the high-water mark rises, the stop rises with it (but never drops). Fires if price pulls back this % from the peak. OFF = no trailing." />
          </span>
          {(settings.trailing_stop_pct ?? 0) > 0
            ? <span className="setting-value">{settings.trailing_stop_pct}%</span>
            : <span className="setting-value dim">OFF</span>}
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Sequence Discipline
            <Tip text="ENFORCED = bot will not open a new position on a token until any existing position on it is closed. Prevents laddering into a losing trade. OFF = multiple concurrent positions per token allowed (subject to Max Positions)." />
          </span>
          <span className={`badge ${settings.consecutive_logic ? 'alert' : 'observe'}`}>
            {settings.consecutive_logic ? 'ENFORCED' : 'OFF'}
          </span>
        </div>
        <div className="setting-row">
          <span className="setting-key">
            DCA
            <Tip text="Dollar-Cost Averaging. When ON, the bot buys a fixed SOL amount on a fixed interval regardless of price. Use for accumulation, not momentum. Shown as: amount / interval when enabled." />
          </span>
          <span className={`badge ${settings.dca_enabled ? 'alert' : 'observe'}`}>
            {settings.dca_enabled ? `ON · ${(settings.dca_amount_sol ?? 0.01)} SOL / ${Math.floor((settings.dca_interval_ms ?? 60000) / 60000)}min` : 'OFF'}
          </span>
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Buy Cooldown
            <Tip text="Minimum seconds between two BUY executions (any strategy, any token). Prevents the bot from firing multiple buys in the same candle if rules re-trigger rapidly. Counts from the last successful buy." />
          </span>
          <span className="setting-value">{Math.floor((settings.buy_cooldown_ms ?? 5000) / 1000)}s</span>
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Sell Cooldown
            <Tip text="Minimum seconds between two SELL executions. Prevents ping-pong exits on a single position if stop-loss and take-profit both trigger back-to-back during a spike." />
          </span>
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
              <span className="setting-key">
                Log Level
                <Tip text="Console verbosity of the trading-bot service. DEBUG = everything (noisy, for troubleshooting). INFO = normal operations (default). WARN = only problems worth a look. ERROR = only things that went wrong. Does NOT affect data collection — all market prices, trades, and rule evaluations are always stored in Supabase regardless of this setting." />
              </span>
              <select
                className="setting-select"
                title="Log verbosity — controls console output only, not data storage"
                value={settings.log_level}
                onChange={(e) => update('log_level', e.target.value)}
              >
                <option value="debug">Debug — everything</option>
                <option value="info">Info — normal (default)</option>
                <option value="warn">Warn — problems only</option>
                <option value="error">Error — failures only</option>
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
              <span className="setting-key">
                Helius
                <Tip text="Current Helius plan tier. Determines RPC rate limits, DAS calls/sec, sendTx rate, WebSocket connections, and webhook count. Shown read-only here; change via HELIUS_PLAN env var on redeploy." />
              </span>
              <span className="setting-value-label">{settings.helius_plan}</span>
            </div>
            <div className="setting-row">
              <span className="setting-key">
                Jupiter
                <Tip text="Current Jupiter plan tier. Determines quote/swap/execute requests/sec. Free = Lite endpoints (no key), Pro = Ultra endpoints with higher throughput." />
              </span>
              <span className="setting-value-label">{settings.jupiter_plan}</span>
            </div>
            <div className="setting-row">
              <span className="setting-key">
                Supabase
                <Tip text="Current Supabase plan tier. Free = 500MB db + 2GB egress / month. Pro = 8GB db + 250GB egress. Retention settings above control how much of that budget the bot consumes." />
              </span>
              <span className="setting-value-label">{settings.supabase_plan}</span>
            </div>

            <div className="settings-sub-label">Price Stream</div>
            <div className="setting-row">
              <span className="setting-key">
                Jupiter Poll
                <Tip text="How often the bot re-fetches prices from Jupiter Lite Price API. Lower = faster reaction but more API calls. Jupiter caches server-side for ~15s anyway so polling below that is wasted." />
              </span>
              <span className="setting-value">{settings.jupiter_price_poll_ms}ms</span>
            </div>
            <div className="setting-row">
              <span className="setting-key">
                Helius Health
                <Tip text="How often the bot pings Helius to check RPC health and remaining credit budget. Triggers slowdown / pause if limits approach. 60s is plenty." />
              </span>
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
