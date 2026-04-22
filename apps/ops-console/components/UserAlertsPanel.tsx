'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { findToken, shortMint } from '@/lib/tokens';
import { useTokenRegistry } from '@/lib/use-token-registry';
import { showToast, requestNotificationPermission } from '@/lib/toast';
import { TRIGGER_OPTIONS, TRIGGER_LABELS, type Rule } from '@/types/trading';
import ClockTimers from '@/components/ClockTimers';
import { useClockTimers } from '@/lib/clock-timers';

/**
 * User Alerts — create, manage, and review personal price alerts.
 * Users create alerts here (quick form), see active/pending alerts with cancel buttons,
 * and review fired alert history. Completely separate from bot/autopilot logs.
 */

export interface UserAlert {
  id: number;
  ts: number;
  ruleId: string;
  tokenMint: string;
  triggerType: string;
  threshold: string;
  price: number;
  message: string;
}

interface Props {
  alerts: UserAlert[];
  rules: Rule[];
  activeMint: string;
  onClear: () => void;
  onCreateRule: (rule: { token_mint: string; trigger_type: string; threshold: string; mode: string; cooldown_ms: number }) => Promise<void>;
  onDeleteRule: (ruleId: string) => Promise<void>;
  onToggleRule: (ruleId: string, enabled: boolean) => Promise<void>;
  addLog: (source: string, msg: string) => void;
}

type SubTab = 'create' | 'active' | 'timers' | 'history' | 'test';

export default function UserAlertsPanel({
  alerts, rules, activeMint, onClear, onCreateRule, onDeleteRule, onToggleRule, addLog,
}: Props) {
  const [subTab, setSubTab] = useState<SubTab>('active');
  const [saving, setSaving] = useState(false);
  const [notifUiTick, setNotifUiTick] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Quick-create form state
  const [formMint, setFormMint] = useState(activeMint);
  const [formTrigger, setFormTrigger] = useState('price_above');
  const [formThreshold, setFormThreshold] = useState('');

  // Keep form mint synced with active token
  useEffect(() => { setFormMint(activeMint); }, [activeMint]);

  useEffect(() => {
    if (subTab === 'history') bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [alerts.length, subTab]);

  // Only alert-mode rules are user alerts
  const alertRules = rules.filter((r) => r.mode === 'alert');
  const activeAlertRules = alertRules.filter((r) => r.enabled);

  // Surface timer count in the sub-tab so the operator can see at a glance
  // whether any clock timers are armed without opening the sub-tab.
  const { timers } = useClockTimers();
  const activeTimerCount = timers.filter((t) => t.enabled).length;

  // Merged seeds + watchlist. Any token the operator adds via the sidebar
  // Quick-Add form appears in the alert-token dropdown immediately.
  const tokens = useTokenRegistry();

  const handleQuickCreate = useCallback(async () => {
    if (!formThreshold || Number(formThreshold) <= 0) return;
    setSaving(true);
    try {
      await onCreateRule({
        token_mint: formMint,
        trigger_type: formTrigger,
        threshold: formThreshold,
        mode: 'alert',
        cooldown_ms: 60000,
      });
      addLog('alert', `Created alert: ${formTrigger} @ ${formThreshold} for ${findToken(formMint)?.symbol ?? shortMint(formMint)}`);
      setFormThreshold('');
      setSubTab('active');
    } catch {
      addLog('error', 'Failed to create alert');
    } finally {
      setSaving(false);
    }
  }, [formMint, formTrigger, formThreshold, onCreateRule, addLog]);

  const triggerInfo = TRIGGER_OPTIONS.find((t) => t.value === formTrigger);

  return (
    <div className="user-alerts-panel">
      {/* ── Independence banner ── */}
      <div className="user-alerts-indep-banner">
        <span className="status-dot blue" />
        <span>
          <strong>User Pilot alerts are independent of Autopilot.</strong> They push toasts when your price thresholds cross — they do <em>not</em> trade, do <em>not</em> arm any bot, and have their own lights in the header (USER cluster).
        </span>
      </div>

      {/* ── Header ── */}
      <div className="user-alerts-header">
        <span className="user-alerts-title">
          My Alerts
          {activeAlertRules.length > 0 && (
            <span className="user-alerts-count">{activeAlertRules.length} active</span>
          )}
        </span>
      </div>

      {/* ── Sub-tabs ── */}
      <div className="autopilot-subtabs">
        <button className={`autopilot-subtab ${subTab === 'create' ? 'active' : ''}`} onClick={() => setSubTab('create')}>
          + New Alert
        </button>
        <button className={`autopilot-subtab ${subTab === 'active' ? 'active' : ''}`} onClick={() => setSubTab('active')}>
          Active ({activeAlertRules.length})
        </button>
        <button className={`autopilot-subtab ${subTab === 'timers' ? 'active' : ''}`} onClick={() => setSubTab('timers')} title="Clock timers & alarms — fire at a specific time or every N seconds">
          ⏰ Timers{activeTimerCount > 0 && <span className="tab-badge">{activeTimerCount}</span>}
        </button>
        <button className={`autopilot-subtab ${subTab === 'history' ? 'active' : ''}`} onClick={() => setSubTab('history')}>
          History {alerts.length > 0 && <span className="tab-badge">{alerts.length}</span>}
        </button>
        <button className={`autopilot-subtab ${subTab === 'test' ? 'active' : ''}`} onClick={() => setSubTab('test')}>
          Test
        </button>
      </div>

      {/* ── Timers Sub-Tab ── */}
      {subTab === 'timers' && (
        <ClockTimers variant="full" addLog={addLog} />
      )}

      {/* ── Create Alert Sub-Tab ── */}
      {subTab === 'create' && (
        <div className="user-alert-create">
          <div className="rule-form">
            <div className="rule-form-row">
              <label className="rule-form-label">Token</label>
              <select className="setting-select" title="Select token" value={formMint} onChange={(e) => setFormMint(e.target.value)}>
                {tokens.map((t) => (
                  <option key={t.mint} value={t.mint}>
                    {t.symbol}{t.custom ? ' •' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="rule-form-row">
              <label className="rule-form-label">When</label>
              <select className="setting-select" title="Alert trigger" value={formTrigger} onChange={(e) => setFormTrigger(e.target.value)}>
                {TRIGGER_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
            <div className="rule-form-row">
              <label className="rule-form-label">Value ({triggerInfo?.unit ?? ''})</label>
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
            <button
              className="order-submit buy"
              disabled={saving || !formThreshold || Number(formThreshold) <= 0}
              onClick={handleQuickCreate}
            >
              {saving ? 'Creating...' : 'Create Alert'}
            </button>
          </div>
          <div className="user-alert-create-hint">
            Alert rules notify you via toast + browser notification when triggered. No trades are executed.
          </div>
        </div>
      )}

      {/* ── Active Alerts Sub-Tab ── */}
      {subTab === 'active' && (
        <div className="user-alert-active">
          {alertRules.length === 0 ? (
            <div className="empty-state">
              <span>No price alerts set</span>
              <span className="rule-hint-text">Use &quot;+ New Alert&quot; to create one — you&apos;ll be notified when the price condition is met</span>
            </div>
          ) : (
            <div className="user-alerts-list">
              {alertRules.map((r) => {
                const symbol = findToken(r.token_mint)?.symbol ?? shortMint(r.token_mint);
                const trigger = TRIGGER_OPTIONS.find((t) => t.value === r.trigger_type);
                return (
                  <div className={`user-alert-item ${r.enabled ? '' : 'disabled'}`} key={r.id}>
                    <div className="user-alert-left">
                      <span className="rule-token-badge">{symbol}</span>
                      <span className="user-alert-trigger">{trigger?.label ?? r.trigger_type}</span>
                      <span className="user-alert-threshold">@ {r.threshold}{trigger?.unit ?? ''}</span>
                    </div>
                    <div className="user-alert-right">
                      <button
                        className={`rule-toggle-btn ${r.enabled ? 'on' : ''}`}
                        onClick={() => onToggleRule(r.id, !r.enabled)}
                        title={r.enabled ? 'Pause alert' : 'Resume alert'}
                      >
                        {r.enabled ? '● ON' : '○ OFF'}
                      </button>
                      <button
                        className="rule-delete-btn"
                        onClick={() => onDeleteRule(r.id)}
                        title="Cancel this alert"
                      >
                        ✕ Cancel
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── History Sub-Tab ── */}
      {subTab === 'history' && (
        <div className="user-alert-history">
          <div className="user-alerts-header user-alerts-header--flush">
            <span className="user-alerts-title user-alerts-title--sm">Fired Alerts</span>
            <div className="user-alerts-actions">
              {alerts.length > 0 && (
                <button className="autopilot-btn" onClick={onClear}>Clear</button>
              )}
            </div>
          </div>
          {alerts.length === 0 ? (
            <div className="empty-state">
              <span>No alerts have fired yet</span>
            </div>
          ) : (
            <div className="user-alerts-list">
              {[...alerts].reverse().map((a) => {
                const symbol = findToken(a.tokenMint)?.symbol ?? shortMint(a.tokenMint);
                const triggerLabel = TRIGGER_LABELS[a.triggerType] ?? a.triggerType;
                const time = new Date(a.ts).toLocaleTimeString('en-US', {
                  hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit',
                });
                return (
                  <div className="user-alert-item" key={a.id}>
                    <div className="user-alert-left">
                      <span className="rule-token-badge">{symbol}</span>
                      <span className="user-alert-trigger">{triggerLabel}</span>
                      <span className="user-alert-threshold">@ {a.threshold}</span>
                    </div>
                    <div className="user-alert-right">
                      <span className="user-alert-price">${a.price.toFixed(4)}</span>
                      <span className="user-alert-time">{time}</span>
                    </div>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>
          )}
        </div>
      )}

      {/* ── Test / Diagnostics Sub-Tab ── */}
      {subTab === 'test' && (
        <div className="user-alert-test">
          <div className="user-alert-test-title">Notification Diagnostics</div>
          <div className="user-alert-test-status" key={notifUiTick}>
            <span className="setting-key">Browser Notifications</span>
            <span className={`badge ${typeof window !== 'undefined' && 'Notification' in window ? (Notification.permission === 'granted' ? 'autopilot' : Notification.permission === 'denied' ? 'observe' : 'alert') : 'observe'}`}>
              {typeof window !== 'undefined' && 'Notification' in window ? Notification.permission.toUpperCase() : 'UNAVAILABLE'}
            </span>
          </div>
          {typeof window !== 'undefined' && 'Notification' in window && Notification.permission !== 'granted' && (
            <button
              className="order-submit buy user-alert-test-perm-btn"
              onClick={async () => {
                addLog('system', 'Requesting notification permission (needs a tap, HTTPS, and a browser that is not in strict private mode)…');
                const p = await requestNotificationPermission();
                addLog('system', `Notification permission result: ${p}`);
                setNotifUiTick((t) => t + 1);
              }}
            >
              {Notification.permission === 'denied' ? 'Open site settings, then reset & reload' : 'Request Permission'}
            </button>
          )}
          <div className="user-alert-test-grid">
            <button
              className="user-alert-test-btn test-info"
              onClick={() => { showToast('info', 'Info Test', 'This is an info toast'); addLog('test', 'Fired info toast'); }}
            >
              Toast: Info
            </button>
            <button
              className="user-alert-test-btn test-success"
              onClick={() => { showToast('success', 'Trade Confirmed', 'Buy 0.5 SOL → BONK executed'); addLog('test', 'Fired success toast'); }}
            >
              Toast: Success
            </button>
            <button
              className="user-alert-test-btn test-warning"
              onClick={() => { showToast('warning', 'Price Alert', 'SOL dropped 5% in 15 min'); addLog('test', 'Fired warning toast + sound'); }}
            >
              Toast: Warning + Sound
            </button>
            <button
              className="user-alert-test-btn test-alert"
              onClick={() => { showToast('alert', 'Stop Loss Hit', 'Sold BONK at $0.00002105 — stop loss triggered'); addLog('test', 'Fired alert toast + sound + browser noti'); }}
            >
              Toast: Alert + Sound + Noti
            </button>
          </div>
          <div className="user-alert-test-hint">
            Warning and Alert levels trigger a sound chime. Alert level also requests a browser OS banner (permission above) and, when configured on the server, forwards the same line to <strong>Telegram</strong> (phone-like push: set <code>TELEGRAM_BOT_TOKEN</code> + <code>TELEGRAM_CHAT_ID</code> in env — see <code>docs/ALERTS-SETUP.md</code>).
            SMS/email would need Twilio / SendGrid and are not wired in this build.
          </div>
        </div>
      )}

    </div>
  );
}
