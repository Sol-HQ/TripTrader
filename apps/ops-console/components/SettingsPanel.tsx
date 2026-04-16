'use client';

import { useState } from 'react';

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
}

interface Props {
  settings: SettingsData;
  onSave: (key: string, value: unknown) => void;
}

export default function SettingsPanel({ settings, onSave }: Props) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const update = (key: keyof SettingsData, value: unknown) => {
    onSave(key, value);
  };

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
        <div className="setting-row">
          <span className="setting-key">Network</span>
          <select
            className="setting-select setting-select-compact"
            title="Solana network — devnet for testing, mainnet for real trades"
            value={settings.network ?? 'mainnet'}
            onChange={(e) => onSave('network', e.target.value)}
          >
            <option value="mainnet">Mainnet-Beta</option>
            <option value="devnet">Devnet (testing)</option>
          </select>
        </div>
        <div className="setting-row">
          <span className="setting-key">Max Trade Size</span>
          <span className="setting-value">{settings.max_trade_size_sol} SOL</span>
        </div>
        <div className="setting-row">
          <span className="setting-key">Slippage</span>
          <span className="setting-value">{(settings.slippage_bps / 100).toFixed(2)}%</span>
        </div>
        <div className="setting-row">
          <span className="setting-key">
            Execution Backend
            <span className="setting-tip" title="Jupiter: managed landing via /execute (recommended). Helius: staked connections for direct send.">ⓘ</span>
          </span>
          <select
            className="setting-select setting-select-compact"
            title="Execution backend — Jupiter managed landing or Helius staked connections"
            value={settings.execution_backend ?? 'jupiter'}
            onChange={(e) => onSave('execution_backend', e.target.value)}
          >
            <option value="jupiter">Jupiter (managed)</option>
            <option value="helius">Helius (staked)</option>
          </select>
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

            <div className="setting-row">
              <span className="setting-key">Retention</span>
              <div className="setting-input-group">
                <input
                  className="setting-input"
                  type="number"
                  title="Data retention in hours"
                  min={1}
                  value={settings.retention_hours}
                  onChange={(e) => update('retention_hours', Number(e.target.value))}
                />
                <span className="setting-unit">hrs</span>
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
