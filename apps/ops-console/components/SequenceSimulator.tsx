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
  unit: 'percent' | 'dollar'; // percent = compound % from prior endpoint; dollar = absolute $ delta
}

const DEFAULT_SCENARIO: ScenarioStep[] = [
  { direction: 'down', pct: 5, ticks: 3, unit: 'percent' },
  { direction: 'up', pct: 8, ticks: 4, unit: 'percent' },
  { direction: 'down', pct: 3, ticks: 2, unit: 'percent' },
];

export default function SequenceSimulator({ strategy, currentPrice, tokenSymbol }: Props) {
  const [scenario, setScenario] = useState<ScenarioStep[]>(DEFAULT_SCENARIO);
  const [startPrice, setStartPrice] = useState<number>(currentPrice > 0 ? currentPrice : 0.0001);
  const [result, setResult] = useState<SimResult | null>(null);
  const [running, setRunning] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  // Link-amounts mode: when ON, rule N's input is computed from rule N-1's
  // expected output at its trigger price, so a user can see what a perfect
  // roundtrip would look like without editing their actual rule config.
  const [linkAmounts, setLinkAmounts] = useState<boolean>(false);

  // Resolve the actual FROM/TO token symbols for a rule so the simulator
  // reflects exactly what the strategy will trade — not a hardcoded "SOL".
  const resolveRuleLabel = useCallback((r: StrategySlot['rules'][number], index: number): { from: string; to: string; summary: string } => {
    const fromTok = r.trade_token ? findToken(r.trade_token) : null;
    const toTok = r.swap_to ? findToken(r.swap_to) : null;
    const fromSym = fromTok?.symbol ?? (r.trade_token ? r.trade_token.slice(0, 4) : '?');
    const toSym = toTok?.symbol ?? (r.swap_to ? r.swap_to.slice(0, 4) : '?');
    const action = r.action.toUpperCase();
    const arrow = r.action === 'swap' ? `${fromSym} → ${toSym}` : '';
    const trig = r.trigger === 'immediate' ? 'immediate' : `${r.trigger.replace('_', ' ')} $${r.value}`;
    if (r.action === 'swap' && r.amount_source === 'prev_output') {
      const prevN = index > 0 ? index : '?';
      return {
        from: fromSym,
        to: toSym,
        summary: `Rule #${index + 1}: ${action} ← Rule ${prevN} full out ${arrow} — ${trig} (not a fixed on-screen amount)`,
      };
    }
    const amt = r.amount_sol || '0';
    const unit = r.amount_mode === 'receive' ? toSym : fromSym;
    return {
      from: fromSym,
      to: toSym,
      summary: `Rule #${index + 1}: ${action} ${amt} ${unit}${arrow ? ` (${arrow})` : ''} — ${trig}`,
    };
  }, []);

  const addStep = useCallback(() => {
    setScenario(s => [...s, { direction: 'down', pct: 5, ticks: 3, unit: 'percent' }]);
  }, []);

  const removeStep = useCallback((idx: number) => {
    setScenario(s => s.filter((_, i) => i !== idx));
  }, []);

  const updateStep = useCallback((idx: number, field: keyof ScenarioStep, val: string | number) => {
    setScenario(s => s.map((step, i) => {
      if (i !== idx) return step;
      // 'direction' and 'unit' are string enums; everything else is numeric.
      const coerced = (field === 'direction' || field === 'unit') ? val : Number(val);
      return { ...step, [field]: coerced };
    }));
  }, []);

  // Derive the price thresholds that matter across all enabled rules, so we
  // can both (a) auto-fit a scenario that actually exercises them, and
  // (b) diagnose why a run produced zero fills.
  const ruleThresholds = useMemo(() => {
    const pts: { ruleIndex: number; kind: 'above' | 'below'; price: number; label: string }[] = [];
    strategy.rules.forEach((r, i) => {
      if (!r.enabled) return;
      if (r.trigger === 'price_above' || r.trigger === 'price_below') {
        const v = parseFloat(r.value);
        if (Number.isFinite(v) && v > 0) {
          pts.push({
            ruleIndex: i,
            kind: r.trigger === 'price_above' ? 'above' : 'below',
            price: v,
            label: `Rule #${i + 1}`,
          });
        }
      }
    });
    return pts;
  }, [strategy.rules]);

  // Auto-fit: build a scenario that starts at current price, moves DOWN past
  // the lowest 'price_below' threshold, back UP past the highest 'price_above'
  // Auto-fit: build a scenario that guarantees every rule threshold gets
  // crossed. Emits DOLLAR units because that's the unambiguous math for
  // prices — "go down $20 from $100 to $80" is exactly what a user sees
  // reading their rule thresholds. No compound-percent confusion.
  const autoFit = useCallback(() => {
    if (ruleThresholds.length === 0) return;
    const below = ruleThresholds.filter((p) => p.kind === 'below').map((p) => p.price);
    const above = ruleThresholds.filter((p) => p.kind === 'above').map((p) => p.price);
    const base = currentPrice > 0 ? currentPrice : startPrice;
    const lowTarget = below.length > 0 ? Math.min(...below) - 1 : base * 0.9;   // dip $1 past the lowest below-threshold
    const highTarget = above.length > 0 ? Math.max(...above) + 1 : base * 1.1;  // peak $1 past the highest above-threshold
    setStartPrice(base);
    // Segment 1: down from base to lowTarget
    const down1 = Math.max(0.01, base - lowTarget);
    // Segment 2: up from lowTarget to highTarget
    const up1 = Math.max(0.01, highTarget - lowTarget);
    // Segment 3: settle back to base
    const down2 = Math.max(0.01, highTarget - base);
    setScenario([
      { direction: 'down', pct: Number(down1.toFixed(2)), ticks: 4, unit: 'dollar' },
      { direction: 'up', pct: Number(up1.toFixed(2)), ticks: 4, unit: 'dollar' },
      { direction: 'down', pct: Number(down2.toFixed(2)), ticks: 2, unit: 'dollar' },
    ]);
  }, [ruleThresholds, currentPrice, startPrice]);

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

  // Waypoint prices (price at end of each scenario segment) so the preview
  // reflects the user's actual math, not a midpoint tick. Example: start=$100,
  // segs=[down 20/3, up 9/4, down 3/2] → waypoints [100, 80.00, 87.20, 84.58].
  const waypoints = useMemo(() => {
    const pts: { label: string; price: number }[] = [{ label: 'start', price: startPrice }];
    let cur = startPrice;
    for (const m of scenario) {
      let target: number;
      if (m.unit === 'dollar') {
        target = m.direction === 'up'
          ? cur + m.pct
          : m.direction === 'down'
            ? cur - m.pct
            : cur;
      } else {
        target = m.direction === 'up'
          ? cur * (1 + m.pct / 100)
          : m.direction === 'down'
            ? cur * (1 - m.pct / 100)
            : cur;
      }
      if (target < 0.0001) target = 0.0001;
      const arrow = m.direction === 'up' ? '↑' : m.direction === 'down' ? '↓' : '→';
      const unitLabel = m.unit === 'dollar' ? `$${m.pct}` : `${m.pct}%`;
      pts.push({ label: `${arrow}${unitLabel}/${m.ticks}t`, price: Number(target.toFixed(4)) });
      cur = target;
    }
    return pts;
  }, [startPrice, scenario]);

  // Inventory realism trace: walk rules in order, simulate balance changes
  // using the trigger price (or midpoint between triggers) as the fill price.
  // If a rule spends an amount that doesn't match what prior rules produced,
  // we flag it so the user sees "you configured 0.05 SOL but rule #1 only
  // produced 0.2 SOL — these numbers should stay connected".
  interface InventoryCheck {
    ruleIndex: number;
    issue: 'none' | 'mismatch' | 'insufficient' | 'no_price' | 'roundtrip_ok';
    message: string;
    expected?: string;
    configured?: string;
    // For link-amounts mode: the suggested amount that would make this a true
    // roundtrip (rule N-1 produced X of token T, this rule should spend X of T).
    suggestedAmount?: string;
    suggestedUnit?: string;
  }
  const inventoryChecks = useMemo<InventoryCheck[]>(() => {
    const checks: InventoryCheck[] = [];
    // token → balance map; seed the FROM token of rule #1 with a notional 1.0 unit
    // so we can trace relative expectations. Amounts are treated as "from this rule".
    const balances = new Map<string, number>();
    for (let i = 0; i < strategy.rules.length; i++) {
      const r = strategy.rules[i];
      if (!r.enabled || r.action !== 'swap') {
        checks.push({ ruleIndex: i, issue: 'none', message: '' });
        continue;
      }
      const fromTok = r.trade_token ? findToken(r.trade_token) : null;
      const toTok = r.swap_to ? findToken(r.swap_to) : null;
      const fromSym = fromTok?.symbol ?? '?';
      const toSym = toTok?.symbol ?? '?';
      // Never treat amount_sol as real size for prev_output (often stale placeholder, e.g. 0.05)
      if (r.amount_source === 'prev_output') {
        checks.push({ ruleIndex: i, issue: 'none', message: '' });
        continue;
      }
      const cfgAmt = parseFloat(r.amount_sol || '0');
      const fillPrice = parseFloat(r.value || '0');
      if (!fillPrice || !cfgAmt) {
        checks.push({ ruleIndex: i, issue: 'no_price', message: '' });
        continue;
      }
      // amount_mode=spend → cfgAmt is in FROM; receive → cfgAmt is in TO
      // We assume the token-pair is USD-stable vs SOL for the realism estimate:
      // if FROM is stable (USDC/USDT/PYUSD), cfgAmt USD at price $P/SOL → cfgAmt/P SOL out.
      const stables = ['USDC', 'USDT', 'PYUSD', 'USD'];
      const fromIsStable = stables.includes(fromSym);
      const toIsStable = stables.includes(toSym);
      let expectedOut = 0;
      if (r.amount_mode === 'spend') {
        if (fromIsStable && !toIsStable) expectedOut = cfgAmt / fillPrice; // USDC → SOL
        else if (!fromIsStable && toIsStable) expectedOut = cfgAmt * fillPrice; // SOL → USDC
        else expectedOut = cfgAmt; // unknown pair — pass through
      } else {
        expectedOut = cfgAmt;
      }
      // Compare to prior inventory of this rule's FROM token.
      const priorFromBal = balances.get(fromSym) ?? 0;
      // Detect roundtrip intent: rule i's FROM is the same as rule i-1's TO
      // AND rule i's TO is the same as rule i-1's FROM (A→B then B→A).
      const prevRule = i > 0 ? strategy.rules[i - 1] : null;
      const prevFromTok = prevRule?.trade_token ? findToken(prevRule.trade_token) : null;
      const prevToTok = prevRule?.swap_to ? findToken(prevRule.swap_to) : null;
      const prevFromSym = prevFromTok?.symbol ?? '?';
      const prevToSym = prevToTok?.symbol ?? '?';
      const isRoundtrip = !!prevRule && prevRule.action === 'swap' && fromSym === prevToSym && toSym === prevFromSym;
      if (i > 0 && priorFromBal > 0) {
        // This is the ratio between what rule i-1 produced of this token vs what rule i spends.
        const effectiveSpend = r.amount_mode === 'spend' ? cfgAmt : (toIsStable ? cfgAmt / fillPrice : cfgAmt * fillPrice);
        const ratio = effectiveSpend / priorFromBal;
        // Suggested amount for true roundtrip: spend ALL of priorFromBal.
        const suggestedSpend = priorFromBal;
        const suggestedAmount = r.amount_mode === 'spend' ? suggestedSpend.toFixed(6) : (toIsStable ? (suggestedSpend * fillPrice).toFixed(4) : (suggestedSpend / fillPrice).toFixed(6));
        const suggestedUnit = r.amount_mode === 'spend' ? fromSym : toSym;
        if (ratio > 1.05) {
          checks.push({
            ruleIndex: i,
            issue: 'insufficient',
            message: `Rule #${i + 1} spends ${cfgAmt} ${r.amount_mode === 'spend' ? fromSym : toSym}, but prior rules only produced ~${priorFromBal.toFixed(4)} ${fromSym} at these prices. Increase rule #${i} size or lower rule #${i + 1}.`,
            expected: `≤ ${priorFromBal.toFixed(4)} ${fromSym}`,
            configured: `${cfgAmt} ${r.amount_mode === 'spend' ? fromSym : toSym}`,
            suggestedAmount, suggestedUnit,
          });
        } else if (ratio < 0.5) {
          // Roundtrip-aware wording: if the user obviously meant a roundtrip
          // (A→B then B→A), say so and show the exact amount that would chain.
          const baseMsg = isRoundtrip
            ? `Roundtrip intent detected (${prevFromSym}→${prevToSym}→${prevFromSym}) but rule #${i + 1} spends only ${(ratio * 100).toFixed(0)}% of the ${priorFromBal.toFixed(4)} ${fromSym} that rule #${i} produced. For a full roundtrip, set rule #${i + 1} amount to ${suggestedAmount} ${suggestedUnit}.`
            : `Rule #${i + 1} only re-routes ${(ratio * 100).toFixed(0)}% of what rule #${i} produced (${priorFromBal.toFixed(4)} ${fromSym} available). Keep amounts connected if this is a full roundtrip.`;
          checks.push({
            ruleIndex: i,
            issue: 'mismatch',
            message: baseMsg,
            expected: `≈ ${priorFromBal.toFixed(4)} ${fromSym}`,
            configured: `${cfgAmt} ${r.amount_mode === 'spend' ? fromSym : toSym}`,
            suggestedAmount, suggestedUnit,
          });
        } else if (isRoundtrip) {
          // Amounts line up AND it's a roundtrip — explicitly say so (positive signal).
          checks.push({
            ruleIndex: i,
            issue: 'roundtrip_ok',
            message: `Roundtrip chain OK: rule #${i} produces ~${priorFromBal.toFixed(4)} ${fromSym}, rule #${i + 1} consumes ${effectiveSpend.toFixed(4)} ${fromSym} (${(ratio * 100).toFixed(0)}%).`,
          });
        } else {
          checks.push({ ruleIndex: i, issue: 'none', message: '' });
        }
      } else {
        checks.push({ ruleIndex: i, issue: 'none', message: '' });
      }
      // Update running balances for subsequent rules.
      const spendFrom = r.amount_mode === 'spend' ? cfgAmt : (toIsStable ? cfgAmt / fillPrice : cfgAmt * fillPrice);
      balances.set(fromSym, Math.max(0, (balances.get(fromSym) ?? 0) - spendFrom));
      balances.set(toSym, (balances.get(toSym) ?? 0) + expectedOut);
    }
    return checks;
  }, [strategy.rules]);

  // Convert strategy rules → SimRules. When linkAmounts is ON and a rule has a
  // roundtrip suggestion from inventoryChecks, we use the suggested amount in
  // the displayed label so the timeline reflects "what would a perfect
  // roundtrip look like?" — the actual rule config in Supabase is UNTOUCHED.
  const simRules: SimRule[] = useMemo(() => {
    const out: SimRule[] = [];
    strategy.rules.forEach((r, i) => {
      if (r.action !== 'swap' && r.action !== 'send') return;
      const info = resolveRuleLabel(r, i);
      const check = inventoryChecks[i];
      const useLinked = linkAmounts && check?.suggestedAmount && check?.suggestedUnit && (check.issue === 'mismatch' || check.issue === 'insufficient');
      const effAmt = r.amount_source === 'prev_output'
        ? '(← prior fill)'
        : useLinked ? check!.suggestedAmount! : r.amount_sol;
      const effUnit = r.amount_source === 'prev_output'
        ? ''
        : useLinked ? check!.suggestedUnit! : (r.amount_mode === 'receive' ? info.to : info.from);
      const action = r.action.toUpperCase();
      const arrow = r.action === 'swap' ? `${info.from} → ${info.to}` : '';
      const trig = r.trigger === 'immediate' ? 'immediate' : `${r.trigger.replace('_', ' ')} $${r.value}`;
      const linkedTag = useLinked ? ' [linked]' : '';
      out.push({
        id: r.id,
        index: i,
        trigger: r.trigger,
        action: r.action,
        value: r.value,
        amount_sol: r.amount_source === 'prev_output' ? '0' : effAmt,
        enabled: r.enabled,
        dependency: r.dependency,
        label: r.amount_source === 'prev_output'
          ? `Rule #${i + 1}: ${action} ${effAmt} ${arrow} — ${trig} [size from prior fill at execution]${linkedTag}`
          : `Rule #${i + 1}: ${action} ${effAmt} ${effUnit}${arrow ? ` (${arrow})` : ''} — ${trig}${linkedTag}`,
      });
    });
    return out;
  }, [strategy.rules, resolveRuleLabel, inventoryChecks, linkAmounts]);

  const runSim = useCallback(() => {
    setRunning(true);
    const ticks = generatePriceTicks(startPrice, scenario);
    const res = simulateSequence(simRules, ticks, strategy.seq_mode === 'parallel' ? 'parallel' : 'sequential');
    setResult(res);
    setRunning(false);
  }, [simRules, startPrice, scenario, strategy.seq_mode]);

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

      {/* Strategy banner — makes it obvious the simulator is tied to the */}
      {/* currently-selected strategy slot (switch slots in the Autopilot tab */}
      {/* above to simulate a different strategy). */}
      <div className="sim-strategy-banner">
        <span className="sim-strategy-banner-label">Simulating:</span>
        <span className="sim-strategy-banner-name">{strategy.name}</span>
        <span className="sim-strategy-banner-meta">
          {tokenSymbol} · {enabledRuleCount} rule{enabledRuleCount === 1 ? '' : 's'} · {strategy.seq_mode}
          {strategy.armed && strategy.enabled ? <span className="sim-strategy-banner-armed">• ARMED</span> : <span className="sim-strategy-banner-unarmed">• not armed</span>}
        </span>
        <span className="sim-strategy-banner-hint">Switch strategy slot above to simulate a different one.</span>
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
          <p><strong>Like a step sequencer (audio):</strong> rules are steps in order; downstream steps wait on upstream
            &ldquo;fills&rdquo; when dependencies say so. This preview uses your <strong>trigger prices</strong> and rule order only —
            it does <strong>not</strong> run Jupiter, so <strong>← prev output</strong> size is not quoted here (the live bot resolves that at fill time).
            Set <strong>Start price</strong> to match the token you care about (use <em>Use live</em> for the chart price), or
            you will see weird crossing math.</p>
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
            const check = inventoryChecks[i];
            return (
            <div key={r.id} className={`sim-rule-row ${r.enabled ? '' : 'disabled'} ${check?.issue && check.issue !== 'none' ? `inv-${check.issue}` : ''}`}>
              <span className="sim-rule-num">#{i + 1}</span>
              <span className="sim-rule-trigger">
                {r.trigger === 'immediate' ? '⚡ immediate' : `${r.trigger === 'price_above' ? '📈' : '📉'} ${r.trigger.replace('_', ' ')} $${r.value}`}
              </span>
              <span className="sim-rule-action">
                {r.action === 'swap' && r.amount_source === 'prev_output' ? (
                  <>SWAP <strong>← prior rule output</strong> ({info.from} → {info.to})</>
                ) : (
                  <>{r.action.toUpperCase()} {r.amount_sol} {r.amount_mode === 'receive' ? info.to : info.from}
                    {r.action === 'swap' && (
                      <span className="sim-rule-pair"> ({info.from} → {info.to})</span>
                    )}</>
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
              {check?.issue && check.issue !== 'none' && check.message && (
                <span
                  className={`sim-rule-inv-warn ${check.issue}`}
                  title={check.message}
                >
                  {check.issue === 'insufficient' ? '⚠ over' : check.issue === 'mismatch' ? '⚠ unlinked' : check.issue === 'roundtrip_ok' ? '🔗 roundtrip' : '⚠'}
                </span>
              )}
            </div>
            );
          })}
        </div>
        {inventoryChecks.some(c => c.issue && c.issue !== 'none') && (
          <div className="sim-inventory-hint">
            <strong>Inventory realism:</strong> {inventoryChecks.some(c => c.issue === 'mismatch' || c.issue === 'insufficient') ? 'one or more rule amounts don\u2019t stay connected across the chain.' : 'chain amounts are linked.'}
            {inventoryChecks.filter(c => c.message).map((c, idx) => (
              <div key={idx} className={`sim-inv-note ${c.issue}`}>
                <span className="sim-inv-tag">Rule #{c.ruleIndex + 1}</span>
                <span>{c.message}</span>
                {c.suggestedAmount && c.suggestedUnit && (c.issue === 'mismatch' || c.issue === 'insufficient') && (
                  <span className="sim-inv-suggestion">
                    ↳ suggested amount: <code>{c.suggestedAmount} {c.suggestedUnit}</code>
                  </span>
                )}
              </div>
            ))}
            {inventoryChecks.some(c => c.issue === 'mismatch' || c.issue === 'insufficient') && (
              <label className="sim-link-amounts-toggle" title="When ON, the simulator temporarily chains rule N's input to rule N-1's actual output so you can see what a perfect roundtrip would look like. Does NOT edit your rules.">
                <input
                  type="checkbox"
                  checked={linkAmounts}
                  onChange={(e) => setLinkAmounts(e.target.checked)}
                />
                <span>Link amounts (simulate as perfect roundtrip)</span>
              </label>
            )}
          </div>
        )}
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
          {ruleThresholds.length > 0 && (
            <button
              className="sim-autofit-btn"
              onClick={autoFit}
              title="Auto-build a scenario that crosses every rule's trigger price so you can see them fire"
            >
              🎯 Auto-fit to rules
            </button>
          )}
        </div>

        {ruleThresholds.length > 0 && (
          <div className="sim-threshold-hint">
            <span className="sim-threshold-hint-label">Rule thresholds:</span>
            {ruleThresholds.map((t, i) => (
              <span key={i} className={`sim-threshold-chip ${t.kind}`}>
                {t.label} {t.kind === 'above' ? '≥' : '≤'} ${t.price}
              </span>
            ))}
            {previewTicks.length > 0 && (() => {
              const low = Math.min(...previewTicks);
              const high = Math.max(...previewTicks);
              const unreached = ruleThresholds.filter((t) =>
                (t.kind === 'above' && high < t.price) || (t.kind === 'below' && low > t.price)
              );
              if (unreached.length > 0) {
                return (
                  <span className="sim-threshold-warn" title="Your scenario's price range never crosses these rules. Click Auto-fit to build a path that does.">
                    ⚠ scenario range ${low.toFixed(2)}–${high.toFixed(2)} never crosses {unreached.map((u) => u.label).join(', ')}
                  </span>
                );
              }
              return null;
            })()}
          </div>
        )}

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
                step={0.5}
                title={step.unit === 'dollar' ? 'Dollar change (absolute)' : 'Percentage change (compounds from prior endpoint)'}
              />
              {/* Unit toggle: % (compound) vs $ (absolute). User called out that */}
              {/* "down 20 over 3 ticks" was ambiguous — now explicit per-step. */}
              <button
                type="button"
                className={`sim-unit-toggle ${step.unit}`}
                onClick={() => updateStep(i, 'unit', step.unit === 'dollar' ? 'percent' : 'dollar')}
                title={step.unit === 'dollar'
                  ? 'Currently: dollars ($). Click to switch to percent (%). Dollar = absolute; 100 down $20 = $80.'
                  : 'Currently: percent (%). Click to switch to dollars ($). Percent compounds from prior endpoint; 100 down 20% then up 9% = $80 then $87.20.'}
              >{step.unit === 'dollar' ? '$' : '%'}</button>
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

        {/* Price preview — segment waypoints (matches user's scenario math) */}
        {previewTicks.length > 0 && (
          <div className="sim-price-preview">
            <span className="sim-preview-label">Price path ({previewTicks.length} ticks):</span>
            <span className="sim-preview-values">
              {waypoints.map((w, i) => (
                <span key={i} className="sim-waypoint">
                  {i > 0 && <span className="sim-waypoint-arrow">→</span>}
                  <span className="sim-waypoint-price" title={w.label}>${w.price.toFixed(2)}</span>
                </span>
              ))}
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

          {/* Diagnosis banner: if zero fills, explain exactly why */}
          {result.finalStatuses.every((fs) => fs.status !== 'filled') && (() => {
            const low = Math.min(...previewTicks);
            const high = Math.max(...previewTicks);
            const unreached = ruleThresholds.filter((t) =>
              (t.kind === 'above' && high < t.price) || (t.kind === 'below' && low > t.price)
            );
            return (
              <div className="sim-diagnosis">
                <div className="sim-diagnosis-title">⚠ No rules fired — here&apos;s why</div>
                {unreached.length > 0 ? (
                  <>
                    <div className="sim-diagnosis-body">
                      Your scenario price range <strong>${low.toFixed(2)} – ${high.toFixed(2)}</strong> never crossed:
                    </div>
                    <ul className="sim-diagnosis-list">
                      {unreached.map((t, i) => (
                        <li key={i}>
                          <span className="sim-threshold-chip small">{t.label}</span>
                          needs price {t.kind === 'above' ? '≥' : '≤'} <strong>${t.price}</strong>
                          {t.kind === 'above' ? ` but max was $${high.toFixed(2)}` : ` but min was $${low.toFixed(2)}`}
                        </li>
                      ))}
                    </ul>
                    <button className="sim-autofit-btn inline" onClick={autoFit}>
                      🎯 Auto-fit scenario to actually test these rules
                    </button>
                  </>
                ) : (
                  <div className="sim-diagnosis-body">
                    Prices crossed every threshold, but sequential gating or dependencies kept the rules waiting. Check the timeline below and your rule dependencies.
                  </div>
                )}
              </div>
            );
          })()}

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
            {tickGroups.map((group, gi) => {
              const prevPrice = gi > 0 ? tickGroups[gi - 1].price : startPrice;
              const delta = group.price - prevPrice;
              const pctDelta = prevPrice > 0 ? (delta / prevPrice) * 100 : 0;
              const arrow = delta > 0.0001 ? '↑' : delta < -0.0001 ? '↓' : '→';
              const arrowCls = delta > 0.0001 ? 'up' : delta < -0.0001 ? 'down' : 'flat';
              // Detect threshold crossings this tick
              const crossed = ruleThresholds.filter((t) => {
                if (t.kind === 'above') return prevPrice < t.price && group.price >= t.price;
                return prevPrice > t.price && group.price <= t.price;
              });
              return (
                <div key={group.tick} className="sim-tick-group">
                  <div className="sim-tick-header">
                    <span className="sim-tick-num">Tick {group.tick}</span>
                    <span className={`sim-tick-arrow ${arrowCls}`}>{arrow}</span>
                    <span className="sim-tick-price">${group.price.toFixed(4)}</span>
                    {gi > 0 && (
                      <span className={`sim-tick-delta ${arrowCls}`}>
                        ({pctDelta >= 0 ? '+' : ''}{pctDelta.toFixed(2)}%)
                      </span>
                    )}
                    {crossed.map((c, ci) => (
                      <span key={ci} className={`sim-tick-cross ${c.kind}`} title={`Crossed ${c.label} threshold`}>
                        ⚑ crossed {c.label}
                      </span>
                    ))}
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
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
