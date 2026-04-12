'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { findToken, shortMint, KNOWN_TOKENS } from '@/lib/tokens';
import type { SettingsData } from '@/components/SettingsPanel';

/* ─── Inline Tooltip ─────────────────────────────── */
function Tip({ text }: { text: string }) {
  return <span className="setting-tip" title={text}>ⓘ</span>;
}

interface Rule {
  id: string;
  token_mint: string;
  mode: string;
  trigger_type: string;
  threshold: string;
  cooldown_ms: number;
  enabled: boolean;
}

export interface BotLogEntry {
  id: number;
  ts: number;
  level: 'info' | 'warn' | 'error' | 'trade' | 'system';
  source: string;
  message: string;
  strategyId?: number;
}

/* ─── Strategy Slot ──────────────────────────────── */

export interface StrategySlot {
  id: number;
  name: string;
  token_mint: string;
  armed: boolean;
  enabled: boolean;           // master on/off for this strategy slot
  wallet_address: string; // locked wallet (empty = default trading wallet)
  rules: StrategyRule[];
  seq_mode: 'parallel' | 'sequential'; // parallel = all rules fire independently, sequential = top→bottom in order
  ladder: LadderStep[];       // sequential price ladder
  ladder_mode: 'off' | 'once' | 'loop'; // off = use rules, once = run ladder once, loop = repeat
  ladder_active_step: number; // index of current step (0-based, -1 = not started)
  config: StrategyConfig;
}

export interface StrategyRule {
  id: string;
  trigger: 'price_above' | 'price_below' | 'pct_change_up' | 'pct_change_down';
  action: 'buy' | 'sell';
  value: string;
  amount_sol: string;
  enabled: boolean;
  status: 'pending' | 'active' | 'filled'; // for sequential mode
  fired_at?: number;     // timestamp of last fill
}

/** A single step in a price ladder (sequential buy/sell at exact prices) */
export interface LadderStep {
  id: string;
  action: 'buy' | 'sell';
  price: string;       // trigger price in USD
  amount_sol: string;   // how much SOL to trade
  status: 'pending' | 'active' | 'filled' | 'skipped';
}

interface StrategyConfig {
  slippage_bps: number;
  max_trade_sol: number;
  max_positions: number;
  stop_loss_pct: number;
  take_profit_pct: number;
  trailing_stop_pct: number;
  dca_enabled: boolean;
  dca_interval_min: number;
  dca_amount_sol: number;
}

const DEFAULT_CONFIG: StrategyConfig = {
  slippage_bps: 50,
  max_trade_sol: 0.1,
  max_positions: 2,
  stop_loss_pct: 0,
  take_profit_pct: 0,
  trailing_stop_pct: 0,
  dca_enabled: false,
  dca_interval_min: 5,
  dca_amount_sol: 0.01,
};

const EMPTY_STRATEGY = (id: number): StrategySlot => ({
  id,
  name: `Strategy ${id}`,
  token_mint: '',
  armed: false,
  enabled: true,
  wallet_address: '',
  rules: [],
  seq_mode: 'parallel',
  ladder: [],
  ladder_mode: 'off',
  ladder_active_step: -1,
  config: { ...DEFAULT_CONFIG },
});

const MAX_SLOTS = 5;

/* ─── Props ──────────────────────────────────────── */

interface Props {
  executionMode: string;
  dryRun: boolean;
  rules: Rule[];
  botLogs: BotLogEntry[];
  settings: SettingsData;
  prices: Record<string, { price: number; change24h: number }>;
  onModeChange: (mode: string) => void;
  onDryRunToggle: () => void;
  onClearBotLogs: () => void;
  onSettingChange: (key: string, value: unknown) => void;
  onStrategiesChange?: (strategies: StrategySlot[]) => void;
}

type SubView = 'slots' | 'botlog' | 'launchpad';

const LEVEL_LABELS: Record<string, string> = {
  info: 'INFO', warn: 'WARN', error: 'ERR', trade: 'TRADE', system: 'SYS',
};
const LEVEL_CLASSES: Record<string, string> = {
  info: 'log-info', warn: 'log-warn', error: 'log-error', trade: 'log-trade', system: 'log-system',
};

const TRIGGER_LABELS: Record<string, string> = {
  price_above: 'Price Above',
  price_below: 'Price Below',
  pct_change_up: '% Change Up',
  pct_change_down: '% Change Down',
};

/* ─── Component ──────────────────────────────────── */

export default function AutopilotPanel({
  executionMode, dryRun, rules, botLogs, settings, prices,
  onModeChange, onDryRunToggle, onClearBotLogs, onSettingChange, onStrategiesChange,
}: Props) {
  const [subView, setSubView] = useState<SubView>('slots');
  const [logFilter, setLogFilter] = useState<string>('all');
  const bottomRef = useRef<HTMLDivElement>(null);

  // Strategy slots (persisted in localStorage)
  const [strategies, setStrategies] = useState<StrategySlot[]>(() => {
    if (typeof window === 'undefined') return [EMPTY_STRATEGY(1)];
    try {
      const saved = localStorage.getItem('knightrader_strategies');
      if (saved) return JSON.parse(saved);
    } catch { /* ignore */ }
    return [EMPTY_STRATEGY(1)];
  });
  const [activeSlot, setActiveSlot] = useState<number>(1);
  const [slotSubTab, setSlotSubTab] = useState<'rules' | 'ladder' | 'config' | 'log'>('rules');

  // Persist strategies
  useEffect(() => {
    try { localStorage.setItem('knightrader_strategies', JSON.stringify(strategies)); } catch { /* ignore */ }
    onStrategiesChange?.(strategies);
  }, [strategies, onStrategiesChange]);

  useEffect(() => {
    if (subView === 'botlog') bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [botLogs.length, subView]);

  const activeStrategy = strategies.find((s) => s.id === activeSlot) ?? strategies[0];

  const updateStrategy = useCallback((id: number, patch: Partial<StrategySlot>) => {
    setStrategies((prev) => prev.map((s) => s.id === id ? { ...s, ...patch } : s));
  }, []);

  const updateStrategyConfig = useCallback((id: number, key: keyof StrategyConfig, value: number | boolean) => {
    setStrategies((prev) => prev.map((s) => s.id === id ? { ...s, config: { ...s.config, [key]: value } } : s));
  }, []);

  const addSlot = useCallback(() => {
    if (strategies.length >= MAX_SLOTS) return;
    const nextId = Math.max(...strategies.map((s) => s.id)) + 1;
    setStrategies((prev) => [...prev, EMPTY_STRATEGY(nextId)]);
    setActiveSlot(nextId);
  }, [strategies]);

  const removeSlot = useCallback((id: number) => {
    if (strategies.length <= 1) return;
    setStrategies((prev) => prev.filter((s) => s.id !== id));
    if (activeSlot === id) setActiveSlot(strategies[0].id === id ? strategies[1]?.id ?? 1 : strategies[0].id);
  }, [strategies, activeSlot]);

  const addRule = useCallback((stratId: number) => {
    const newRule: StrategyRule = {
      id: `sr-${Date.now()}`,
      trigger: 'price_below',
      action: 'buy',
      value: '',
      amount_sol: '0.05',
      enabled: true,
      status: 'pending',
    };
    setStrategies((prev) => prev.map((s) => s.id === stratId ? { ...s, rules: [...s.rules, newRule] } : s));
  }, []);

  const updateRule = useCallback((stratId: number, ruleId: string, patch: Partial<StrategyRule>) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, rules: s.rules.map((r) => r.id === ruleId ? { ...r, ...patch } : r) }
      : s
    ));
  }, []);

  const deleteRule = useCallback((stratId: number, ruleId: string) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, rules: s.rules.filter((r) => r.id !== ruleId) }
      : s
    ));
  }, []);

  const moveRule = useCallback((stratId: number, ruleId: string, dir: 'up' | 'down') => {
    setStrategies((prev) => prev.map((s) => {
      if (s.id !== stratId) return s;
      const idx = s.rules.findIndex((r) => r.id === ruleId);
      if (idx < 0) return s;
      const target = dir === 'up' ? idx - 1 : idx + 1;
      if (target < 0 || target >= s.rules.length) return s;
      const next = [...s.rules];
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...s, rules: next };
    }));
  }, []);

  const resetRules = useCallback((stratId: number) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, rules: s.rules.map((r) => ({ ...r, status: 'pending' as const, fired_at: undefined })) }
      : s
    ));
  }, []);

  /* ─── Ladder CRUD ──────────────────────────── */
  const addLadderStep = useCallback((stratId: number) => {
    const step: LadderStep = {
      id: `ls-${Date.now()}`,
      action: 'buy',
      price: '',
      amount_sol: '0.05',
      status: 'pending',
    };
    setStrategies((prev) => prev.map((s) => s.id === stratId ? { ...s, ladder: [...s.ladder, step] } : s));
  }, []);

  const updateLadderStep = useCallback((stratId: number, stepId: string, patch: Partial<LadderStep>) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, ladder: s.ladder.map((st) => st.id === stepId ? { ...st, ...patch } : st) }
      : s
    ));
  }, []);

  const deleteLadderStep = useCallback((stratId: number, stepId: string) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, ladder: s.ladder.filter((st) => st.id !== stepId) }
      : s
    ));
  }, []);

  const moveLadderStep = useCallback((stratId: number, stepId: string, dir: 'up' | 'down') => {
    setStrategies((prev) => prev.map((s) => {
      if (s.id !== stratId) return s;
      const idx = s.ladder.findIndex((st) => st.id === stepId);
      if (idx < 0) return s;
      const target = dir === 'up' ? idx - 1 : idx + 1;
      if (target < 0 || target >= s.ladder.length) return s;
      const next = [...s.ladder];
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...s, ladder: next };
    }));
  }, []);

  const setLadderMode = useCallback((stratId: number, mode: StrategySlot['ladder_mode']) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId ? { ...s, ladder_mode: mode } : s));
  }, []);

  const resetLadder = useCallback((stratId: number) => {
    setStrategies((prev) => prev.map((s) => s.id === stratId
      ? { ...s, ladder_active_step: -1, ladder: s.ladder.map((st) => ({ ...st, status: 'pending' as const })) }
      : s
    ));
  }, []);

  // Status
  const statusLabel =
    executionMode === 'autopilot' && !dryRun ? 'AUTOPILOT LIVE' :
    executionMode === 'autopilot' && dryRun ? 'AUTOPILOT · DRY RUN' :
    executionMode === 'alert' ? 'ALERTING' : 'OBSERVING';
  const statusClass =
    executionMode === 'autopilot' && !dryRun ? 'active' :
    executionMode === 'autopilot' && dryRun ? 'paused' :
    executionMode === 'alert' ? 'paused' : 'off';

  const errorCount = botLogs.filter((e) => e.level === 'error').length;
  const tradeCount = botLogs.filter((e) => e.level === 'trade').length;
  const armedCount = strategies.filter((s) => s.armed && s.enabled && s.token_mint && s.rules.length > 0).length;
  const filteredLogs = logFilter === 'all' ? botLogs : botLogs.filter((e) => e.level === logFilter);

  const activeTokenInfo = activeStrategy.token_mint ? findToken(activeStrategy.token_mint) : null;
  const activeTokenPrice = activeStrategy.token_mint ? prices[activeStrategy.token_mint]?.price ?? 0 : 0;

  return (
    <div className="autopilot-panel">
      {/* ── Header: Status + Mode Controls ── */}
      <div className="autopilot-header">
        <div className="autopilot-status">
          <span className="autopilot-title">AI Trading</span>
          <span className={`autopilot-badge ${statusClass}`}>
            <span className={`status-dot ${statusClass === 'active' ? 'green' : statusClass === 'paused' ? 'yellow' : 'red'}`} />
            {statusLabel}
          </span>
          {armedCount > 0 && (
            <span className="autopilot-badge armed">{armedCount} armed</span>
          )}
        </div>
        <div className="autopilot-controls">
          <button className={`autopilot-mode-btn ${executionMode === 'observe' ? 'active observe' : ''}`} onClick={() => onModeChange('observe')} title="Track prices silently">Observe</button>
          <button className={`autopilot-mode-btn ${executionMode === 'alert' ? 'active alert' : ''}`} onClick={() => onModeChange('alert')} title="Track + alert on rule triggers">Alert</button>
          <button className={`autopilot-mode-btn ${executionMode === 'autopilot' ? 'active autopilot' : ''}`} onClick={() => onModeChange('autopilot')} title="Full auto-trade">Autopilot</button>
          <div className="autopilot-divider" />
          <button className={`autopilot-btn ${dryRun ? '' : 'danger'}`} onClick={onDryRunToggle} title={dryRun ? 'Dry Run ON' : 'LIVE TRADES'}>
            {dryRun ? 'Dry Run' : 'LIVE'}
          </button>
        </div>
      </div>

      {/* ── Sub-views: Strategies | Bot Log | Launchpad ── */}
      <div className="autopilot-subtabs">
        <button className={`autopilot-subtab ${subView === 'slots' ? 'active' : ''}`} onClick={() => setSubView('slots')}>
          Strategies ({strategies.length})
        </button>
        <button className={`autopilot-subtab ${subView === 'botlog' ? 'active' : ''}`} onClick={() => setSubView('botlog')}>
          Bot Log
          {errorCount > 0 && <span className="tab-badge tab-badge-error">{errorCount}</span>}
          {tradeCount > 0 && <span className="tab-badge tab-badge-trade">{tradeCount}</span>}
        </button>
        <button className={`autopilot-subtab ${subView === 'launchpad' ? 'active' : ''}`} onClick={() => setSubView('launchpad')}>
          Launchpad
        </button>
      </div>

      {/* ════════════════════════════════════════ */}
      {/* ── STRATEGIES VIEW ──────────────────── */}
      {/* ════════════════════════════════════════ */}
      {subView === 'slots' && (
        <div className="strategy-slots-view">
          {/* ── Slot selector bar ── */}
          <div className="strategy-slot-bar">
            {strategies.map((s) => {
              const tok = s.token_mint ? findToken(s.token_mint) : null;
              return (
                <button
                  key={s.id}
                  className={`strategy-slot-btn ${activeSlot === s.id ? 'active' : ''} ${s.armed ? 'armed' : ''}`}
                  onClick={() => setActiveSlot(s.id)}
                  title={`${s.name}${tok ? ` — ${tok.symbol}` : ''}`}
                >
                  <span className="slot-number">{s.id}</span>
                  {tok && <span className="slot-token">{tok.symbol}</span>}
                  {s.armed && <span className="slot-armed-dot" />}
                </button>
              );
            })}
            {strategies.length < MAX_SLOTS && (
              <button className="strategy-slot-btn add-slot" onClick={addSlot} title="Add strategy slot">+</button>
            )}
          </div>

          {/* ── Active slot detail ── */}
          {activeStrategy && (
            <div className="strategy-detail">
              {/* Strategy identity bar */}
              <div className="strategy-identity">
                <input
                  className="strategy-name-input"
                  value={activeStrategy.name}
                  onChange={(e) => updateStrategy(activeStrategy.id, { name: e.target.value })}
                  title="Strategy name"
                  maxLength={30}
                />
                <select
                  className="strategy-token-select"
                  value={activeStrategy.token_mint}
                  onChange={(e) => updateStrategy(activeStrategy.id, { token_mint: e.target.value })}
                  title="Target token"
                >
                  <option value="">Select token...</option>
                  {KNOWN_TOKENS.map((t) => (
                    <option key={t.mint} value={t.mint}>{t.symbol} — {t.name}</option>
                  ))}
                </select>
                {activeTokenInfo && activeTokenPrice > 0 && (
                  <span className="strategy-live-price">${activeTokenPrice < 0.01 ? activeTokenPrice.toFixed(6) : activeTokenPrice.toFixed(2)}</span>
                )}
                <div className="strategy-identity-actions">
                  <button
                    className={`strategy-arm-btn ${activeStrategy.armed ? 'armed' : ''}`}
                    onClick={() => updateStrategy(activeStrategy.id, { armed: !activeStrategy.armed })}
                    title={activeStrategy.armed ? 'Disarm strategy' : 'Arm strategy for bot'}
                    disabled={!activeStrategy.token_mint || activeStrategy.rules.length === 0}
                  >
                    {activeStrategy.armed ? 'ARMED' : 'ARM'}
                  </button>
                  <span className="strategy-wallet-indicator" title={activeStrategy.wallet_address || 'Default trading wallet'}>
                    🔒 {activeStrategy.wallet_address ? `${activeStrategy.wallet_address.slice(0, 4)}..${activeStrategy.wallet_address.slice(-4)}` : 'Trading Wallet'}
                  </span>
                  {strategies.length > 1 && (
                    <button className="strategy-delete-btn" onClick={() => removeSlot(activeStrategy.id)} title="Delete strategy">×</button>
                  )}
                </div>
              </div>

              {/* Sub-tabs within strategy */}
              <div className="strategy-subtabs">
                <button className={`strategy-subtab ${slotSubTab === 'rules' ? 'active' : ''}`} onClick={() => setSlotSubTab('rules')}>
                  Rules ({activeStrategy.rules.length})
                </button>
                <button className={`strategy-subtab ${slotSubTab === 'ladder' ? 'active' : ''}`} onClick={() => setSlotSubTab('ladder')}>
                  Ladder ({activeStrategy.ladder.length})
                  {activeStrategy.ladder_mode !== 'off' && <span className="strategy-subtab-badge">{activeStrategy.ladder_mode === 'loop' ? '⟳' : '→'}</span>}
                </button>
                <button className={`strategy-subtab ${slotSubTab === 'config' ? 'active' : ''}`} onClick={() => setSlotSubTab('config')}>
                  Config
                </button>
                <button className={`strategy-subtab ${slotSubTab === 'log' ? 'active' : ''}`} onClick={() => setSlotSubTab('log')}>
                  Log
                </button>
              </div>

              {/* ── Strategy Rules ── */}
              {slotSubTab === 'rules' && (
                <div className="strategy-rules-content">
                  {!activeStrategy.token_mint && (
                    <div className="empty-state">
                      <span>Select a token above to start building rules</span>
                    </div>
                  )}

                  {activeStrategy.token_mint && (
                    <>
                      {/* Firing mode toggle */}
                      <div className="rule-firing-bar">
                        <span className="ladder-mode-label">Firing Order</span>
                        <div className="ladder-mode-btns">
                          <button className={`ladder-mode-btn ${activeStrategy.seq_mode === 'parallel' ? 'active' : ''}`}
                            onClick={() => updateStrategy(activeStrategy.id, { seq_mode: 'parallel' })}
                            title="All rules fire independently whenever triggered">
                            Parallel ⚡
                          </button>
                          <button className={`ladder-mode-btn ${activeStrategy.seq_mode === 'sequential' ? 'active' : ''}`}
                            onClick={() => updateStrategy(activeStrategy.id, { seq_mode: 'sequential' })}
                            title="Rules fire in order — each waits for the one above to fill first">
                            Sequential →
                          </button>
                        </div>
                        {activeStrategy.seq_mode === 'sequential' && activeStrategy.rules.some((r) => r.status === 'filled') && (
                          <button className="ladder-reset-btn" onClick={() => resetRules(activeStrategy.id)} title="Reset all rules to pending">
                            Reset
                          </button>
                        )}
                      </div>

                      {/* Rules list */}
                      <div className="strategy-rule-list">
                        {activeStrategy.rules.map((r, idx) => {
                          const isSeq = activeStrategy.seq_mode === 'sequential';
                          const seqActive = isSeq && (idx === 0 || activeStrategy.rules[idx - 1]?.status === 'filled');
                          return (
                            <div className={`strategy-rule-row ${r.enabled ? '' : 'disabled'} ${isSeq ? `seq-${r.status}` : ''} ${isSeq && seqActive && r.status === 'pending' ? 'seq-next' : ''}`} key={r.id}>
                              {/* Reorder + sequence # */}
                              <div className="sr-order-col">
                                <button className="ladder-move-btn" onClick={() => moveRule(activeStrategy.id, r.id, 'up')}
                                  disabled={idx === 0} title="Move up">▲</button>
                                <span className="sr-order-num">{idx + 1}</span>
                                <button className="ladder-move-btn" onClick={() => moveRule(activeStrategy.id, r.id, 'down')}
                                  disabled={idx === activeStrategy.rules.length - 1} title="Move down">▼</button>
                              </div>

                              {/* Status indicator (sequential mode) */}
                              {isSeq && (
                                <span className={`sr-seq-status ${r.status}`} title={r.status === 'filled' ? `Filled ${r.fired_at ? new Date(r.fired_at).toLocaleTimeString() : ''}` : r.status}>
                                  {r.status === 'filled' ? '✓' : seqActive && r.status === 'pending' ? '●' : '○'}
                                </span>
                              )}

                              <select
                                className="sr-select"
                                value={r.trigger}
                                title="Trigger condition"
                                onChange={(e) => updateRule(activeStrategy.id, r.id, { trigger: e.target.value as StrategyRule['trigger'] })}
                              >
                                {Object.entries(TRIGGER_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                              </select>
                              <input
                                className="sr-value"
                                type="number"
                                placeholder={r.trigger.startsWith('pct') ? '%' : '$'}
                                value={r.value}
                                title="Trigger value"
                                onChange={(e) => updateRule(activeStrategy.id, r.id, { value: e.target.value })}
                              />
                              <span className="sr-arrow">→</span>
                              <select
                                className="sr-action"
                                value={r.action}
                                title="Trade action"
                                onChange={(e) => updateRule(activeStrategy.id, r.id, { action: e.target.value as 'buy' | 'sell' })}
                              >
                                <option value="buy">BUY</option>
                                <option value="sell">SELL</option>
                              </select>
                              <input
                                className="sr-amount"
                                type="number"
                                step="0.01"
                                placeholder="SOL"
                                value={r.amount_sol}
                                title="Trade amount in SOL"
                                onChange={(e) => updateRule(activeStrategy.id, r.id, { amount_sol: e.target.value })}
                              />
                              <span className="sr-unit">SOL</span>
                              <button
                                className={`sr-toggle ${r.enabled ? 'on' : ''}`}
                                onClick={() => updateRule(activeStrategy.id, r.id, { enabled: !r.enabled })}
                                title={r.enabled ? 'Disable' : 'Enable'}
                              >{r.enabled ? 'ON' : 'OFF'}</button>
                              <button className="sr-delete" onClick={() => deleteRule(activeStrategy.id, r.id)} title="Delete rule">×</button>
                            </div>
                          );
                        })}
                      </div>
                      <button className="strategy-add-rule-btn" onClick={() => addRule(activeStrategy.id)}>
                        + Add Rule
                      </button>

                      {/* Rule firing order preview */}
                      {activeStrategy.rules.length > 0 && (
                        <div className="strategy-rule-summary">
                          <div className="strategy-section-label">
                            {activeStrategy.seq_mode === 'sequential' ? 'Firing Order (Sequential)' : 'Rule Script Preview'}
                            {activeStrategy.armed && <span className="armed-badge-inline">ARMED</span>}
                          </div>
                          {activeStrategy.rules.filter((r) => r.enabled && r.value).map((r, idx) => {
                            const symbol = activeTokenInfo?.symbol ?? shortMint(activeStrategy.token_mint);
                            const triggerText = r.trigger === 'price_above' ? `${symbol} ≥ $${r.value}`
                              : r.trigger === 'price_below' ? `${symbol} ≤ $${r.value}`
                              : r.trigger === 'pct_change_up' ? `${symbol} ↑${r.value}%`
                              : `${symbol} ↓${r.value}%`;
                            const isSeq = activeStrategy.seq_mode === 'sequential';
                            return (
                              <div className={`rule-script-line ${r.status === 'filled' ? 'filled' : ''}`} key={r.id}>
                                <span className="script-step-num">{idx + 1}.</span>
                                {isSeq && idx > 0 && <span className="script-wait">WAIT #{idx}</span>}
                                <span className="script-if">IF</span> {triggerText} <span className="script-then">→ {r.action.toUpperCase()}</span> {r.amount_sol} SOL
                                {r.status === 'filled' && <span className="script-filled"> ✓</span>}
                              </div>
                            );
                          })}
                          {activeStrategy.seq_mode === 'sequential' && (
                            <div className="rule-script-line seq-note">
                              <span className="script-loop">Each rule waits for the one above to fill before activating</span>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* ── Price Ladder (Sequential Buy/Sell) ── */}
              {slotSubTab === 'ladder' && (
                <div className="strategy-ladder-content">
                  {!activeStrategy.token_mint && (
                    <div className="empty-state"><span>Select a token above to build a price ladder</span></div>
                  )}

                  {activeStrategy.token_mint && (
                    <>
                      {/* Ladder mode selector */}
                      <div className="ladder-mode-bar">
                        <span className="ladder-mode-label">Execution Mode</span>
                        <div className="ladder-mode-btns">
                          <button className={`ladder-mode-btn ${activeStrategy.ladder_mode === 'off' ? 'active' : ''}`}
                            onClick={() => setLadderMode(activeStrategy.id, 'off')} title="Ladder disabled — use individual rules instead">
                            Off
                          </button>
                          <button className={`ladder-mode-btn ${activeStrategy.ladder_mode === 'once' ? 'active' : ''}`}
                            onClick={() => setLadderMode(activeStrategy.id, 'once')} title="Run ladder once — stop after last step fills">
                            Once →
                          </button>
                          <button className={`ladder-mode-btn ${activeStrategy.ladder_mode === 'loop' ? 'active' : ''}`}
                            onClick={() => setLadderMode(activeStrategy.id, 'loop')} title="Loop mode — restart ladder after last step fills">
                            Loop ⟳
                          </button>
                        </div>
                        {activeStrategy.ladder.length > 0 && (
                          <button className="ladder-reset-btn" onClick={() => resetLadder(activeStrategy.id)} title="Reset all steps to pending">
                            Reset
                          </button>
                        )}
                      </div>

                      {activeStrategy.ladder_mode === 'off' && activeStrategy.ladder.length === 0 && (
                        <div className="ladder-info-box">
                          <strong>Price Ladder</strong> — set exact buy/sell prices in sequence.
                          Each step waits for the previous one to fill before activating.
                          <br />Example: Buy at $0.04 → Sell at $0.038 → Buy at $0.035 → Sell at $0.042
                          <br />Enable &quot;Once&quot; to run through once, or &quot;Loop&quot; to repeat endlessly.
                        </div>
                      )}

                      {/* Ladder steps */}
                      <div className="ladder-steps">
                        {activeStrategy.ladder.map((step, idx) => {
                          const isActive = idx === activeStrategy.ladder_active_step;
                          return (
                            <div className={`ladder-step ${step.status} ${isActive ? 'current' : ''}`} key={step.id}>
                              <div className="ladder-step-num">
                                <span className="ladder-step-idx">{idx + 1}</span>
                                {idx > 0 && <span className="ladder-step-chain">↓</span>}
                              </div>
                              <select className="ladder-step-action" value={step.action} title="Action"
                                onChange={(e) => updateLadderStep(activeStrategy.id, step.id, { action: e.target.value as 'buy' | 'sell' })}>
                                <option value="buy">BUY</option>
                                <option value="sell">SELL</option>
                              </select>
                              <span className="ladder-step-at">@</span>
                              <span className="ladder-step-dollar">$</span>
                              <input className="ladder-step-price" type="number" step="any" placeholder="price"
                                value={step.price} title="Trigger price (USD)"
                                onChange={(e) => updateLadderStep(activeStrategy.id, step.id, { price: e.target.value })} />
                              <input className="ladder-step-amount" type="number" step="0.01" placeholder="SOL"
                                value={step.amount_sol} title="Amount in SOL"
                                onChange={(e) => updateLadderStep(activeStrategy.id, step.id, { amount_sol: e.target.value })} />
                              <span className="ladder-step-unit">SOL</span>
                              <span className={`ladder-step-status ${step.status}`}>
                                {step.status === 'filled' ? '✓' : step.status === 'active' ? '●' : step.status === 'skipped' ? '—' : '○'}
                              </span>
                              <div className="ladder-step-controls">
                                <button className="ladder-move-btn" onClick={() => moveLadderStep(activeStrategy.id, step.id, 'up')}
                                  disabled={idx === 0} title="Move up">▲</button>
                                <button className="ladder-move-btn" onClick={() => moveLadderStep(activeStrategy.id, step.id, 'down')}
                                  disabled={idx === activeStrategy.ladder.length - 1} title="Move down">▼</button>
                                <button className="ladder-delete-btn" onClick={() => deleteLadderStep(activeStrategy.id, step.id)} title="Remove step">×</button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <button className="strategy-add-rule-btn" onClick={() => addLadderStep(activeStrategy.id)}>
                        + Add Step
                      </button>

                      {/* Ladder preview */}
                      {activeStrategy.ladder.length > 0 && (
                        <div className="strategy-rule-summary">
                          <div className="strategy-section-label">Ladder Preview</div>
                          {activeStrategy.ladder.map((step, idx) => {
                            const symbol = activeTokenInfo?.symbol ?? shortMint(activeStrategy.token_mint);
                            return (
                              <div className={`rule-script-line ${step.status === 'filled' ? 'filled' : ''}`} key={step.id}>
                                <span className="script-step-num">{idx + 1}.</span>
                                {idx > 0 && <span className="script-wait">WAIT FOR #{idx}</span>}
                                <span className="script-then">{step.action.toUpperCase()}</span> {step.amount_sol} SOL of {symbol}
                                <span className="script-if"> @ ${step.price || '???'}</span>
                                {step.status === 'filled' && <span className="script-filled"> ✓ FILLED</span>}
                              </div>
                            );
                          })}
                          {activeStrategy.ladder_mode === 'loop' && (
                            <div className="rule-script-line loop-indicator">
                              <span className="script-loop">⟳ LOOP — restart from step 1 after last step fills</span>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* ── Strategy Config ── */}
              {slotSubTab === 'config' && (
                <div className="strategy-config-content">
                  {/* ── Wallet Lock ── */}
                  <div className="strategy-section-label">
                    Wallet Connection
                    <Tip text="Which wallet this strategy trades from. Currently all strategies use the main trading wallet." />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Wallet</span>
                    <span className="strategy-wallet-lock">
                      <span className="strategy-wallet-lock-icon">🔒</span>
                      <span className="strategy-wallet-lock-label">Trading Wallet</span>
                    </span>
                  </div>

                  <div className="strategy-section-label">
                    Trade Limits
                    <Tip text="Controls how much SOL this strategy can deploy per trade and how many open positions it can hold at once." />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Max Trade (SOL) <Tip text="Maximum SOL the bot will spend per single trade in this strategy." /></span>
                    <input className="setting-input" type="number" min={0} step={0.01} title="Max trade size per single order"
                      value={activeStrategy.config.max_trade_sol}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'max_trade_sol', Number(e.target.value))} />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Max Positions <Tip text="Max open positions FOR THIS STRATEGY. Prevents repeated firing on the same token. Spread: 2nd attempt retries the same tx, doesn't open new." /></span>
                    <input className="setting-input" type="number" min={1} max={10} step={1} title="Max open positions for this strategy"
                      value={activeStrategy.config.max_positions}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'max_positions', Number(e.target.value))} />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Slippage (bps) <Tip text="Slippage tolerance in basis points (50 = 0.5%). Higher = more likely to land but worse price." /></span>
                    <input className="setting-input" type="number" min={1} max={1000} title="Slippage tolerance in basis points"
                      value={activeStrategy.config.slippage_bps}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'slippage_bps', Number(e.target.value))} />
                  </div>

                  <div className="strategy-section-label">
                    Risk
                    <Tip text="Automatic risk controls. Stop loss sells if price drops X%. Take profit sells if price rises X%. Trailing stop follows the price up." />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Stop Loss % <Tip text="Auto-sell if position drops this % from entry. 0 = disabled." /></span>
                    <input className="setting-input" type="number" min={0} max={100} step={0.5} title="Stop loss percentage from entry"
                      value={activeStrategy.config.stop_loss_pct}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'stop_loss_pct', Number(e.target.value))} />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Take Profit % <Tip text="Auto-sell if position gains this %. 0 = disabled." /></span>
                    <input className="setting-input" type="number" min={0} max={1000} step={0.5} title="Take profit percentage from entry"
                      value={activeStrategy.config.take_profit_pct}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'take_profit_pct', Number(e.target.value))} />
                  </div>
                  <div className="setting-row">
                    <span className="setting-key">Trailing Stop % <Tip text="Moves stop-loss up as price rises. Locks in gains. 0 = disabled." /></span>
                    <input className="setting-input" type="number" min={0} max={50} step={0.1} title="Trailing stop percentage"
                      value={activeStrategy.config.trailing_stop_pct}
                      onChange={(e) => updateStrategyConfig(activeStrategy.id, 'trailing_stop_pct', Number(e.target.value))} />
                  </div>

                  <div className="strategy-section-label">DCA</div>
                  <div className="setting-row">
                    <span className="setting-key">DCA</span>
                    <div className={`setting-toggle ${activeStrategy.config.dca_enabled ? 'on' : ''}`}
                      role="switch" aria-checked={activeStrategy.config.dca_enabled} aria-label="DCA toggle" tabIndex={0}
                      onClick={() => updateStrategyConfig(activeStrategy.id, 'dca_enabled', !activeStrategy.config.dca_enabled)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') updateStrategyConfig(activeStrategy.id, 'dca_enabled', !activeStrategy.config.dca_enabled); }} />
                  </div>
                  {activeStrategy.config.dca_enabled && (
                    <>
                      <div className="setting-row">
                        <span className="setting-key">Interval</span>
                        <div className="setting-input-group">
                          <input className="setting-input" type="number" min={1} step={1} title="DCA interval minutes"
                            value={activeStrategy.config.dca_interval_min}
                            onChange={(e) => updateStrategyConfig(activeStrategy.id, 'dca_interval_min', Number(e.target.value))} />
                          <span className="setting-unit">min</span>
                        </div>
                      </div>
                      <div className="setting-row">
                        <span className="setting-key">Amount</span>
                        <div className="setting-input-group">
                          <input className="setting-input" type="number" min={0} step={0.01} title="DCA amount SOL"
                            value={activeStrategy.config.dca_amount_sol}
                            onChange={(e) => updateStrategyConfig(activeStrategy.id, 'dca_amount_sol', Number(e.target.value))} />
                          <span className="setting-unit">SOL</span>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* ── Strategy Log (filtered to this strategy) ── */}
              {slotSubTab === 'log' && (
                <div className="autopilot-botlog">
                  {botLogs.filter((e) => e.strategyId === activeStrategy.id).length === 0 ? (
                    <div className="empty-state"><span>No activity for this strategy yet</span></div>
                  ) : (
                    <div className="bot-alerts-list">
                      {botLogs.filter((e) => e.strategyId === activeStrategy.id).map((e) => {
                        const time = new Date(e.ts).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
                        return (
                          <div className={`bot-log-entry ${LEVEL_CLASSES[e.level] ?? ''}`} key={e.id}>
                            <span className="bot-log-time">{time}</span>
                            <span className={`bot-log-level ${LEVEL_CLASSES[e.level] ?? ''}`}>{LEVEL_LABELS[e.level] ?? e.level}</span>
                            <span className="bot-log-msg">{e.message}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════ */}
      {/* ── BOT LOG VIEW (all strategies) ────── */}
      {/* ════════════════════════════════════════ */}
      {subView === 'botlog' && (
        <div className="autopilot-botlog">
          <div className="bot-alerts-filters">
            {(['all', 'trade', 'error', 'warn', 'info', 'system'] as const).map((f) => (
              <button key={f} className={`bot-filter-btn ${logFilter === f ? 'active' : ''}`} onClick={() => setLogFilter(f)}>
                {f === 'all' ? 'All' : f.toUpperCase()}
              </button>
            ))}
            {botLogs.length > 0 && <button className="autopilot-btn" onClick={onClearBotLogs}>Clear</button>}
          </div>
          {filteredLogs.length === 0 ? (
            <div className="empty-state">
              <span>{logFilter === 'all' ? 'No bot activity yet' : `No ${logFilter} entries`}</span>
            </div>
          ) : (
            <div className="bot-alerts-list">
              {filteredLogs.map((e) => {
                const time = new Date(e.ts).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
                return (
                  <div className={`bot-log-entry ${LEVEL_CLASSES[e.level] ?? ''}`} key={e.id}>
                    <span className="bot-log-time">{time}</span>
                    <span className={`bot-log-level ${LEVEL_CLASSES[e.level] ?? ''}`}>{LEVEL_LABELS[e.level] ?? e.level}</span>
                    <span className="bot-log-source">{e.source}</span>
                    <span className="bot-log-msg">{e.message}</span>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════ */}
      {/* ── LAUNCHPAD VIEW ───────────────────── */}
      {/* ════════════════════════════════════════ */}
      {subView === 'launchpad' && (
        <div className="strategy-launchpad">
          <div className="launchpad-header">
            <span className="launchpad-title">Bot Launchpad</span>
            <span className="launchpad-desc">Review all strategies before firing. Each armed strategy runs independently.</span>
          </div>

          <div className="launchpad-grid">
            {strategies.map((s) => {
              const tok = s.token_mint ? findToken(s.token_mint) : null;
              const tokPrice = s.token_mint ? prices[s.token_mint]?.price ?? 0 : 0;
              const enabledRules = s.rules.filter((r) => r.enabled && r.value);
              const ready = s.armed && !!s.token_mint && enabledRules.length > 0;
              return (
                <div className={`launchpad-card ${ready ? 'ready' : ''} ${s.armed ? 'armed' : ''}`} key={s.id}>
                  <div className="launchpad-card-header">
                    <span className="launchpad-slot-num">{s.id}</span>
                    <span className="launchpad-card-name">{s.name}</span>
                    {s.armed && <span className="launchpad-armed-badge">ARMED</span>}
                  </div>
                  <div className="launchpad-card-body">
                    <div className="launchpad-row">
                      <span className="launchpad-label">Token</span>
                      <span className="launchpad-value">{tok ? `${tok.symbol} ($${tokPrice < 0.01 ? tokPrice.toFixed(6) : tokPrice.toFixed(2)})` : '—'}</span>
                    </div>
                    <div className="launchpad-row">
                      <span className="launchpad-label">Rules</span>
                      <span className="launchpad-value">{enabledRules.length} active</span>
                    </div>
                    <div className="launchpad-row">
                      <span className="launchpad-label">Max Trade</span>
                      <span className="launchpad-value">{s.config.max_trade_sol} SOL</span>
                    </div>
                    <div className="launchpad-row">
                      <span className="launchpad-label">Slippage</span>
                      <span className="launchpad-value">{s.config.slippage_bps} bps</span>
                    </div>
                    {s.config.stop_loss_pct > 0 && (
                      <div className="launchpad-row">
                        <span className="launchpad-label">Stop Loss</span>
                        <span className="launchpad-value">{s.config.stop_loss_pct}%</span>
                      </div>
                    )}
                    {s.config.take_profit_pct > 0 && (
                      <div className="launchpad-row">
                        <span className="launchpad-label">Take Profit</span>
                        <span className="launchpad-value">{s.config.take_profit_pct}%</span>
                      </div>
                    )}
                  </div>
                  <div className="launchpad-card-footer">
                    {!ready && <span className="launchpad-status not-ready">Not Ready</span>}
                    {ready && (
                      <span className="launchpad-status ready">
                        <span className="status-dot green" /> Ready to Fire
                      </span>
                    )}
                    <button
                      className={`strategy-arm-btn ${s.armed ? 'armed' : ''}`}
                      onClick={() => updateStrategy(s.id, { armed: !s.armed })}
                      disabled={!s.token_mint || s.rules.length === 0}
                    >
                      {s.armed ? 'DISARM' : 'ARM'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="launchpad-footer">
            <div className="launchpad-summary">
              {armedCount} of {strategies.length} strategies armed ·
              Mode: <strong>{executionMode}</strong> ·
              {dryRun ? ' Dry Run' : ' LIVE TRADES'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
