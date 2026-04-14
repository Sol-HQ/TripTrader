import type { Candle1s, AlertEvent } from '../types.js';
import { logAlert } from '../state/supabase.js';

interface RuleConfig {
  id: string;
  tokenMint: string;
  mode: 'observe' | 'alert' | 'auto';
  triggerType: string;
  threshold: string;
  cooldownMs: number;
}

/**
 * Tracks last-fired time per rule to enforce cooldowns.
 */
const lastFired = new Map<string, number>();

/**
 * Evaluate all rules against current candle state.
 * Phase 1: supports 'price_drop_pct' trigger only.
 * Returns alerts generated (if any).
 */
export async function evaluateRules(
  rules: RuleConfig[],
  getRecentCandles: (mint: string, count: number) => Candle1s[],
): Promise<AlertEvent[]> {
  const now = Date.now();
  const alerts: AlertEvent[] = [];

  for (const rule of rules) {
    // Cooldown check
    const lastTime = lastFired.get(rule.id) ?? 0;
    if (now - lastTime < rule.cooldownMs) continue;

    const candles = getRecentCandles(rule.tokenMint, 30);
    if (candles.length < 2) continue;

    let triggered = false;
    let message = '';

    switch (rule.triggerType) {
      case 'price_above': {
        const threshold = Number(rule.threshold);
        if (Number.isNaN(threshold)) break;

        const newest = candles[candles.length - 1];
        if (newest.close >= threshold) {
          triggered = true;
          message = `Price ${newest.close.toFixed(6)} >= ${threshold} (price_above threshold)`;
        }
        break;
      }

      case 'price_below': {
        const threshold = Number(rule.threshold);
        if (Number.isNaN(threshold)) break;

        const newest = candles[candles.length - 1];
        if (newest.close > 0 && newest.close <= threshold) {
          triggered = true;
          message = `Price ${newest.close.toFixed(6)} <= ${threshold} (price_below threshold)`;
        }
        break;
      }

      case 'price_drop_pct': {
        const thresholdPct = Number(rule.threshold);
        if (Number.isNaN(thresholdPct)) break;

        const oldest = candles[0];
        const newest = candles[candles.length - 1];
        if (oldest.close === 0) break;

        const changePct = ((newest.close - oldest.close) / oldest.close) * 100;

        if (changePct <= -thresholdPct) {
          triggered = true;
          message = `Price dropped ${changePct.toFixed(2)}% over ${candles.length}s (threshold: -${thresholdPct}%)`;
        }
        break;
      }

      case 'price_rise_pct': {
        const thresholdPct = Number(rule.threshold);
        if (Number.isNaN(thresholdPct)) break;

        const oldest = candles[0];
        const newest = candles[candles.length - 1];
        if (oldest.close === 0) break;

        const changePct = ((newest.close - oldest.close) / oldest.close) * 100;

        if (changePct >= thresholdPct) {
          triggered = true;
          message = `Price rose ${changePct.toFixed(2)}% over ${candles.length}s (threshold: +${thresholdPct}%)`;
        }
        break;
      }

      case 'volume_surge': {
        const multiplier = Number(rule.threshold);
        if (Number.isNaN(multiplier) || candles.length < 10) break;

        // Compare last candle volume to average of prior candles
        const prior = candles.slice(0, -1);
        const avgVolume = prior.reduce((s, c) => s + c.volumeBase, 0) / prior.length;
        const lastCandle = candles[candles.length - 1];

        if (avgVolume > 0 && lastCandle.volumeBase >= avgVolume * multiplier) {
          triggered = true;
          message = `Volume surge: ${lastCandle.volumeBase.toFixed(4)} vs avg ${avgVolume.toFixed(4)} (${multiplier}x threshold)`;
        }
        break;
      }

      default:
        // Unknown trigger type — skip, don't crash
        break;
    }

    if (triggered) {
      lastFired.set(rule.id, now);

      const alert: AlertEvent = {
        tokenMint: rule.tokenMint,
        ruleId: rule.id,
        triggerType: rule.triggerType,
        message,
        candleSnapshot: candles[candles.length - 1] ?? null,
        timestamp: now,
      };

      alerts.push(alert);

      // Log to console
      const modeTag = rule.mode === 'auto' ? 'AUTO' : rule.mode === 'alert' ? 'ALERT' : 'OBSERVE';
      console.log(`[rule-engine] [${modeTag}] ${message}`);

      // Persist to Supabase
      if (rule.mode === 'alert' || rule.mode === 'auto') {
        await logAlert(alert);
      }
    }
  }

  return alerts;
}
