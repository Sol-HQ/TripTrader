'use client';

import { useState, useEffect, useCallback } from 'react';
import HoldToConfirm from '@/components/HoldToConfirm';
import { authHeaders } from '@/lib/auth-headers';
import {
  getUiTheme,
  getUiTipsEnabled,
  setUiTheme,
  setUiTipsEnabled,
  type UiTheme,
} from '@/lib/ui-preferences';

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
  /** Server + client cap for Jupiter `priorityFeeLamports` (lamports). 0 = only absolute ceiling applies. */
  max_priority_fee_lamports?: number;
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
  /** Kill switch: when true, autopilot does not execute live trades or internal signed sends. */
  trading_halted?: boolean;
  /** ISO timestamp of when trading_halted was last set true (for stale-halt diagnostics). */
  trading_halted_at?: string | null;
  /** Free-form source label: 'manual' | 'rule:<name>' | 'cb:auto' (for stale-halt diagnostics). */
  trading_halted_by?: string | null;
  /** Set true when hourly live trade count exceeds cb_max_trades_per_hour (or manually). */
  circuit_breaker_tripped?: boolean;
  /** 0 = circuit limit off. Counts live strategy/ladder/autotrade completions in a rolling hour (client). */
  cb_max_trades_per_hour?: number;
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
   *  also toggled via the header switcher. This panel displays it and — if
   *  onNetworkToggle is provided — lets the user flip it with a
   *  hold-to-confirm. The callback MUST be page.tsx's toggleNetwork so
   *  wallet providers, RPC clients, Jupiter Terminal, and /api/wallet/*
   *  all re-wire together. */
  networkMode?: 'devnet' | 'mainnet';
  onNetworkToggle?: () => void;
}

export default function SettingsPanel({ settings, onSave, networkMode = 'devnet', onNetworkToggle }: Props) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [uiTheme, setUiThemeState] = useState<UiTheme>('dark');
  const [uiTipsOn, setUiTipsOn] = useState(true);

  useEffect(() => {
    setUiThemeState(getUiTheme());
    setUiTipsOn(getUiTipsEnabled());
  }, []);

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
  void update;  // kept to preserve the original signature; Log Level UI was removed in the pipeline refresh

  // ── Retention preview + pipeline health ──
  //
  // PreviewRow now includes oldest_age_seconds + limit_seconds so each row can
  // render a live progress ("35h / 36h used") and a clear status badge.
  // Health row drives the ACTIVE/STALE/DEAD pipeline badge and the
  // "last purge N hours ago" timestamp that used to live nowhere.
  interface PreviewRow {
    table_name: string;
    total_rows: number;
    to_purge: number;
    cutoff: string | null;
    oldest_age_seconds: number | null;
    limit_seconds: number | null;
  }
  interface HealthRow {
    last_execution_attempt_at: string | null;
    last_incident_at: string | null;
    last_position_update_at: string | null;
    last_agent_write_at: string | null;
    last_purge_at: string | null;
    open_positions_count: number;
    seconds_since_last_write: number | null;
  }
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [health, setHealth] = useState<HealthRow | null>(null);
  interface JupiterKeyStatus {
    label: 'KNIGHT1' | 'KNIGHT2';
    configured: boolean;
    orgId: string;
    role: 'trade + data' | 'data only';
  }
  const [jupiterKeys, setJupiterKeys] = useState<JupiterKeyStatus[] | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());  // drives live relative timers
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

  const loadHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/settings/health', { headers: authHeaders() });
      if (!res.ok) { setHealth(null); return; }
      const data = await res.json();
      setHealth(data.health ?? null);
    } catch { setHealth(null); }
  }, []);

  const loadJupiterKeys = useCallback(async () => {
    try {
      const res = await fetch('/api/jupiter/keys', { headers: authHeaders() });
      if (!res.ok) { setJupiterKeys([]); return; }
      const data = await res.json();
      setJupiterKeys(Array.isArray(data.keys) ? data.keys : []);
    } catch { setJupiterKeys([]); }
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
      loadHealth();
    } catch (e) {
      setPurgeStatus(`Error: ${(e as Error).message}`);
      setPurgeStatusKind('err');
    }
  }, [loadPreview, loadHealth]);

  // Load preview + health once when advanced section opens,
  // then tick every 10s to keep the relative timers honest while the panel
  // is visible. Cleanup on close so we don't poll forever.
  useEffect(() => {
    if (!showAdvanced) return;
    if (preview === null) loadPreview();
    if (health === null) loadHealth();
    if (jupiterKeys === null) loadJupiterKeys();
    const id = setInterval(() => {
      setNowTick(Date.now());
      loadHealth();
    }, 10_000);
    return () => clearInterval(id);
  }, [showAdvanced, preview, health, jupiterKeys, loadPreview, loadHealth, loadJupiterKeys]);

  return (
    <div className="settings-grid">
      {/* ── Appearance (browser-only; Optimus/TEO is the signing host) ─ */}
      <div className="settings-section">
        <div className="settings-section-title">Appearance</div>
        <div className="setting-row">
          <span className="setting-key">
            Theme
            <Tip text="Dark = default terminal look. Light = higher contrast for daylight. Stored in this browser only (kt-ui-theme). Trading and keys stay on Optimus/TEO." />
          </span>
          <select
            className="setting-select setting-select-compact"
            value={uiTheme}
            title="UI color theme"
            onChange={(e) => {
              const v = (e.target.value === 'light' ? 'light' : 'dark') as UiTheme;
              setUiTheme(v);
              setUiThemeState(v);
            }}
          >
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </div>
        <div className="setting-row">
          <span className="setting-key">
            ⓘ hover hints
            <Tip text="Turn off to hide the small ⓘ icons next to labels (titles on controls still work in some browsers). Stored as kt-ui-tips." />
          </span>
          <div
            className={`setting-toggle ${uiTipsOn ? 'on' : ''}`}
            role="switch"
            aria-checked={uiTipsOn ? 'true' : 'false'}
            title="Show or hide ⓘ hint icons"
            onClick={() => {
              const next = !uiTipsOn;
              setUiTipsEnabled(next);
              setUiTipsOn(next);
            }}
          />
        </div>
      </div>

      {/* ── Live Status Dashboard ─────────────── */}
      <div className="settings-section">
        <div className="settings-section-title">Live Status</div>
        <div className="setting-row">
          <span className="setting-key">
            Execution Mode
            <Tip text="Controls what Autopilot does when rules trigger. OBSERVE = silent logging only. NOTIFY = logs + toast/browser notifications (no trades). AUTOPILOT = notify + auto-execute trades via Jupiter. Change from the Autopilot panel." />
          </span>
          <span className={`badge ${settings.execution_mode}`}>
            {settings.execution_mode === 'autopilot'
              ? 'AUTOPILOT'
              : settings.execution_mode === 'alert'
                ? 'NOTIFY ONLY'
                : 'OBSERVING'}
          </span>
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Trading
            <Tip text="PAPER = fetches real Jupiter quotes and logs them but never submits a transaction — nothing on-chain. LIVE = real on-chain swaps with real SOL. Flip this from the Autopilot panel." />
          </span>
          <span className={`badge ${settings.dry_run ? 'alert' : 'autopilot'}`}>
            {settings.dry_run ? 'PAPER' : 'LIVE'}
          </span>
        </div>
        {/* Network — single source of truth is `networkMode` in page.tsx
            (localStorage 'kt-network-mode' + 'kt-network-change' event).
            Either the header toggle OR the hold-to-confirm here calls the
            SAME toggleNetwork() so wallet providers / RPC clients / Jupiter
            Terminal / /api/wallet/balances all re-wire together. The
            previous version bound to a ghost `settings.network` DB column
            that no consumer read, which is why switching here "didn't do
            anything" — it wrote to a dead key. */}
        <div className="setting-row">
          <span className="setting-key">
            Network
            <Tip text="Click the target network and hold to switch. The whole app flips in one step: wallet providers, RPC, Jupiter Terminal, and wallet balances all re-wire. Header toggle does the same thing." />
          </span>
          {onNetworkToggle ? (
            <span className="network-switch-group">
              <span className={`badge ${networkMode === 'mainnet' ? 'autopilot' : 'observe'}`}>
                {networkMode === 'mainnet' ? 'MAINNET-BETA' : 'DEVNET'}
              </span>
              <HoldToConfirm
                variant={networkMode === 'devnet' ? 'danger' : 'default'}
                label={`Hold → ${networkMode === 'devnet' ? 'MAINNET' : 'DEVNET'}`}
                confirmLabel="Switching…"
                doneLabel="Switched ✓"
                onConfirm={onNetworkToggle}
              />
            </span>
          ) : (
            <span className={`badge ${networkMode === 'mainnet' ? 'autopilot' : 'observe'}`}>
              {networkMode === 'mainnet' ? 'MAINNET-BETA' : 'DEVNET'}
            </span>
          )}
        </div>
        <div className="setting-row">
          <span className="setting-key">Max Trade Size</span>
          <span className="setting-value">{settings.max_trade_size_sol} SOL</span>
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Slippage (global max)
            <Tip text="Hard ceiling in basis points (1 bps = 0.01%). Every strategy, ladder, and per-rule slippage is clamped to this value — you can go lower in a strategy, never higher. Jupiter platform fees on routes are separate and shown in the quote." />
          </span>
          <span className="setting-value-group">
            <input className="setting-input setting-input-sm" type="number" min={1} max={5000} step={1}
              title="Global max slippage in basis points"
              value={settings.slippage_bps}
              onChange={(e) => onSave('slippage_bps', Number(e.target.value))} />
            <span className="setting-unit">bps ({(settings.slippage_bps / 100).toFixed(2)}%)</span>
          </span>
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Max priority fee
            <Tip text="Upper bound in lamports for any optional per-strategy priority you set (Jupiter /order). 0 = no specific cap in settings (the API still enforces a hard safety ceiling). MEV / Jito tips are never sent from this app." />
          </span>
          <span className="setting-value-group">
            <input
              className="setting-input setting-input-sm"
              type="number"
              min={0}
              max={20_000_000}
              step={1000}
              title="Max priority fee in lamports (0 = default API cap)"
              value={settings.max_priority_fee_lamports ?? 0}
              onChange={(e) => onSave('max_priority_fee_lamports', Number(e.target.value))}
            />
            <span className="setting-unit">lamports</span>
          </span>
        </div>
        {/* Execution Backend — hold-to-confirm. Swapping backends mid-session
            changes tx routing (Jupiter managed vs Helius staked sender).
            Only affects Autopilot (automated) trades — manual swaps from the
            ServerSwapPanel always use Jupiter. */}
        <div className={`setting-row ${stagedBackend !== null ? 'staged' : ''}`}>
          <span className="setting-key">
            Execution Backend
            <Tip text="Only affects Autopilot trades. Jupiter: managed landing via /execute (recommended, handles retries). Helius: staked connections for direct send (lower latency, no retry). Manual swaps from the top panel always use Jupiter." />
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
          <span className="setting-key">
            SOL Reserve
            <Tip text="Minimum SOL that must remain in the trading wallet after any trade. If a trade would drop the balance below this floor, it is BLOCKED and logged. Prevents accidental drain — always keep enough for rent + tx fees." />
          </span>
          <span className="setting-value-group">
            <input className="setting-input setting-input-sm" type="number" min={0} max={100} step={0.01}
              title="Minimum SOL reserve — trades are blocked if balance would drop below this"
              value={settings.min_sol_reserve ?? 0.05}
              onChange={(e) => onSave('min_sol_reserve', Number(e.target.value))} />
            <span className="setting-unit">SOL floor</span>
          </span>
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
            {/* ── Data Pipeline ──
                Replaces the old user-facing "Log Level" dropdown. The user
                doesn't care about debug vs info verbosity — they care
                whether data is actually cycling. This block answers that in
                plain terms: ACTIVE if anything hit Supabase in the last 5
                min, STALE between 5m-30m, DEAD beyond. log_level still
                lives in the DB for the bot service; it's just not a UI
                control any more. */}
            <DataPipelineBlock health={health} now={nowTick} />

            {/* ── Data Retention (hold-to-confirm on all knobs) ──
                Each row stages locally; user presses and holds to persist.
                Every row shows a live "oldest / limit" timer so you can see
                when the next cycle will bite. Preview table shows current
                row counts + oldest-row age per table. */}
            <div className="retention-card">
              <div className="settings-sub-label">
                Data Retention
                <Tip text="Controls how long each class of data lives in Supabase. Purges run when the trading-bot cycles (or on-demand via Hold to Purge). Timers below show oldest-row age vs the configured limit." />
              </div>

              {/* Hot: execution attempts + incidents */}
              <StagedHoursRow
                label="Hot Data"
                tip="execution_attempts + incident_log. Every trade attempt and incident kept this long. Rows tied to open positions are always preserved."
                value={settings.retention_hours}
                staged={stagedRetentionHours}
                setStaged={setStagedRetentionHours}
                min={1}
                max={24 * 90}
                unit="hrs"
                onConfirm={(v) => onSave('retention_hours', v)}
                previewRows={preview}
                previewKeys={['execution_attempts', 'incident_log']}
                now={nowTick}
              />
              <StagedDaysRow
                label="Chat History"
                tip="agent_conversations — full Copilot / Supabase-agent chat history."
                value={settings.agent_conversation_days ?? 90}
                staged={stagedAgentConvDays}
                setStaged={setStagedAgentConvDays}
                min={1}
                max={730}
                onConfirm={(v) => onSave('agent_conversation_days', v)}
                previewRows={preview}
                previewKeys={['agent_conversations']}
                now={nowTick}
              />
              <StagedDaysRow
                label="Agent Context"
                tip="agent_context — snapshots and decision traces the agent stores between turns."
                value={settings.agent_context_days ?? 180}
                staged={stagedAgentCtxDays}
                setStaged={setStagedAgentCtxDays}
                min={1}
                max={730}
                onConfirm={(v) => onSave('agent_context_days', v)}
                previewRows={preview}
                previewKeys={['agent_context']}
                now={nowTick}
              />
              <StagedDaysRow
                label="Closed Positions"
                tip="positions — only CLOSED rows age out. Open positions are never purged."
                value={settings.closed_position_days ?? 365}
                staged={stagedClosedPosDays}
                setStaged={setStagedClosedPosDays}
                min={7}
                max={365 * 5}
                onConfirm={(v) => onSave('closed_position_days', v)}
                previewRows={preview}
                previewKeys={['positions (closed)']}
                now={nowTick}
              />
              <StagedDaysRow
                label="Agent Tasks"
                tip="agent_tasks — completed + failed rows purge after this many days. Pending / running tasks are always kept."
                value={settings.agent_task_days ?? 14}
                staged={stagedAgentTaskDays}
                setStaged={setStagedAgentTaskDays}
                min={1}
                max={180}
                onConfirm={(v) => onSave('agent_task_days', v)}
                previewRows={preview}
                previewKeys={['agent_tasks (terminal)']}
                now={nowTick}
              />

              {/* Open Positions row — read-only, never purged, shown so the
                  user can see what is being protected alongside the other
                  retention buckets. */}
              <OpenPositionsRow preview={preview} health={health} now={nowTick} />

              {preview && preview.length > 0 && (
                <table className="retention-preview-table">
                  <thead>
                    <tr>
                      <th>Table</th>
                      <th className="num">Rows</th>
                      <th className="num">Oldest</th>
                      <th className="num">Will purge now</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.map((row) => (
                      <tr key={row.table_name}>
                        <td>{row.table_name}</td>
                        <td className="num">{Number(row.total_rows).toLocaleString()}</td>
                        <td className="num">{formatAgeShort(row.oldest_age_seconds)}</td>
                        <td className={`purge-count ${row.to_purge === 0 ? 'zero' : ''}`}>
                          {row.to_purge === 0 ? '—' : Number(row.to_purge).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <div className="retention-actions">
                <span className="retention-last-purge">
                  {health?.last_purge_at
                    ? <>Last purge: <strong>{formatAgeShort(Math.floor((nowTick - new Date(health.last_purge_at).getTime()) / 1000))} ago</strong></>
                    : <>Last purge: <em>never</em></>}
                </span>
                <button className="setting-cancel-btn" onClick={() => { loadPreview(); loadHealth(); }} title="Refresh preview + health">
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
              <div className="retention-footnote">
                Scheduled purges run when the trading-bot service cycles.
                Hold to purge now forces an immediate sweep regardless.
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

            {/* Jupiter API keys (KNIGHT1 / KNIGHT2). We never expose the raw key
                values here — only the configured flag, org ID, and role. */}
            {jupiterKeys && jupiterKeys.length > 0 && (
              <>
                {jupiterKeys.map((k) => (
                  <div className="setting-row" key={k.label}>
                    <span className="setting-key">
                      {k.label}
                      <Tip
                        text={
                          k.label === 'KNIGHT2'
                            ? 'DATA-ONLY Jupiter key. Used for price/v3, price/v2, tokens/v2/search. NEVER permitted on swap/v2/order (with taker) or swap/v2/execute. Runtime guard throws if any caller tries.'
                            : 'Full-access Jupiter key. Used for swap/v2/order (quote + taker), swap/v2/execute, and data reads when KNIGHT2 is missing. Keep this key on TEO only.'
                        }
                      />
                    </span>
                    <span
                      className="setting-value-label"
                      style={{
                        color: k.configured
                          ? k.label === 'KNIGHT2'
                            ? '#a855f7'
                            : '#22c55e'
                          : '#f59e0b',
                      }}
                      title={
                        k.configured
                          ? `${k.role}${k.orgId ? ` • org ${k.orgId}` : ''}`
                          : 'Not configured'
                      }
                    >
                      {k.configured ? `${k.role} ✓` : 'not set'}
                    </span>
                  </div>
                ))}
              </>
            )}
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
   freely without accidentally triggering a save on every keystroke.

   v2 additions: each row now renders a live "oldest: 35h 22m / limit 36h"
   timer beneath the input, pulled from retention_preview(), so the user
   can see at a glance whether this bucket is close to the cutoff. When a
   value is staged, a second line shows "With new setting: would purge N
   rows (was M)" — the dual-preview the user asked for. */

interface PreviewRowLite {
  table_name: string;
  total_rows: number;
  to_purge: number;
  oldest_age_seconds: number | null;
  limit_seconds: number | null;
}

interface StagedRowProps {
  label: string;
  tip?: string;
  value: number;
  staged: number | null;
  setStaged: (v: number | null) => void;
  min: number;
  max: number;
  onConfirm: (v: number) => void;
  previewRows?: PreviewRowLite[] | null;
  previewKeys?: string[];
  now?: number;  // unused directly; bumping it re-renders the relative timer
}

function StagedHoursRow(props: StagedRowProps & { unit: string }) {
  return <StagedNumberRow {...props} unitKind="hours" />;
}
function StagedDaysRow(props: StagedRowProps) {
  return <StagedNumberRow {...props} unit="days" unitKind="days" />;
}

function StagedNumberRow({
  label, tip, value, staged, setStaged, min, max, unit, onConfirm,
  previewRows, previewKeys, unitKind,
}: StagedRowProps & { unit: string; unitKind: 'hours' | 'days' }) {
  const current = staged ?? value;
  const pending = staged !== null && staged !== value;

  // Aggregate the previewed rows that belong to this retention bucket.
  // A bucket can cover multiple tables (e.g. "Hot Data" = execution_attempts
  // + incident_log) — we sum total rows and show the greatest oldest-age.
  const bucketStats = (() => {
    if (!previewRows || !previewKeys || previewKeys.length === 0) return null;
    const rows = previewRows.filter((r) => previewKeys.includes(r.table_name));
    if (rows.length === 0) return null;
    const totalRows = rows.reduce((s, r) => s + Number(r.total_rows || 0), 0);
    const toPurgeNow = rows.reduce((s, r) => s + Number(r.to_purge || 0), 0);
    const oldestSec = rows.reduce<number | null>((max, r) => {
      if (r.oldest_age_seconds == null) return max;
      const v = Number(r.oldest_age_seconds);
      return max == null || v > max ? v : max;
    }, null);
    return { totalRows, toPurgeNow, oldestSec };
  })();

  // "If you saved the staged value, how many more rows would purge?" The
  // preview RPC uses the currently-saved limit, so we extrapolate locally
  // from the oldest-age: anything older than the staged limit purges. This
  // is an approximation (doesn't re-query per-row) but gives a directional
  // signal — the actual purge still runs server-side against saved config.
  const stagedDelta = (() => {
    if (!pending || !bucketStats || staged == null) return null;
    const stagedLimitSec = unitKind === 'hours' ? staged * 3600 : staged * 86400;
    if (bucketStats.oldestSec == null) return { stagedPurge: 0 };
    // If staged limit > oldest age, nothing would purge; if staged limit
    // shrinks below oldest, at least some of the tail purges. We can't
    // count exactly without a second RPC, so we show a qualitative hint.
    if (stagedLimitSec >= bucketStats.oldestSec) return { stagedPurge: 0 };
    const widerByFactor = bucketStats.oldestSec / stagedLimitSec;
    return { stagedPurge: null, widerByFactor };
  })();

  return (
    <div className={`setting-row ${pending ? 'staged' : ''}`}>
      <span className="setting-key">
        {label}
        {tip && <span className="setting-tip" title={tip}>ⓘ</span>}
        {bucketStats && (
          <span className="setting-age-hint">
            {' '}· oldest {formatAgeShort(bucketStats.oldestSec)}
            {' / limit '}{current}{' '}{unit}
          </span>
        )}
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
      {pending && bucketStats && stagedDelta && (
        <div className="setting-staged-preview">
          {stagedDelta.stagedPurge === 0 && (
            <>With new setting: <strong>no extra purge</strong> (oldest row is still within the limit)</>
          )}
          {stagedDelta.stagedPurge === null && stagedDelta.widerByFactor != null && (
            <>With new setting: tail <strong>{stagedDelta.widerByFactor.toFixed(1)}×</strong> beyond the new limit — rows would purge on next cycle</>
          )}
        </div>
      )}
    </div>
  );
}

/* ── DataPipelineBlock ────────────────────────────────────
   Replaces the old "Log Level" user-facing row. Shows whether the bot is
   actually writing to Supabase, which is the real question the user was
   asking. Falls back to a loading state while the first health ping is in
   flight. */
function DataPipelineBlock({
  health, now,
}: { health: {
  last_execution_attempt_at: string | null;
  last_incident_at: string | null;
  last_position_update_at: string | null;
  last_agent_write_at: string | null;
  last_purge_at: string | null;
  open_positions_count: number;
  seconds_since_last_write: number | null;
} | null; now: number }) {
  if (!health) {
    return (
      <div className="pipeline-card pipeline-loading">
        <div className="pipeline-header">
          <span className="pipeline-label">Data Pipeline</span>
          <span className="badge observe">CHECKING…</span>
        </div>
      </div>
    );
  }
  const secs = health.seconds_since_last_write;
  let status: 'ACTIVE' | 'STALE' | 'DEAD' = 'DEAD';
  let cls = 'dead';
  if (secs != null) {
    if (secs < 300) { status = 'ACTIVE'; cls = 'active'; }
    else if (secs < 1800) { status = 'STALE'; cls = 'stale'; }
  }
  const rel = (iso: string | null) => {
    if (!iso) return '—';
    const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
    return `${formatAgeShort(s)} ago`;
  };
  return (
    <div className={`pipeline-card pipeline-${cls}`}>
      <div className="pipeline-header">
        <span className="pipeline-label">
          Data Pipeline
          <Tip text="Is the trading-bot actually writing to Supabase? ACTIVE = a row hit one of the live tables in the last 5 minutes. STALE = 5–30 minutes since the last write (bot may be idle between cycles). DEAD = nothing in 30+ minutes — check the bot service." />
        </span>
        <span className={`badge pipeline-badge-${cls}`}>{status}</span>
      </div>
      {status === 'DEAD' && (
        <div className="pipeline-alert">
          No writes in 30+ minutes. The trading-bot service may be stopped
          or unable to reach Supabase. Check the service logs.
        </div>
      )}
      <div className="pipeline-grid">
        <div><span className="k">Last execution attempt</span><span className="v">{rel(health.last_execution_attempt_at)}</span></div>
        <div><span className="k">Last incident</span><span className="v">{rel(health.last_incident_at)}</span></div>
        <div><span className="k">Last position update</span><span className="v">{rel(health.last_position_update_at)}</span></div>
        <div><span className="k">Last agent write</span><span className="v">{rel(health.last_agent_write_at)}</span></div>
      </div>
    </div>
  );
}

/* ── OpenPositionsRow ─────────────────────────────────────
   Read-only row inside the retention card. Open positions are never purged
   but we show them alongside the others so the user sees what is being
   protected. */
function OpenPositionsRow({
  preview, health, now,
}: {
  preview: PreviewRowLite[] | null;
  health: { open_positions_count: number } | null;
  now: number;
}) {
  void now;  // consumed to re-render alongside the other live timers
  const row = preview?.find((r) => r.table_name === 'positions (open)');
  const count = health?.open_positions_count ?? row?.total_rows ?? 0;
  const oldest = row?.oldest_age_seconds ?? null;
  return (
    <div className="setting-row setting-row-readonly">
      <span className="setting-key">
        Open Positions
        <Tip text="Currently open positions. These are NEVER purged — retention only applies to closed rows. Shown here so the retention card reflects everything the bot is tracking." />
        {oldest != null && (
          <span className="setting-age-hint"> · oldest open {formatAgeShort(oldest)}</span>
        )}
      </span>
      <span className="setting-value">
        <span className="badge observe">{count} open</span>
        <span className="setting-readonly-hint"> never purged</span>
      </span>
    </div>
  );
}

/* ── formatAgeShort ───────────────────────────────────────
   Humanizes a duration in seconds into a compact label like "3s", "14m",
   "2h 10m", "5d 3h". Used by the retention timers and pipeline relative
   times. Returns "—" for null/undefined. */
function formatAgeShort(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(Number(seconds))) return '—';
  const s = Math.max(0, Math.floor(Number(seconds)));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const mr = m % 60;
  if (h < 24) return mr === 0 ? `${h}h` : `${h}h ${mr}m`;
  const d = Math.floor(h / 24);
  const hr = h % 24;
  return hr === 0 ? `${d}d` : `${d}d ${hr}h`;
}
