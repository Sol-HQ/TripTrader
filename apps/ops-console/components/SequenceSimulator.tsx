'use client';

import { useState, useCallback, useMemo } from 'react';
import { simulateSequence, generatePriceTicks, type SimRule, type SimTickEvent, type SimResult } from '@/lib/sequenceSimulator';
import { findToken } from '@/lib/tokens';
import type { StrategySlot } from './AutopilotPanel';

interface Props {
  strategy: StrategySlot;
  currentPrice: number;
  tokenSymbol: string;
}

/** Price scenario step for the UI */
interface ScenarioStep {
  direction: 'up' | 'down' | 'flat';
  pct: number;
  ticks: number;
}

const DEFAULT_SCENARIO: ScenarioStep[] = [
  { direction: 'down', pct: 5, ticks: 3 },
  { direction: 'up', pct: 8, ticks: 4 },
  { direction: 'down', pct: 3, ticks: 2 },
];

export default function SequenceSimulator({ strategy, currentPrice, tokenSymbol }: Props) {
  const [scenario, setScenario] = useState<ScenarioStep[]>(DEFAULT_SCENARIO);
  const [startPrice, setStartPrice] = useState<number>(currentPrice > 0 ? currentPrice : 100);
  const [result, setResult] = useState<SimResult | null>(null);
  const [running, setRunning] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  // Resolve the actual FROM/TO token symbols for a rule so the simulator
  // reflects exactly what the strategy will trade — not a hardcoded "SOL".
  const resolveRuleLabel = useCallback((r: StrategySlot['rules'][number], index: number): { from: string; to: string; summary: string } => {
    const fromTok = r.trade_token ? findToken(r.trade_token) : null;
    const toTok = r.swap_to ? findToken(r.swap_to) : null;
    const fromSym = fromTok?.symbol ?? (r.trade_token ? r.trade_token.slice(0, 4) : '?');
    const toSym = toTok?.symbol ?? (r.swap_to ? r.swap_to.slice(0, 4) : '?');
    const amt = r.amount_sol || '0';
    const action = r.action.toUpperCase();
    // amount_mode=spend → amount is in FROM; receive → amount is in TO
    const unit = r.amount_mode === 'receive' ? toSym : fromSym;
    const arrow = r.action === 'swap' ? `${fromSym} → ${toSym}` : '';
    const trig = r.trigger === 'immediate' ? 'immediate' : `${r.trigger.replace('_', ' ')} $${r.value}`;
    return {
      from: fromSym,
      to: toSym,
      summary: `Rule #${index + 1}: ${action} ${amt} ${unit}${arrow ? ` (${arrow})` : ''} — ${trig}`,
    };
  }, []);

  // Convert strategy rules → SimRules
  const simRules: SimRule[] = useMemo(() =>
    strategy.rules.map((r, i) => ({
      id: r.id,
      index: i,
      trigger: r.trigger,
      action: r.action,
      value: r.value,
      amount_sol: r.amount_sol,
      enabled: r.enabled,
      dependency: r.dependency,
      label: resolveRuleLabel(r, i).summary,
    })),
  [strategy.rules, resolveRuleLabel]);

  const addStep = useCallback(() => {
    setScenario(s => [...s, { direction: 'down', pct: 5, ticks: 3 }]);
  }, []);

  const removeStep = useCallback((idx: number) => {
    setScenario(s => s.filter((_, i) => i !== idx));
  }, []);

  const updateStep = useCallback((idx: number, field: keyof ScenarioStep, val: string | number) => {
    setScenario(s => s.map((step, i) => i === idx ? { ...step, [field]: field === 'direction' ? val : Number(val) } : step));
  }, []);

  const runSim = useCallback(() => {
    setRunning(true);
    const ticks = generatePriceTicks(startPrice, scenario);
    const res = simulateSequence(simRules, ticks, strategy.seq_mode === 'parallel' ? 'parallel' : 'sequential');
    setResult(res);
    setRunning(false);
  }, [simRules, startPrice, scenario, strategy.seq_mode]);

  // Group events by tick for display
  const tickGroups = useMemo(() => {
    if (!result) return [];
    const groups: { tick: number; price: number; events: SimTickEvent[] }[] = [];
    for (const ev of result.events) {
      const existing = groups.find(g => g.tick === ev.tick);
      if (existing) {
        existing.events.push(ev);
      } else {
        groups.push({ tick: ev.tick, price: ev.price, events: [ev] });
      }
    }
    return groups;
  }, [result]);

  // Preview price ticks
  const previewTicks = useMemo(() => {
    try { return generatePriceTicks(startPrice, scenario); } catch { return []; }
  }, [startPrice, scenario]);

  const enabledRuleCount = strategy.rules.filter(r => r.enabled).length;

  return (
    <div className="sim-panel">
      <div className="sim-header">
        <span className="sim-title">Sequence Simulator</span>
        <span className="sim-subtitle">Read-only preview of firing order &amp; dependencies — no trades, no network calls</span>
        <button
          type="button"
          className="sim-help-btn"
          onClick={() => setShowHelp(v => !v)}
          title="What does this do?"
        >{showHelp ? '✕ Hide help' : '? How it works'}</button>
      </div>

      {showHelp && (
        <div className="sim-help-box">
          <p><strong>What this is:</strong> a standalone preview tool that reads your currently-selected strategy
            ({strategy.name}) and walks its rules against a fake price path you design below. It runs purely in your
            browser — it does NOT fetch quotes, sign transactions, or talk to Jupiter/Helius. It&apos;s a logic sanity
            check: &ldquo;if price moves like this, which rules would fire and in what order?&rdquo;</p>
          <p><strong>What&apos;s a tick?</strong> One evaluation step. Each tick the engine advances the price one unit
            along your scenario, then evaluates every enabled rule against that new price. If you set &ldquo;Down 5% over 3
            ticks&rdquo;, the price drops 5% total, split evenly over 3 evaluations. Ticks are unitless — think of them as
            price samples, not wall-clock seconds. In production, real ticks come from Jupiter&apos;s price stream.</p>
          <p><strong>Rule amounts:</strong> the simulator shows what your strategy actually says. If rule #1 is
            &ldquo;spend 20 USDC → SOL&rdquo;, it shows &ldquo;SWAP 20 USDC (USDC → SOL)&rdquo;, not a made-up SOL number.</p>
          <p><strong>This does NOT arm or disarm anything.</strong> It never touches the real ruleEvaluator. Changing
            the scenario here has zero effect on what your armed strategy does in Launchpad.</p>
        </div>
      )}

      {/* ── Rule Summary ── */}
      <div className="sim-section">
        <div className="sim-section-title">
          Rules from <strong>{strategy.name}</strong> ({enabledRuleCount} enabled · {strategy.seq_mode})
        </div>
        <div className="sim-rules-preview">
          {strategy.rules.map((r, i) => {
            const info = resolveRuleLabel(r, i);
            return (
            <div key={r.id} className={`sim-rule-row ${r.enabled ? '' : 'disabled'}`}>
              <span className="sim-rule-num">#{i + 1}</span>
              <span className="sim-rule-trigger">
                {r.trigger === 'immediate' ? '⚡ immediate' : `${r.trigger === 'price_above' ? '📈' : '📉'} ${r.trigger.replace('_', ' ')} $${r.value}`}
              </span>
              <span className="sim-rule-action">
                {r.action.toUpperCase()} {r.amount_sol} {r.amount_mode === 'receive' ? info.to : info.from}
                {r.action === 'swap' && (
                  <span className="sim-rule-pair"> ({info.from} → {info.to})</span>
                )}
              </span>
              {r.dependency !== 'none' && (
                <span className="sim-rule-dep" title={r.dependency}>
                  {r.dependency === 'prev_filled' ? '↳ after prev' :
                   r.dependency === 'prev_not_filled' ? '↳ fork (prev miss)' :
                   r.dependency === 'any_above_filled' ? '↳ any above' :
                   '↳ all above'}
                </span>
              )}
              {!r.enabled && <span className="sim-rule-off">OFF</span>}
            </div>
            );
          })}
        </div>
      </div>

      {/* ── Price Scenario Builder ── */}
      <div className="sim-section">
        <div className="sim-section-title">Price Scenario</div>
        <div className="sim-start-price">
          <label>Start price ($)</label>
          <input
            type="number"
            className="sim-input"
            value={startPrice}
            onChange={(e) => setStartPrice(Number(e.target.value))}
            step={0.01}
            min={0.0001}
            title="Start price in USD"
          />
          {currentPrice > 0 && (
            <button className="sim-use-live-btn" onClick={() => setStartPrice(currentPrice)}>
              Use live (${currentPrice.toFixed(4)})
            </button>
          )}
        </div>

        <div className="sim-scenario-steps">
          {scenario.map((step, i) => (
            <div key={i} className="sim-scenario-step">
              <span className="sim-step-num">{i + 1}.</span>
              <select
                className="sim-select"
                value={step.direction}
                onChange={(e) => updateStep(i, 'direction', e.target.value)}
                title="Price direction"
              >
                <option value="up">📈 Up</option>
                <option value="down">📉 Down</option>
                <option value="flat">➡️ Flat</option>
              </select>
              <input
                type="number"
                className="sim-input sim-input-sm"
                value={step.pct}
                onChange={(e) => updateStep(i, 'pct', e.target.value)}
                min={0}
                max={100}
                step={0.5}
                title="Percentage change"
              />
              <span className="sim-unit">%</span>
              <span className="sim-word">over</span>
              <input
                type="number"
                className="sim-input sim-input-sm"
                value={step.ticks}
                onChange={(e) => updateStep(i, 'ticks', e.target.value)}
                min={1}
                max={100}
                step={1}
                title="Number of ticks"
              />
              <span className="sim-unit">ticks</span>
              {scenario.length > 1 && (
                <button className="sim-remove-btn" onClick={() => removeStep(i)}>✕</button>
              )}
            </div>
          ))}
          <button className="sim-add-step-btn" onClick={addStep}>+ Add movement</button>
        </div>

        {/* Price preview sparkline (text) */}
        {previewTicks.length > 0 && (
          <div className="sim-price-preview">
            <span className="sim-preview-label">Price path ({previewTicks.length} ticks):</span>
            <span className="sim-preview-values">
              ${previewTicks[0].toFixed(2)} → ${previewTicks[Math.floor(previewTicks.length / 2)].toFixed(2)} → ${previewTicks[previewTicks.length - 1].toFixed(2)}
            </span>
            <span className="sim-preview-range">
              (low ${Math.min(...previewTicks).toFixed(2)} · high ${Math.max(...previewTicks).toFixed(2)})
            </span>
          </div>
        )}
      </div>

      {/* ── Run Button ── */}
      <button
        className={`sim-run-btn ${running ? 'running' : ''}`}
        onClick={runSim}
        disabled={running || enabledRuleCount === 0 || previewTicks.length === 0}
      >
        {running ? '⏳ Simulating...' : `▶ Run Simulation (${previewTicks.length} ticks · ${enabledRuleCount} rules)`}
      </button>

      {/* ── Results ── */}
      {result && (
        <div className="sim-results">
          <div className="sim-results-header">
            <span className="sim-results-title">Simulation Results</span>
            <span className="sim-results-summary">{result.summary}</span>
          </div>

          {/* Final statuses */}
          <div className="sim-final-statuses">
            {result.finalStatuses.map((fs) => (
              <div key={fs.ruleId} className={`sim-final-row sim-status-${fs.status}`}>
                <span className="sim-final-label">{fs.label}</span>
                <span className={`sim-final-badge ${fs.status}`}>
                  {fs.status === 'filled' ? '✅ FILLED' : fs.status === 'skipped' ? '⏭ SKIPPED' : '⏳ PENDING'}
                </span>
              </div>
            ))}
          </div>

          {/* Tick-by-tick timeline */}
          <div className="sim-timeline">
            <div className="sim-timeline-title">Tick-by-tick timeline</div>
            {tickGroups.map((group) => (
              <div key={group.tick} className="sim-tick-group">
                <div className="sim-tick-header">
                  <span className="sim-tick-num">Tick {group.tick}</span>
                  <span className="sim-tick-price">${group.price.toFixed(4)}</span>
                </div>
                {group.events.map((ev, j) => (
                  <div key={j} className={`sim-event sim-event-${ev.status}`}>
                    <span className="sim-event-rule">Rule #{ev.ruleIndex + 1}</span>
                    <span className={`sim-event-status ${ev.status}`}>
                      {ev.status === 'filled' ? '🟢' : ev.status === 'blocked' ? '🟡' : ev.status === 'skipped' ? '⏭' : '⚪'}
                    </span>
                    <span className="sim-event-reason">{ev.reason}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
