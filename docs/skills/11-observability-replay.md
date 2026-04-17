# 11 Observability and Replay

## Philosophy

Every decision the system makes must be reconstructable from logs alone.
If you can't replay it, you can't debug it. If you can't debug it, you can't trust it.

## Log Every Stage

| Stage | What to Log | Table |
|-------|------------|-------|
| Event receipt | Raw Helius event, timestamp, slot | `ooda_cycles` (observe) |
| Parse success/failure | Normalized event or parse error | `ooda_cycles` (observe) |
| Candle update | Bucket, OHLCV values, synthetic flag | `ooda_cycles` (orient) |
| Rule transition | Rule ID, trigger type, fired/skipped, reason | `ooda_cycles` (decide) |
| Execution intent | Token, side, amount, confidence, mode | `ooda_cycles` (act) |
| Quote result | Jupiter response, routes, price impact | `execution_attempts` |
| Sign result | Success/fail (never log the signed bytes) | `execution_attempts` |
| Send result | Signature, submit latency | `execution_attempts` |
| Landing result | Confirmed slot, fill amounts, actual slippage | `trade_journal` |
| Position update | Entry/exit, P&L, duration | `positions` |

## Structured Logging Format

All log entries follow a consistent shape:

```typescript
interface LogEntry {
  timestamp: string;       // ISO 8601
  level: 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  module: string;          // helius-stream, candle-engine, rule-engine, jupiter, etc.
  action: string;          // event_received, candle_updated, rule_fired, trade_submitted
  token_mint?: string;
  details: Record<string, unknown>;
  latency_ms?: number;
  cycle_id?: string;       // links to OODA cycle
}
```

## Replay System

### Purpose

Every live logic path should be testable against recorded events.
Replay enables:
- Post-incident analysis ("why did we buy at the top?")
- Rule tuning ("would this threshold have caught the dip?")
- Regression testing ("does the new candle engine produce the same output?")
- Paper trading validation ("did paper results match live results?")

### Replay Architecture

```
Recorded Events (ooda_cycles + trade_journal)
  │
  ├── Load events for time range + token
  │
  ├── Feed into CandleEngine.ingest() (offline mode)
  │
  ├── Feed candles into evaluateRules() with historical context
  │
  ├── Compare decisions against actual decisions
  │
  └── Output: replay report (matched/diverged decisions, hypothetical P&L)
```

### SequenceSimulator

The ops console includes `SequenceSimulator.tsx` for interactive replay:

- Define a price sequence (manual or from recorded data)
- Configure rules and thresholds
- Step through candle-by-candle
- See which rules fire, what intents are created
- Compare against actual outcomes

## Metrics to Track

### System Health

| Metric | Source | Alert Threshold |
|--------|--------|----------------|
| Helius stream uptime | heartbeat checks | <99.5% over 1h |
| Message processing latency | observe phase | >200ms p99 |
| Rule evaluation latency | decide phase | >50ms p99 |
| Trade execution latency | act phase | >3000ms p99 |
| Supabase write latency | state flushes | >500ms p99 |
| Error rate | incident_log | >5 per hour |

### Trading Performance

| Metric | Source | Frequency |
|--------|--------|-----------|
| Daily P&L | `trade_journal` | Real-time |
| Win rate by rule | `performance_metrics` | Daily rollup |
| Average hold duration | `trade_journal` | Daily rollup |
| Drawdown cascade level | Runtime state | Real-time |
| Slippage vs expected | `trade_journal` | Per-trade |

## Incident Response Integration

When an anomaly is detected:
1. Log to `incident_log` with full context
2. Capture wallet snapshot (`wallet_snapshots`)
3. Dump recent OODA cycles for the affected token
4. Alert operator via toast + browser notification
5. If severity is high: trigger kill switch

See [incident-response.md](../runbooks/incident-response.md) for full runbook.
