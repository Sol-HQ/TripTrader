# Operational Limits & Safety Guardrails

> Last updated: session research, sourced from official docs.
> All limits are hardcoded in `services/trading-bot/src/rate-limits/plans.ts`.

---

## Helius (Developer Plan — $49/mo)

| Resource | Limit |
|----------|-------|
| Monthly credits | 10,000,000 |
| Standard RPC RPS | 50 |
| DAS + Enhanced API RPS | 10 |
| sendTransaction RPS | 5 |
| WSS connections | 25 |
| Enhanced WSS (transactionSubscribe) | YES |
| WSS cost | 2 credits per 0.1 MB streamed |
| Webhooks | 5 endpoints |
| Webhook cost | 1 credit per event |

**Safe operating rules:**
- WebSocket is passive (no per-message cost beyond bandwidth credits)
- Don't open/close connections rapidly — reuse a single connection
- Batch DAS calls when possible (getAssetBatch)
- Health-check interval: ≥60s (1 credit each)
- Budget projection: idle bot uses ~44 credits/month on health checks alone

---

## Birdeye Data Services (Standard Free — $0/mo)

| Resource | Limit |
|----------|-------|
| Monthly compute units | 30,000 |
| RPS | 1 |
| RPM | 60 |
| Wallet API RPM | 30 (hard limit) |
| WebSockets | NO |
| Endpoints | 3 only: Token Overview, OHLCV, Price |

**Safe operating rules:**
- 1 RPS is the hard ceiling — token-bucket enforced
- Polling OHLCV at 30s = 2,880 calls/day = ~5,760 CU/day = ~173k CU/month → **EXCEEDS 30k budget on free plan**
- Safe polling: ≥60s for 1 token, ≥120s for 2+ tokens on free plan
- Or upgrade to Lite ($39/mo) for 1.5M CU and 15 RPS
- Budget formula: `(3600/pollIntervalSec) * 2CU * 24h * 30d * numTokens`

**Endpoint CU costs (approximate):**
- Token Overview: ~2 CU
- OHLCV (1 timeframe): ~2 CU
- Price: ~1 CU

---

## Jupiter Developer Platform (Free — $0/mo)

| Plan | Price | RPS | RPM |
|------|-------|-----|-----|
| Keyless (no API key) | $0 | 0.5 | 30 |
| **Free (with API key)** | **$0** | **1** | **60** |
| Developer | $49/mo | 10 | 600 |
| Launch | $249/mo | 50 | 3,000 |
| Pro | $499/mo | 150 | 9,000 |

**Safe operating rules:**
- Price V3 caches for 15s — polling faster than 15s wastes RPS
- Free tier = 1 RPS, shared across ALL endpoints (quote, price, swap, token)
- Always send `x-api-key` header — keyless is 0.5 RPS, free-with-key is 1 RPS
- No monthly credit system — purely RPS-based
- All traffic tracked on https://developers.jup.ag/portal for analytics

**Jupiter APIs available:**
- Swap API — instant token swaps, quote + swap transaction building
- Price API V3 — real-time token prices (15s cache)
- Token API — token list, metadata, new/all tokens
- Trigger API V2 — limit orders, TP/SL (OCO), conditional chains (OTOCO), off-chain private orders
- Recurring API — DCA and value-averaging strategies
- Portfolio API — wallet portfolio tracking
- Perpetuals API — leveraged trading

---

## Supabase (Free Plan — $0/mo)

| Resource | Limit |
|----------|-------|
| Database size | 500 MB |
| Storage | 1 GB |
| Egress | 5 GB/mo |
| Edge Function invocations | 500,000/mo |
| Edge Function max duration | 150s |
| Edge Function memory | 256 MB |
| Realtime connections | 200 |
| Auth MAU | 50,000 |
| Active projects | 2 |
| Inactivity pause | 7 days without activity |
| API requests | Unlimited (REST/GraphQL) |

**Safe operating rules:**
- **Inactivity pause**: Project pauses after 7 days without API calls — bot must send at least 1 request/week
- Candle flush every 60s is safe — 43,200 inserts/month (well within free limits)
- Purge old data on startup (retention_hours) to stay under 500 MB
- Don't use Edge Functions for the bot (run locally instead)
- REST API has no per-request limit but respect secondary limits (~500 req/s burst)

---

## GitHub API (Authenticated PAT)

| Resource | Limit |
|----------|-------|
| REST requests/hour | 5,000 |
| GraphQL points/hour | 5,000 |
| Search requests/min | 30 |
| Secondary RPM (REST) | 900 points/min |
| GITHUB_TOKEN (Actions) | 1,000 req/hr per repo |

**Safe operating rules:**
- Only relevant if bot interacts with GitHub (CI, webhooks, etc.)
- Not used in hot loop — MCP/agent interactions only
- 5,000/hr = ~83/min, plenty for any agent workflow

---

## Bot Safety Defaults

| Setting | Default | Why |
|---------|---------|-----|
| execution_mode | `observe` | Never trade without explicit opt-in |
| dry_run | `true` | Double safety — even in `auto` mode, simulate first |
| max_trade_size_sol | `0.1` | Hard cap per trade — can't yolo |
| slippage_bps | `50` | 0.5% — reasonable for liquid pairs |
| credit_warn_threshold | `0.75` | Console warning at 75% of monthly budget |
| credit_stop_threshold | `0.95` | Stop API calls at 95% — never blow budget |
| birdeye_ohlcv_poll_ms | `30000` | 30s — safe for free plan if single token |
| jupiter_price_poll_ms | `15000` | 15s — matches Jupiter cache TTL |
| helius_health_poll_ms | `60000` | 60s — low cost health check |

---

## Cost Projections (Idle Bot, 1 Token)

| Service | Monthly Usage | Budget | % Used |
|---------|---------------|--------|--------|
| Helius | ~44 credits (health checks) | 10M | 0.000% |
| Birdeye (30s poll) | ~172,800 CU | 30,000 | **576%** ← OVER |
| Birdeye (60s poll) | ~86,400 CU | 30,000 | **288%** ← OVER |
| Birdeye (120s poll) | ~43,200 CU | 30,000 | **144%** ← OVER |
| Birdeye (300s poll) | ~17,280 CU | 30,000 | 58% ← safe |
| Jupiter | 0 credits (free) | N/A | 0% |
| Supabase | ~43,200 inserts | unlimited REST | 0% |

**Recommendation**: On free Birdeye plan, poll OHLCV at ≥5 minutes per token.
Upgrade to Lite ($39/mo) for comfortable 30s polling at 15 RPS.
