'use client';

import { useState } from 'react';

export interface SettingsData {
  helius_plan: string;
  jupiter_plan: string;
  supabase_plan: string;
  helius_rps_override: number | null;
  jupiter_rps_override: number | null;
  credit_warn_threshold: number;
  credit_stop_threshold: number;
  retention_hours: number;
  candle_flush_interval_ms: number;
  jupiter_price_poll_ms: number;
  helius_health_poll_ms: number;
  execution_mode: string;
  dry_run: boolean;
  max_trade_size_sol: number;
  slippage_bps: number;
  log_level: string;
}

interface Props {
  settings: SettingsData;
  onSave: (key: string, value: unknown) => void;
}

export default function SettingsPanel({ settings, onSave }: Props) {
  const [local, setLocal] = useState<SettingsData>(settings);

  const update = (key: keyof SettingsData, value: unknown) => {
    setLocal((prev) => ({ ...prev, [key]: value }));
    onSave(key, value);
  };

  return (
    <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
      {/* Plan Tiers */}
      <div className="settings-section" style={{ minWidth: 200 }}>
        <div className="settings-section-title">Plan Tiers</div>
        {([
          ['helius_plan', 'Helius', ['free', 'developer', 'business', 'professional']],
          ['jupiter_plan', 'Jupiter', ['basic', 'paid']],
          ['supabase_plan', 'Supabase', ['free', 'pro', 'team', 'enterprise']],
        ] as const).map(([key, label, opts]) => (
          <div className="setting-row" key={key} style={{ marginBottom: 4 }}>
            <span className="setting-key">{label}</span>
            <select
              className="setting-select"
              value={local[key] as string}
              onChange={(e) => update(key, e.target.value)}
            >
              {opts.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
        ))}
      </div>

      {/* Rate Limits */}
      <div className="settings-section" style={{ minWidth: 200 }}>
        <div className="settings-section-title">Rate Limits (RPS Override)</div>
        {([
          ['helius_rps_override', 'Helius'],
          ['jupiter_rps_override', 'Jupiter'],
        ] as const).map(([key, label]) => (
          <div className="setting-row" key={key} style={{ marginBottom: 4 }}>
            <span className="setting-key">{label}</span>
            <input
              className="setting-input"
              type="number"
              min={0}
              placeholder="auto"
              value={local[key] ?? ''}
              onChange={(e) => update(key, e.target.value === '' ? null : Number(e.target.value))}
            />
          </div>
        ))}
      </div>

      {/* Credit Safety */}
      <div className="settings-section" style={{ minWidth: 200 }}>
        <div className="settings-section-title">Credit Safety</div>
        <div className="setting-row" style={{ marginBottom: 4 }}>
          <span className="setting-key">Warn at</span>
          <input
            className="setting-input"
            type="number"
            min={0} max={1} step={0.05}
            value={local.credit_warn_threshold}
            onChange={(e) => update('credit_warn_threshold', Number(e.target.value))}
          />
        </div>
        <div className="setting-row" style={{ marginBottom: 4 }}>
          <span className="setting-key">Hard-stop at</span>
          <input
            className="setting-input"
            type="number"
            min={0} max={1} step={0.05}
            value={local.credit_stop_threshold}
            onChange={(e) => update('credit_stop_threshold', Number(e.target.value))}
          />
        </div>
      </div>

      {/* Polling Intervals */}
      <div className="settings-section" style={{ minWidth: 200 }}>
        <div className="settings-section-title">Polling Intervals</div>
        {([
          ['jupiter_price_poll_ms', 'Jupiter Price', 'ms'],
          ['helius_health_poll_ms', 'Helius Health', 'ms'],
          ['candle_flush_interval_ms', 'Candle Flush', 'ms'],
        ] as const).map(([key, label, unit]) => (
          <div className="setting-row" key={key} style={{ marginBottom: 4 }}>
            <span className="setting-key">{label}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                className="setting-input"
                type="number"
                min={1000}
                value={local[key] as number}
                onChange={(e) => update(key, Number(e.target.value))}
              />
              <span className="setting-key" style={{ fontSize: 10 }}>{unit}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Execution */}
      <div className="settings-section" style={{ minWidth: 200 }}>
        <div className="settings-section-title">Execution</div>
        <div className="setting-row" style={{ marginBottom: 4 }}>
          <span className="setting-key">Mode</span>
          <select
            className="setting-select"
            value={local.execution_mode}
            onChange={(e) => update('execution_mode', e.target.value)}
          >
            <option value="observe">Observe</option>
            <option value="alert">Alert</option>
            <option value="auto">Auto</option>
          </select>
        </div>
        <div className="setting-row" style={{ marginBottom: 4 }}>
          <span className="setting-key">Dry Run</span>
          <div
            className={`setting-toggle ${local.dry_run ? 'on' : ''}`}
            onClick={() => update('dry_run', !local.dry_run)}
          />
        </div>
        <div className="setting-row" style={{ marginBottom: 4 }}>
          <span className="setting-key">Max Trade (SOL)</span>
          <input
            className="setting-input"
            type="number"
            min={0} step={0.01}
            value={local.max_trade_size_sol}
            onChange={(e) => update('max_trade_size_sol', Number(e.target.value))}
          />
        </div>
        <div className="setting-row" style={{ marginBottom: 4 }}>
          <span className="setting-key">Slippage (bps)</span>
          <input
            className="setting-input"
            type="number"
            min={1} max={1000}
            value={local.slippage_bps}
            onChange={(e) => update('slippage_bps', Number(e.target.value))}
          />
        </div>
      </div>

      {/* Data & Logging */}
      <div className="settings-section" style={{ minWidth: 200 }}>
        <div className="settings-section-title">Data & Logging</div>
        <div className="setting-row" style={{ marginBottom: 4 }}>
          <span className="setting-key">Retention</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <input
              className="setting-input"
              type="number"
              min={1}
              value={local.retention_hours}
              onChange={(e) => update('retention_hours', Number(e.target.value))}
            />
            <span className="setting-key" style={{ fontSize: 10 }}>hrs</span>
          </div>
        </div>
        <div className="setting-row" style={{ marginBottom: 4 }}>
          <span className="setting-key">Log Level</span>
          <select
            className="setting-select"
            value={local.log_level}
            onChange={(e) => update('log_level', e.target.value)}
          >
            <option value="debug">Debug</option>
            <option value="info">Info</option>
            <option value="warn">Warn</option>
            <option value="error">Error</option>
          </select>
        </div>
      </div>
    </div>
  );
}
