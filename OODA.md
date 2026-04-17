# OODA.md — KnighTrader OODA Loop Formalization

> Defines the Observe-Orient-Decide-Act-Learn cycle as implemented in code.
> Maps each OODA phase to specific modules, tables, and data flows.

---

## Loop Timing

| Phase | Module | Latency Budget | Frequency |
|-------|--------|---------------|-----------|
| OBSERVE | `ingest/helius-stream.ts`, `market/price-poller.ts` | <100ms | Continuous (stream) / 5-15s (poll) |
| ORIENT | `market/candle-engine.ts` | <10ms | Per trade event |
| DECIDE | `rules/engine.ts`, `lib/ruleEvaluator.ts` | <5ms | Per candle close |
| ACT | `execution/jupiter.ts`, `/api/trade/execute` | <2000ms | Per decision |
| LEARN | `state/supabase.ts`, trade journal | Async | Post-execution |

**Total hot-path budget: <2200ms** from signal to submission.

---

## Phase 1: OBSERVE

### Data Sources

```
Helius Enhanced WSS ──────────┐
  transactionSubscribe        │
  accountSubscribe            ├──▶ NormalizedTradeEvent
  reconnect + backoff         │
                              │
Jupiter Price API v3 ─────────┘
  /price/v3?ids=...
  5s (fast mode) / 15s (normal)
  Dual-bucket: keyed + keyless
```

### Observation Record (logged to `ooda_cycles`)

```json
{
  "phase": "observe",
  "source": "helius_wss | jupiter_poll",
  "token_mint": "So11111111111111111111111111111111111111112",
  "price": 142.35,
  "volume_base": 1.5,
  "slot": 298000000,
  "stream_health": "healthy",
  "latency_ms": 45,
  "timestamp": "2026-04-15T10:30:00.000Z"
}
```

### Health Monitoring

| Metric | Healthy | Degraded | Down |
|--------|---------|----------|------|
| Helius WSS | Connected, heartbeat <45s | Heartbeat >45s | Disconnected |
| Jupiter API | 200 OK, <2s response | 429 rate-limited | 5xx or timeout |
| Price freshness | <30s old | 30-60s old | >60s old |

---

## Phase 2: ORIENT

### Candle Construction

```
NormalizedTradeEvent
  │
  ▼
CandleEngine.ingest()
  │
  ├── Existing bucket? → Update (high/low/close/volume/count)
  │
  └── New bucket? → Create candle, evict old (ring buffer: 3600 max)
```

### Context Assembly

For each token being evaluated, the ORIENT phase assembles:

```typescript
interface OrientContext {
  // Market state
  currentPrice: number;
  previousPrice: number;
  tickHigh: number;          // highest in current evaluation window
  tickLow: number;           // lowest in current evaluation window
  recentCandles: Candle1s[]; // last 30 candles

  // Position state
  openPositions: Position[];
  unrealizedPnl: number;

  // Risk state
  dailyPnl: number;
  dailyLossBudgetRemaining: number;
  cascadeLevel: number;      // 0=normal, 1=reduced, 2=alert-only, 3=observe, 4=killed

  // Rule state
  lastFiredTimes: Map<string, number>;  // rule cooldown tracking
  refPrices: Map<string, number>;       // reference prices for pct triggers

  // System state
  streamHealth: StreamHealth;
  killSwitchActive: boolean;
  executionMode: string;     // observe | alert | autopilot
}
```

---

## Phase 3: DECIDE

### Rule Evaluation Pipeline

```
For each enabled rule:
  │
  ├── Cooldown check ── SKIP if within cooldown window
  │
  ├── Trigger evaluation ── price_above / price_below / pct / volume / trailing
  │
  ├── Wick detection ── check tickHigh/tickLow for brief threshold crosses
  │
  ├── Mode ceiling ── effective_mode = min(rule.mode, global.mode)
  │
  ├── Confidence scoring ── 0-100 based on signal clarity
  │
  └── Decision output:
       ├── SKIP (not triggered)
       ├── OBSERVE (log silently)
       ├── ALERT (toast + notification)
       └── EXECUTE (create ExecutionIntent)
```

### Decision Record (logged to `ooda_cycles`)

```json
{
  "phase": "decide",
  "rule_id": "uuid",
  "token_mint": "So111...",
  "trigger_type": "price_drop_pct",
  "triggered": true,
  "effective_mode": "alert",
  "confidence": 72,
  "detail": "Price dropped 5.2% over 30s (threshold: -5%)",
  "action": "alert",
  "blocked_by": null,
  "timestamp": "2026-04-15T10:30:00.050Z"
}
```

---

## Phase 4: ACT

### Execution Pipeline

```
ExecutionIntent
  │
  ├── Pre-flight checks (10 guardrails)
  │
  ├── Phase routing:
  │    ├── observe → log only
  │    ├── alert → toast + browser notification
  │    ├── paper → simulate execution, record hypothetical P&L
  │    └── auto → Jupiter quote → sign → submit
  │
  ├── Post-execution:
  │    ├── Record in execution_attempts
  │    ├── Open/close position
  │    ├── Write trade_journal entry
  │    └── Fire UI refresh callback
  │
  └── Error handling:
       ├── Retry (max 2, exponential backoff)
       ├── Alert operator on failure
       └── Suspend token on repeated failures
```

### Execution Record (logged to `ooda_cycles`)

```json
{
  "phase": "act",
  "execution_id": "uuid",
  "token_mint": "So111...",
  "side": "buy",
  "amount_sol": 0.1,
  "backend": "jupiter",
  "status": "success",
  "signature": "5xK7z...",
  "fill_price": 142.30,
  "slippage_bps": 8,
  "latency_ms": 1450,
  "timestamp": "2026-04-15T10:30:01.500Z"
}
```

---

## Phase 5: LEARN

### Post-Trade Learning

```
Trade outcome
  │
  ├── Update trade_journal with exit data
  │
  ├── Calculate metrics:
  │    ├── Win rate per rule
  │    ├── Average P&L per trigger type
  │    ├── Sharpe ratio (rolling 30 days)
  │    ├── Max drawdown per token
  │    └── Average hold duration
  │
  ├── Memory tier updates:
  │    ├── Successful pattern → promote INFERRED to LEARNED
  │    ├── Repeated success → promote LEARNED to KNOWN
  │    └── Failed hypothesis → demote or archive
  │
  └── Session summary (end of day):
       ├── Total trades, win/loss, net P&L
       ├── Best/worst performing rules
       ├── Anomalies detected
       └── Stored in agent_context as 'session_summary'
```

### Learning Record (logged to `ooda_cycles`)

```json
{
  "phase": "learn",
  "trade_id": "uuid",
  "token_mint": "So111...",
  "entry_price": 142.30,
  "exit_price": 145.10,
  "pnl_pct": 1.97,
  "pnl_sol": 0.00197,
  "hold_duration_s": 340,
  "rule_id": "uuid",
  "rule_win_rate": 0.65,
  "memory_actions": ["promoted inferred:xyz to learned"],
  "timestamp": "2026-04-15T10:35:40.000Z"
}
```

---

## OODA State Machine

```
                    ┌─────────┐
              ┌────▶│ OBSERVE │◀────────────────────┐
              │     └────┬────┘                      │
              │          │ new data                   │
              │          ▼                            │
              │     ┌─────────┐                      │
              │     │ ORIENT  │                      │
              │     └────┬────┘                      │
              │          │ context ready             │
              │          ▼                            │
              │     ┌─────────┐                      │
              │     │ DECIDE  │──── no trigger ──────┘
              │     └────┬────┘
              │          │ triggered
              │          ▼
              │     ┌─────────┐
              │     │   ACT   │
              │     └────┬────┘
              │          │ completed
              │          ▼
              │     ┌─────────┐
              └─────│  LEARN  │
                    └─────────┘
```

---

## Version

| Field | Value |
|-------|-------|
| OODA version | 1.0.0 |
| Created | 2026-04-15 |
| Author | I.o. + Claude Opus 4.6 |
| Depends on | STRATEGY.md, SOUL.md |
