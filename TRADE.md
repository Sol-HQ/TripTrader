# TRADE.md — KnighTrader Execution Rules

> Venue-specific execution rules, token tier policies, and guardrails.
> This document governs HOW trades are executed after the DECIDE phase.

---

## 1. Execution Flow

```
Rule fires → Intent created → Pre-flight checks → Quote → Build → Sign → Submit → Confirm
```

### Pre-flight Checklist (all must pass)

1. Kill switch is NOT active
2. Global execution mode permits this action
3. Token is on watchlist with correct tier
4. Position size within tier limits
5. Slippage within tier limits
6. Daily loss budget not exhausted
7. SOL reserve sufficient for fees + rent
8. Cooldown period elapsed since last trade on this token
9. No conflicting open position (unless closing)
10. Wallet balance confirms available funds

---

## 2. Token Tier Decision Table

| Condition | Tier A | Tier B | Tier C |
|-----------|--------|--------|--------|
| Auto-trade eligible | Yes (if enabled) | Yes (if enabled) | Manual only |
| Max single trade | `max_trade_size_sol` | `× 0.5` | `× 0.25` |
| Slippage tolerance | 10-50 bps | 50-200 bps | 200-500 bps |
| Min daily volume | $100k | $10k | $1k |
| Cooldown (buy) | `buy_cooldown_ms` | `× 2` | `× 4` |
| Cooldown (sell) | `sell_cooldown_ms` | `× 1.5` | `× 3` |
| DCA allowed | Yes | Yes | No |
| Paper trade allowed | Yes | Yes | Yes |
| Observation only | Yes | Yes | Yes |

---

## 3. Jupiter Integration Rules

### Quote Phase (`GET /order`)

- Always include `taker` for executable quotes
- Use RTSE (auto-optimal slippage) unless tier requires override
- Set `slippageBps` explicitly for Tier B and C tokens
- Never set `excludeRouters` unless debugging — let all routers compete
- Timeout: 10 seconds (AbortSignal)

### Execution Phase (`POST /execute`)

- Always send `requestId` from the `/order` response
- Include `signedTransaction` as base64
- Include `lastValidBlockHeight` for expiry safety
- Log full response including `swapEvents`, `slot`, `signature`

### Fallback: Build Phase (`GET /build`)

- Only use `/build` when custom transaction modification is needed
- Returns raw instructions (Metis router only)
- Requires self-managed submission (via Helius Sender or direct RPC)

---

## 4. Execution Backend Selection

| Backend | When to Use | Pros | Cons |
|---------|------------|------|------|
| Jupiter `/execute` | Default for all trades | Managed landing, all routers, optimized fees | Platform fee |
| Helius Sender | Priority execution | Staked connections, lower latency | Requires API key, no router competition |
| Direct RPC | Never (emergency only) | Full control | No landing optimization, high fail rate |

Selection is controlled by `execution_backend` setting in `bot_settings`.

---

## 5. Transaction Signing

### Server-Side (Trading Bot / API Routes)

```
1. Load keypair from TRADING_WALLET_PRIVATE_KEY (env var)
2. Deserialize transaction from base64
3. Sign with trading keypair
4. Submit via selected backend
5. Log signature and slot
```

- Keypair is loaded ONCE on startup, cached in memory
- Never serialized, logged, or sent to any external service
- If keypair load fails, bot refuses to start

### Browser-Side (Jupiter Widget)

- Jupiter widget handles wallet connection (Phantom/Backpack)
- Passthrough mode: our app controls wallet state, Jupiter uses it
- No private key on server — user signs in browser
- Only available for manual trades, never autopilot

---

## 6. Post-Execution Reconciliation

After every submitted transaction:

1. Wait for confirmation (default: `confirmed` commitment)
2. Verify actual fill amounts against expected amounts
3. Calculate actual slippage: `(expected - actual) / expected × 10000` bps
4. If actual slippage > tier limit × 1.5: log warning, increment anomaly counter
5. If 3+ anomalies in 1 hour: suspend auto-execution for that token
6. Update `positions` table with actual entry price and amounts
7. Write to `trade_journal` with full execution context

---

## 7. Error Handling

| Error | Action |
|-------|--------|
| Jupiter 429 (rate limit) | Back off, retry after rate limiter refill |
| Jupiter quote empty | Log, skip this cycle, try next tick |
| Transaction simulation fail | Log error, do NOT submit, alert operator |
| Insufficient balance | Cancel intent, alert operator, check for theft |
| Blockhash expired | Re-quote with fresh blockhash, retry once |
| Network timeout | Log, skip, continue observing |
| Unknown error | Log full context, halt auto-execution for token |

### Retry Policy

- Maximum 2 retries per execution intent
- Exponential backoff: 1s, 3s
- Never retry with the same blockhash
- If all retries fail: log as `failed`, alert operator

---

## 8. Guardrails Summary

```
┌─────────────────────────────────────────────┐
│              EXECUTION GUARDRAILS           │
├─────────────────────────────────────────────┤
│ ✓ Kill switch check                         │
│ ✓ Daily loss budget check                   │
│ ✓ Token tier validation                     │
│ ✓ Position size cap                         │
│ ✓ Slippage cap by tier                      │
│ ✓ SOL reserve floor                         │
│ ✓ Cooldown enforcement                      │
│ ✓ Max open positions cap                    │
│ ✓ Wallet balance confirmation               │
│ ✓ Post-fill reconciliation                  │
│ ✓ Anomaly detection + auto-suspend          │
│ ✓ Full audit trail in trade_journal         │
└─────────────────────────────────────────────┘
```

---

## Version

| Field | Value |
|-------|-------|
| TRADE version | 1.0.0 |
| Created | 2026-04-15 |
| Author | I.o. + Claude Opus 4.6 |
| Depends on | STRATEGY.md, SOUL.md |
