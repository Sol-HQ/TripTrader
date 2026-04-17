/**
 * Sequence Simulator — pure-logic rule evaluation without network calls.
 *
 * Takes a strategy's rules + a series of price ticks and produces
 * a step-by-step log of what fired, what was blocked by dependencies,
 * what was gated by sequential ordering, and why.
 *
 * No fetch, no toasts, no side effects. Deterministic.
 */

export interface SimRule {
  id: string;
  index: number;
  trigger: 'price_above' | 'price_below' | 'immediate';
  action: 'swap' | 'send';
  value: string;          // trigger price
  amount_sol: string;
  enabled: boolean;
  dependency: 'none' | 'prev_filled' | 'prev_not_filled' | 'any_above_filled' | 'all_above_filled';
  label?: string;         // user-readable label for the log
}

export type SimRuleStatus = 'pending' | 'filled' | 'blocked' | 'skipped';

export interface SimTickEvent {
  tick: number;
  price: number;
  previousPrice: number;
  ruleIndex: number;
  ruleId: string;
  label: string;
  status: SimRuleStatus;
  reason: string;
}

export interface SimResult {
  events: SimTickEvent[];
  finalStatuses: { ruleIndex: number; ruleId: string; label: string; status: SimRuleStatus }[];
  summary: string;
}

/**
 * Run a deterministic sequence simulation.
 *
 * @param rules    The strategy rules in order (index 0 = top rule)
 * @param ticks    Array of simulated prices, one per "tick" (e.g. [150.0, 148.5, 152.0, ...])
 * @param seqMode  'sequential' (default) — only one rule fires per tick, top→down gating
 */
export function simulateSequence(
  rules: SimRule[],
  ticks: number[],
  seqMode: 'sequential' | 'parallel' = 'sequential',
): SimResult {
  // Clone statuses so we don't mutate input
  const statuses: SimRuleStatus[] = rules.map(() => 'pending');
  const events: SimTickEvent[] = [];

  for (let t = 0; t < ticks.length; t++) {
    const price = ticks[t];
    const previousPrice = t > 0 ? ticks[t - 1] : price;
    let firedThisTick = false;

    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (!rule.enabled) continue;
      if (statuses[i] === 'filled') continue;

      const label = rule.label || `Rule #${i + 1} (${rule.trigger} ${rule.value})`;

      // ── Dependency check ──
      const dep = rule.dependency ?? 'none';
      if (dep !== 'none' && i > 0) {
        const prevEnabled = rules.slice(0, i).filter(r => r.enabled);
        if (prevEnabled.length > 0) {
          const prevRule = prevEnabled[prevEnabled.length - 1];
          const prevIdx = rules.indexOf(prevRule);
          switch (dep) {
            case 'prev_filled':
              if (statuses[prevIdx] !== 'filled') {
                events.push({
                  tick: t + 1, price, previousPrice, ruleIndex: i, ruleId: rule.id, label,
                  status: 'blocked',
                  reason: `Waiting on Rule #${prevIdx + 1} to fill (dep: prev_filled)`,
                });
                if (seqMode === 'sequential') { firedThisTick = true; break; }
                continue;
              }
              break;
            case 'prev_not_filled':
              if (statuses[prevIdx] === 'filled') {
                events.push({
                  tick: t + 1, price, previousPrice, ruleIndex: i, ruleId: rule.id, label,
                  status: 'skipped',
                  reason: `Rule #${prevIdx + 1} already filled — fork path skipped (dep: prev_not_filled)`,
                });
                statuses[i] = 'skipped';
                continue;
              }
              break;
            case 'any_above_filled':
              if (!prevEnabled.some((_, pi) => statuses[rules.indexOf(prevEnabled[pi])] === 'filled')) {
                events.push({
                  tick: t + 1, price, previousPrice, ruleIndex: i, ruleId: rule.id, label,
                  status: 'blocked',
                  reason: `No rules above have filled yet (dep: any_above_filled)`,
                });
                if (seqMode === 'sequential') { firedThisTick = true; break; }
                continue;
              }
              break;
            case 'all_above_filled':
              if (!prevEnabled.every((_, pi) => statuses[rules.indexOf(prevEnabled[pi])] === 'filled')) {
                events.push({
                  tick: t + 1, price, previousPrice, ruleIndex: i, ruleId: rule.id, label,
                  status: 'blocked',
                  reason: `Not all rules above have filled (dep: all_above_filled)`,
                });
                if (seqMode === 'sequential') { firedThisTick = true; break; }
                continue;
              }
              break;
          }
        }
      }
      if (firedThisTick) break;

      // ── Sequential gating (default dep=none): prior must be filled ──
      if (seqMode === 'sequential' && dep === 'none' && i > 0) {
        const prior = rules[i - 1];
        if (prior.enabled && statuses[i - 1] !== 'filled') {
          events.push({
            tick: t + 1, price, previousPrice, ruleIndex: i, ruleId: rule.id, label,
            status: 'blocked',
            reason: `Sequential gate: Rule #${i} must fill first`,
          });
          break; // hard stop in sequential mode
        }
      }

      // ── Trigger evaluation ──
      const threshold = parseFloat(rule.value);
      let triggered = false;
      let triggerDetail = '';

      switch (rule.trigger) {
        case 'immediate':
          triggered = true;
          triggerDetail = `Immediate (no price condition)`;
          break;
        case 'price_above':
          if (!isNaN(threshold) && price >= threshold) {
            triggered = true;
            triggerDetail = `$${price.toFixed(4)} >= $${threshold} ✓`;
          } else {
            triggerDetail = `$${price.toFixed(4)} < $${threshold} ✗`;
          }
          break;
        case 'price_below':
          if (!isNaN(threshold) && price <= threshold) {
            triggered = true;
            triggerDetail = `$${price.toFixed(4)} <= $${threshold} ✓`;
          } else {
            triggerDetail = `$${price.toFixed(4)} > $${threshold} ✗`;
          }
          break;
      }

      if (triggered) {
        statuses[i] = 'filled';
        events.push({
          tick: t + 1, price, previousPrice, ruleIndex: i, ruleId: rule.id, label,
          status: 'filled',
          reason: `FIRED — ${triggerDetail} → ${rule.action.toUpperCase()} ${rule.amount_sol} SOL`,
        });
        firedThisTick = true;
        if (seqMode === 'sequential') break; // one per tick
      } else {
        events.push({
          tick: t + 1, price, previousPrice, ruleIndex: i, ruleId: rule.id, label,
          status: 'pending',
          reason: `Not triggered — ${triggerDetail}`,
        });
        if (seqMode === 'sequential') {
          // Still log downstream rules as blocked so the timeline shows the
          // full dependency chain instead of mysteriously vanishing after
          // the first pending rule.
          for (let k = i + 1; k < rules.length; k++) {
            const dr = rules[k];
            if (!dr.enabled || statuses[k] === 'filled') continue;
            const dLabel = dr.label || `Rule #${k + 1} (${dr.trigger} ${dr.value})`;
            events.push({
              tick: t + 1, price, previousPrice, ruleIndex: k, ruleId: dr.id, label: dLabel,
              status: 'blocked',
              reason: `Sequential gate: waiting on Rule #${i + 1} to fill first`,
            });
          }
          break; // blocked, stop evaluating
        }
      }
    }
  }

  const finalStatuses = rules.map((r, i) => ({
    ruleIndex: i,
    ruleId: r.id,
    label: r.label || `Rule #${i + 1}`,
    status: statuses[i],
  }));

  const filled = statuses.filter(s => s === 'filled').length;
  const summary = `${filled}/${rules.length} rules filled across ${ticks.length} ticks`;

  return { events, finalStatuses, summary };
}

/**
 * Generate a simple price scenario from parameters.
 * Each movement's `pct` is either a percentage (default) or a raw dollar
 * delta, controlled by `unit`. Percent is compounded from the prior segment's
 * endpoint (so "down 20% then up 9%" = $100 → $80 → $87.20, NOT $80 → $89).
 * Dollar is absolute (so "down $20 then up $9" = $100 → $80 → $89).
 */
export function generatePriceTicks(
  startPrice: number,
  movements: { direction: 'up' | 'down' | 'flat'; pct: number; ticks: number; unit?: 'percent' | 'dollar' }[],
): number[] {
  const prices: number[] = [startPrice];
  let current = startPrice;
  for (const m of movements) {
    const unit = m.unit ?? 'percent';
    let target: number;
    if (unit === 'dollar') {
      target = m.direction === 'up'
        ? current + m.pct
        : m.direction === 'down'
          ? current - m.pct
          : current;
    } else {
      target = m.direction === 'up'
        ? current * (1 + m.pct / 100)
        : m.direction === 'down'
          ? current * (1 - m.pct / 100)
          : current;
    }
    if (target < 0.0001) target = 0.0001; // clamp so we don't go negative in dollar mode
    const step = (target - current) / m.ticks;
    for (let i = 0; i < m.ticks; i++) {
      current += step;
      prices.push(Number(current.toFixed(6)));
    }
  }
  return prices;
}
