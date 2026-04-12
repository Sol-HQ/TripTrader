'use client';

import { useState, useCallback } from 'react';
import { KNOWN_TOKENS, findToken, shortMint } from '@/lib/tokens';
import type { StrategySlot, StrategyRule } from '@/components/AutopilotPanel';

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
  rules: Rule[];
  activeMint: string;
  onRulesChange: (rules: Rule[]) => void;
  addLog: (source: string, msg: string) => void;
  armedStrategies?: StrategySlot[];
}

const TRIGGER_OPTIONS = [
  { value: 'price_above', label: 'Price Above', unit: 'USD' },
  { value: 'price_below', label: 'Price Below', unit: 'USD' },
  { value: 'price_drop_pct', label: 'Price Drop %', unit: '%' },
  { value: 'price_rise_pct', label: 'Price Rise %', unit: '%' },
  { value: 'volume_surge', label: 'Volume Surge', unit: 'x' },
];

export default function RuleBuilder({ rules, activeMint, onRulesChange, addLog, armedStrategies = [] }: Props) {
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);

  // Form state
  const [formMint, setFormMint] = useState(activeMint);
  const [formTrigger, setFormTrigger] = useState('price_above');
  const [formThreshold, setFormThreshold] = useState('');
  const [formMode, setFormMode] = useState('alert');
  const [formCooldown, setFormCooldown] = useState('60');

  const resetForm = () => {
    setFormMint(activeMint);
    setFormTrigger('price_above');
    setFormThreshold('');
    setFormMode('alert');
    setFormCooldown('60');
    setShowForm(false);
  };

  const handleCreate = useCallback(async () => {
    if (!formThreshold || Number(formThreshold) <= 0) return;
    setSaving(true);
    try {
      const res = await fetch('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token_mint: formMint,
          trigger_type: formTrigger,
          threshold: formThreshold,
          mode: formMode,
          cooldown_ms: Number(formCooldown) * 1000,
        }),
      });
      if (res.ok) {
        const newRule = await res.json();
        onRulesChange([newRule, ...rules]);
        addLog('rule', `Created rule: ${formTrigger} @ ${formThreshold} for ${findToken(formMint)?.symbol ?? shortMint(formMint)}`);
        resetForm();
      } else {
        const err = await res.json();
        addLog('error', `Failed to create rule: ${err.error}`);
      }
    } catch {
      addLog('error', 'Network error creating rule');
    } finally {
      setSaving(false);
    }
  }, [formMint, formTrigger, formThreshold, formMode, formCooldown, rules, onRulesChange, addLog]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleToggle = useCallback(async (rule: Rule) => {
    const next = !rule.enabled;
    try {
      await fetch('/api/rules', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: rule.id, enabled: next }),
      });
      onRulesChange(rules.map((r) => r.id === rule.id ? { ...r, enabled: next } : r));
      addLog('rule', `${next ? 'Enabled' : 'Disabled'} rule: ${rule.trigger_type}`);
    } catch {
      addLog('error', 'Failed to toggle rule');
    }
  }, [rules, onRulesChange, addLog]);

  const handleDelete = useCallback(async (rule: Rule) => {
    try {
      await fetch(`/api/rules?id=${rule.id}`, { method: 'DELETE' });
      onRulesChange(rules.filter((r) => r.id !== rule.id));
      addLog('rule', `Deleted rule: ${rule.trigger_type}`);
    } catch {
      addLog('error', 'Failed to delete rule');
    }
  }, [rules, onRulesChange, addLog]);

  const triggerInfo = TRIGGER_OPTIONS.find((t) => t.value === formTrigger);

  return (
    <div className="rule-builder">
      {/* Header with Add button */}
      <div className="rule-builder-header">
        <span className="rule-builder-title">Trading Rules</span>
        <button
          className="autopilot-btn primary"
          onClick={() => setShowForm(!showForm)}
        >
          {showForm ? 'Cancel' : '+ Add Rule'}
        </button>
      </div>

      {/* Create form */}
      {showForm && (
        <div className="rule-form">
          <div className="rule-form-row">
            <label className="rule-form-label">Token</label>
            <select className="setting-select" title="Select token" value={formMint} onChange={(e) => setFormMint(e.target.value)}>
              {KNOWN_TOKENS.map((t) => (
                <option key={t.mint} value={t.mint}>{t.symbol}</option>
              ))}
            </select>
          </div>
          <div className="rule-form-row">
            <label className="rule-form-label">Trigger</label>
            <select className="setting-select" title="Select trigger type" value={formTrigger} onChange={(e) => setFormTrigger(e.target.value)}>
              {TRIGGER_OPTIONS.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
          </div>
          <div className="rule-form-row">
            <label className="rule-form-label">Threshold ({triggerInfo?.unit ?? ''})</label>
            <input
              className="setting-input"
              type="number"
              step="any"
              min="0"
              placeholder={triggerInfo?.unit === '%' ? 'e.g. 5' : 'e.g. 150.00'}
              value={formThreshold}
              onChange={(e) => setFormThreshold(e.target.value)}
            />
          </div>
          <div className="rule-form-row">
            <label className="rule-form-label">Action Mode</label>
            <select className="setting-select" title="Select action mode" value={formMode} onChange={(e) => setFormMode(e.target.value)}>
              <option value="observe">Observe (log only)</option>
              <option value="alert">Alert (notify user)</option>
              <option value="autopilot">Autopilot (auto-trade)</option>
            </select>
          </div>
          <div className="rule-form-row">
            <label className="rule-form-label">Cooldown (seconds)</label>
            <input
              className="setting-input"
              type="number"
              min="0"
              title="Cooldown in seconds"
              placeholder="60"
              value={formCooldown}
              onChange={(e) => setFormCooldown(e.target.value)}
            />
          </div>
          <button
            className="order-submit buy"
            disabled={saving || !formThreshold || Number(formThreshold) <= 0}
            onClick={handleCreate}
          >
            {saving ? 'Creating...' : 'Create Rule'}
          </button>
        </div>
      )}

      {/* Armed Strategy Rules (read-only from AI Trading tab) */}
      {armedStrategies.length > 0 && (
        <div className="armed-strategies-section">
          <div className="strategy-section-label">Armed Strategies</div>
          {armedStrategies.map((s) => {
            const symbol = findToken(s.token_mint)?.symbol ?? shortMint(s.token_mint);
            const filledCount = s.rules.filter((r: StrategyRule) => r.status === 'filled').length;
            return (
              <div className="armed-strat-card" key={s.id}>
                <div className="armed-strat-header">
                  <span className="armed-badge-inline">ARMED</span>
                  <span className="armed-strat-name">{s.name}</span>
                  <span className="rule-token-badge">{symbol}</span>
                  <span className="armed-strat-mode">{s.seq_mode === 'sequential' ? '→ SEQ' : '⚡ PAR'}</span>
                  <span className="armed-strat-progress">{filledCount}/{s.rules.length} filled</span>
                </div>
                <div className="armed-strat-rules">
                  {s.rules.filter((r: StrategyRule) => r.enabled).map((r: StrategyRule, idx: number) => (
                    <div className={`armed-rule-line ${r.status}`} key={r.id}>
                      <span className="armed-rule-num">{idx + 1}.</span>
                      <span className={`armed-rule-status ${r.status}`}>
                        {r.status === 'filled' ? '✓' : r.status === 'active' ? '●' : '○'}
                      </span>
                      <span className="armed-rule-trigger">
                        {r.trigger === 'price_above' ? '≥' : r.trigger === 'price_below' ? '≤' : r.trigger === 'pct_change_up' ? '↑' : '↓'}
                        {r.trigger.startsWith('pct') ? `${r.value}%` : `$${r.value}`}
                      </span>
                      <span className="sr-arrow">→</span>
                      <span className={`armed-rule-action ${r.action}`}>{r.action.toUpperCase()}</span>
                      <span className="armed-rule-amount">{r.amount_sol} SOL</span>
                      {r.fired_at && <span className="armed-rule-time">{new Date(r.fired_at).toLocaleTimeString()}</span>}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Rule List */}
      {rules.length > 0 ? (
        <div className="rule-list">
          {rules.map((r) => {
            const tokenSymbol = findToken(r.token_mint)?.symbol ?? shortMint(r.token_mint);
            const trigger = TRIGGER_OPTIONS.find((t) => t.value === r.trigger_type);
            return (
              <div className={`rule-card ${r.enabled ? '' : 'disabled'}`} key={r.id}>
                <div className="rule-card-top">
                  <span className="rule-token-badge">{tokenSymbol}</span>
                  <span className="rule-card-trigger">{trigger?.label ?? r.trigger_type}</span>
                  <span className="rule-card-threshold">
                    {r.threshold}{trigger?.unit ?? ''}
                  </span>
                  <span className={`badge ${r.mode}`}>{r.mode}</span>
                </div>
                <div className="rule-card-bottom">
                  <span className="rule-meta">
                    Cooldown: {(r.cooldown_ms / 1000).toFixed(0)}s
                  </span>
                  <div className="rule-card-actions">
                    <button
                      className={`rule-toggle-btn ${r.enabled ? 'on' : ''}`}
                      onClick={() => handleToggle(r)}
                      title={r.enabled ? 'Disable rule' : 'Enable rule'}
                    >
                      {r.enabled ? '● ON' : '○ OFF'}
                    </button>
                    <button
                      className="rule-delete-btn"
                      onClick={() => handleDelete(r)}
                      title="Delete this rule permanently"
                    >
                      ✕ Delete
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        !showForm && (
          <div className="empty-state">
            <span>No trading rules configured</span>
            <span className="rule-hint-text">Click + Add Rule to set up price alerts and autopilot trades</span>
          </div>
        )
      )}
    </div>
  );
}
