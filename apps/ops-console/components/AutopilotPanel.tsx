'use client';

interface Rule {
  id: string;
  token_mint: string;
  mode: string;
  trigger_type: string;
  threshold: string;
  cooldown_ms: number;
  enabled: boolean;
}

interface Props {
  executionMode: string;
  dryRun: boolean;
  rules: Rule[];
  onModeChange: (mode: string) => void;
  onDryRunToggle: () => void;
}

export default function AutopilotPanel({ executionMode, dryRun, rules, onModeChange, onDryRunToggle }: Props) {
  const statusLabel =
    executionMode === 'auto' && !dryRun ? 'LIVE' :
    executionMode === 'auto' && dryRun ? 'DRY RUN' :
    executionMode === 'alert' ? 'ALERT ONLY' : 'OBSERVING';

  const statusClass =
    executionMode === 'auto' && !dryRun ? 'active' :
    executionMode === 'alert' ? 'paused' : 'off';

  return (
    <div>
      <div className="autopilot-header">
        <div className="autopilot-status">
          <span>Agent Autopilot</span>
          <span className={`autopilot-badge ${statusClass}`}>
            <span className={`status-dot ${statusClass === 'active' ? 'green' : statusClass === 'paused' ? 'yellow' : 'red'}`} />
            {statusLabel}
          </span>
        </div>
        <div className="autopilot-controls">
          <button
            className={`autopilot-btn ${executionMode === 'observe' ? 'primary' : ''}`}
            onClick={() => onModeChange('observe')}
          >
            Observe
          </button>
          <button
            className={`autopilot-btn ${executionMode === 'alert' ? 'primary' : ''}`}
            onClick={() => onModeChange('alert')}
          >
            Alert
          </button>
          <button
            className={`autopilot-btn ${executionMode === 'auto' ? 'primary' : ''}`}
            onClick={() => onModeChange('auto')}
          >
            Auto
          </button>
          <div style={{ width: 1, background: 'var(--border)', margin: '0 4px' }} />
          <button
            className={`autopilot-btn ${dryRun ? '' : 'danger'}`}
            onClick={onDryRunToggle}
          >
            {dryRun ? '🛡 Dry Run ON' : '⚡ LIVE TRADES'}
          </button>
        </div>
      </div>

      {rules.length > 0 ? (
        <div className="autopilot-rules">
          {rules.map((r) => (
            <div className="autopilot-rule-card" key={r.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="rule-trigger">{r.trigger_type}</span>
                <span className={`badge ${r.mode}`}>{r.mode}</span>
              </div>
              <div className="rule-meta">
                Threshold: {r.threshold} · Cooldown: {(r.cooldown_ms / 1000).toFixed(0)}s
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <span>No active rules</span>
          <span style={{ fontSize: 11 }}>Add rules via Supabase → strategy_rules</span>
        </div>
      )}
    </div>
  );
}
