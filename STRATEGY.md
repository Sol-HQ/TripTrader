# STRATEGY.md — KnighTrader Trading Strategy

> Formal trading strategy document. Defines the OODA cycle, confidence model,
> position sizing, drawdown cascades, and kill switch logic.

---

## 1. Strategy Philosophy

KnighTrader operates as a **rule-driven trading system with AI advisory**. The system does not predict the future — it reacts to present conditions with pre-defined, tested responses.

**Core beliefs:**
- Markets are adversarial. Every trade has a counterparty who thinks you're wrong.
- Speed without accuracy is expensive. Accuracy without speed is a missed opportunity.
- The best trade is often no trade. Capital preservation beats alpha generation.
- Complexity is the enemy of reliability. Simple rules with tight risk controls outperform sophisticated models with loose controls.

---

## 2. OODA Trading Cycle

Every trading decision follows the OODA loop: **Observe → Orient → Decide → Act → Learn**.

```
┌─────────────────────────────────────────────────────┐
│                    OODA CYCLE                       │
│                                                     │
│  ┌──────────┐    ┌──────────┐    ┌──────────┐      │
│  │ OBSERVE  │───▶│  ORIENT  │───▶│  DECIDE  │      │
│  │          │    │          │    │          │      │
│  │ Helius   │    │ Candles  │    │ Rules    │      │
│  │ Jupiter  │    │ Context  │    │ Thresholds│     │
│  │ On-chain │    │ History  │    │ Risk caps │      │
│  └──────────┘    └──────────┘    └──────────┘      │
│       ▲                               │             │
│       │                               ▼             │
│  ┌──────────┐                   ┌──────────┐       │
│  │  LEARN   │◀──────────────────│   ACT    │       │
│  │          │                   │          │       │
│  │ Journal  │                   │ Jupiter  │       │
│  │ Metrics  │                   │ Sign     │       │
│  │ Adjust   │                   │ Submit   │       │
│  └──────────┘                   └──────────┘       │
└─────────────────────────────────────────────────────┘
```

### 2.1 OBSERVE — Signal Intake

**Sources** (priority order):
1. Helius Enhanced WebSocket — real-time transaction stream (primary)
2. Jupiter Price API v3 — spot price polling (secondary, 5-15s intervals)
3. On-chain state — wallet balances, token accounts (periodic)

**Rules:**
- Never fabricate trade events
- Drop ambiguous or malformed data silently
- Stamp every event with local receipt time + slot number
- Track stream health (connected/degraded/down)

### 2.2 ORIENT — Context Building

**Process:**
1. Normalize raw events into `NormalizedTradeEvent` shape
2. Feed events into the 1-second candle engine
3. Carry forward synthetic candles for empty seconds
4. Build rolling windows (30s, 60s, 5m, 15m, 1h)
5. Calculate derived metrics: momentum, volatility, volume ratio

**Context enrichment:**
- Current position state (open positions, unrealized P&L)
- Daily P&L running total
- Remaining daily loss budget
- Token tier and risk parameters
- Recent rule fire history (cooldown state)

### 2.3 DECIDE — Rule Evaluation

**Trigger families** (evaluated on every candle close):

| Trigger Type | Description | Threshold Unit |
|-------------|-------------|----------------|
| `price_above` | Spot price crosses above level | USD |
| `price_below` | Spot price drops below level | USD |
| `price_drop_pct` | Price drops N% over window | % |
| `price_rise_pct` | Price rises N% over window | % |
| `volume_surge` | Volume exceeds N× baseline | multiplier |
| `trailing_stop` | Price drops N% from recent high | % |
| `momentum` | N consecutive candles in direction | count |

**Mode ceiling:**
```
Effective mode = min(rule.mode, global.executionMode)

Global: observe  → all rules capped at observe (silent logging)
Global: alert    → rules can observe or alert (toasts + notifications)
Global: autopilot → rules can observe, alert, or auto-execute
```

**Decision filters** (all must pass before action):
- Cooldown not active for this rule
- Token is on the watchlist and tier-appropriate
- Position size within limits
- Daily loss budget not exhausted
- Kill switch not engaged
- Sufficient SOL reserve for fees

### 2.4 ACT — Execution

**Execution phases:**

| Phase | Mode | Behavior |
|-------|------|----------|
| Phase 1 | Observe | Log intent only. No notifications. |
| Phase 2 | Alert | Log + toast + browser notification. No trade. |
| Phase 3 | Paper | Simulate trade (record hypothetical P&L). |
| Phase 4 | Auto | Jupiter quote → build → sign → submit via server wallet. |

**Execution backends:**
- **Jupiter `/order` + `/execute`** — managed landing, all routers compete (default)
- **Helius Sender** — staked connections for priority submission (advanced)

**Post-execution:**
1. Record execution attempt in `execution_attempts`
2. Open position in `positions` table
3. Log to `trade_journal` with full decision context
4. Fire `onTradeExecuted` callback for UI refresh
5. Start position monitoring (stop-loss, take-profit, trailing stop)

### 2.5 LEARN — Post-Trade Analysis

After every trade (including paper trades):
1. Record outcome in `trade_journal` (entry, exit, P&L, reason, duration)
2. Update rule performance metrics (win rate, avg P&L, max drawdown)
3. Promote or demote memory tier entries based on outcome
4. Generate session summary at end of trading day

AI agents may analyze the journal to:
- Identify underperforming rules
- Suggest threshold adjustments
- Detect correlated losses
- Propose new rule candidates (always as INFERRED, never auto-applied)

---

## 3. Confidence Model

Every automated decision carries a confidence score (0-100):

| Range | Label | Action |
|-------|-------|--------|
| 90-100 | CERTAIN | Execute if mode allows |
| 70-89 | HIGH | Execute with standard size |
| 50-69 | MODERATE | Execute at 50% size, alert operator |
| 30-49 | LOW | Alert only, no execution |
| 0-29 | SPECULATIVE | Log only |

**Confidence inputs:**
- Rule clarity: threshold clearly crossed (not borderline) → +20
- Volume confirmation: volume above baseline → +15
- Trend alignment: momentum matches direction → +15
- Liquidity present: sufficient orderbook depth → +10
- No conflicting signals: other rules not contradicting → +10
- Historical success: rule has positive track record → +15
- Time-of-day: not during known low-liquidity periods → +15

---

## 4. Position Sizing

### Token Tiers

| Tier | Max Position (SOL) | Max Slippage (bps) | Min Liquidity | Examples |
|------|-------------------|-------------------|---------------|----------|
| A | `max_trade_size_sol` | 10-50 | $100k+ daily vol | SOL, USDC, JUP |
| B | `max_trade_size_sol × 0.5` | 50-200 | $10k+ daily vol | Mid-cap tokens |
| C | `max_trade_size_sol × 0.25` | 200-500 | $1k+ daily vol | Small-cap, new listings |

### Size scaling by confidence:

```
actual_size = tier_max × confidence_multiplier

confidence >= 90: multiplier = 1.0
confidence >= 70: multiplier = 0.75
confidence >= 50: multiplier = 0.5
confidence < 50:  no execution
```

### Maximum exposure:
- No single token > 30% of trading wallet
- No single trade > `max_trade_size_sol` setting
- Total open positions ≤ `max_open_positions` setting
- Always maintain `min_sol_reserve` for fees and recovery

---

## 5. Drawdown Cascade

Progressive risk reduction as losses accumulate:

| Daily Loss | Action |
|-----------|--------|
| 0-2% | Normal operation |
| 2-5% | Reduce position sizes by 50% |
| 5-8% | Alert-only mode (no auto-execution) |
| 8-10% | Observe-only mode (no alerts) |
| >10% | **KILL SWITCH** — halt all activity |

**Implementation:**
- Daily P&L tracked in `trade_journal` (UTC day boundary)
- Cascade level checked before every execution decision
- Only the operator can reset the cascade (requires PIN auth)
- Kill switch state persisted in `bot_settings` (survives restart)

---

## 6. Kill Switch

The kill switch is a hard stop that halts all automated trading activity.

**Triggers:**
- Daily loss exceeds 10% of trading wallet
- Three consecutive losing trades
- Helius stream down for >5 minutes during active positions
- Jupiter API returning errors on >3 consecutive attempts
- Wallet balance drops below `min_sol_reserve × 2`
- Manual operator activation

**Kill switch behavior:**
1. Cancel all pending execution intents
2. Set global mode to `observe`
3. Set `kill_switch_active = true` in `bot_settings`
4. Log incident with full context
5. Send alert via all configured channels (toast, browser, Telegram)
6. Continue observing (for post-mortem data collection)

**Recovery:**
- Operator reviews incident log
- Operator explicitly deactivates kill switch (PIN-authenticated)
- System performs health check (Helius, Jupiter, Supabase all green)
- Resumption starts in `alert` mode, not `autopilot`

---

## 7. DCA (Dollar Cost Averaging)

When enabled, DCA runs as a separate loop alongside rule-based trading:

- Fixed interval (`dca_interval_ms`, default 60s)
- Fixed amount (`dca_amount_sol`, default 0.01 SOL)
- Only executes for tokens on watchlist with `auto_trade_allowed = true`
- Respects all risk controls (daily loss, kill switch, SOL reserve)
- Each DCA execution logged as `intent_reason: 'dca'` in trade journal

---

## 8. Multi-Strategy Slots

The AutopilotPanel supports up to 5 concurrent strategy slots:

| Slot | Purpose | Example |
|------|---------|---------|
| 1 | Momentum | Buy on 5% rise, sell on trailing 3% stop |
| 2 | Mean reversion | Buy on -8% drop, sell on +4% recovery |
| 3 | DCA | Fixed interval accumulation |
| 4 | Breakout | Volume surge + price above resistance |
| 5 | Custom | User-defined compound rules |

Each slot operates independently with its own:
- Entry/exit rules
- Position sizing
- Cooldown timers
- Performance tracking

Cross-slot constraints:
- Total exposure across all slots ≤ trading wallet value
- If one slot triggers kill switch, ALL slots pause
- Conflicting signals (buy + sell same token) → alert, no execution

---

## Version

| Field | Value |
|-------|-------|
| Strategy version | 1.0.0 |
| Created | 2026-04-15 |
| Author | I.o. + Claude Opus 4.6 |
| Depends on | SOUL.md, AGENTS.md |
