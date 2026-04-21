# KnighTrader — COMPLETE STACK INVENTORY

> **Note 2026-04-21:** This inventory is still the most complete route/timer/
> dependency map in the repo, but portions pre-date the v2 architecture flip
> (TEO is now the primary trader · see [`docs/ARCHITECTURE-V2.md`](docs/ARCHITECTURE-V2.md)).
> For the canonical single-source-of-truth on wallets · APIs · routes · sequences,
> see [`docs/MASTER-CONFIG.md`](docs/MASTER-CONFIG.md). Newer routes added in
> Session 5 (alerts push, tokens/resolve, watchlist POST/DELETE, clock/solana-time,
> agent/teo/* proxies) are not yet reflected in the inventory tables below —
> cross-check with [`docs/CONFIG-MAP.md`](docs/CONFIG-MAP.md) (auto-generated).
>
> **Single source of truth** for every route, dependency, timer, sync, trigger, refresh, MCP server, tool, and external service.
> Updated: Session audit — every file read, every interval tracked, every gap identified.

---

## 1. ARCHITECTURE AT A GLANCE

```
┌─ OPS-CONSOLE (Next.js 15.3.9 · :3100) ─────────────────────┐
│  UI:  13 components · 8 lib modules · 1 type barrel          │
│  API: 12 routes (REST + SSE) · 3 wallets (hot/fund/cold)    │
│  AI:  7 LLM providers (hot-swap via settings)                │
│  DB:  Supabase (11 tables, 7 migrations)                     │
└──────────────────┬───────────────────────────────────────────┘
                   │
    ┌──────────────┼──────────────────────┐
    ▼              ▼                      ▼
┌─ TRADING-BOT ─┐ ┌─ AGENT-GATEWAY ─┐  ┌─ CLOUD SERVICES ──┐
│ Helius WS      │ │ Express :4400   │  │ Supabase (PG+RLS) │
│ 1s candles     │ │ System + Code   │  │ Helius (RPC+WS)   │
│ Rule engine    │ │ Ollama backend  │  │ Jupiter (Swap+$)   │
│ Jupiter exec   │ │                 │  │ Vercel (CDN)       │
└────────────────┘ └─────────────────┘  │ Groq/GitHub/etc.  │
                                        └───────────────────┘
```

---

## 2. API ROUTES — Complete Map

| Route | Method(s) | Auth | Purpose | Source |
|-------|-----------|------|---------|--------|
| `/api/agent/chat` | GET / POST / PUT | None (GET), None (POST), None (PUT) | Provider status / AI chat / hot-swap config | `app/api/agent/chat/route.ts` |
| `/api/chart/spot` | GET | None | Jupiter spot price check (single req/res) | `app/api/chart/spot/route.ts` |
| `/api/chart/stream` | GET (SSE) | None | Jupiter price SSE stream (5s normal / 1s fast) | `app/api/chart/stream/route.ts` |
| `/api/jupiter/quote` | GET | None | Jupiter V2 swap quote (quote-only, no taker) | `app/api/jupiter/quote/route.ts` |
| `/api/positions` | GET | None | Open/closed positions with P&L | `app/api/positions/route.ts` |
| `/api/rules` | GET / POST / PATCH / DELETE | None | CRUD strategy rules | `app/api/rules/route.ts` |
| `/api/settings` | GET / PATCH | PATCH: Bearer PIN | Read/update bot_settings KV store | `app/api/settings/route.ts` |
| `/api/trade/execute` | POST | Bearer PIN | Execute trade intent via Jupiter V2 | `app/api/trade/execute/route.ts` |
| `/api/wallet/balances` | GET | None | Multi-wallet SOL + token balances + blockhash | `app/api/wallet/balances/route.ts` |
| `/api/wallet/send` | POST | Bearer PIN | Internal-only wallet transfer | `app/api/wallet/send/route.ts` |
| `/api/wallet/transfer` | POST | Bearer PIN | Transfer SOL (internal + devnet external) | `app/api/wallet/transfer/route.ts` |
| `/api/watchlist` | GET | None | List watched tokens from Supabase | `app/api/watchlist/route.ts` |

### Auth Status

| Method | Protected? | Notes |
|--------|-----------|-------|
| All GET routes | ❌ No auth | Read-only data — acceptable for single-operator |
| `/api/settings` PATCH | ✅ `requireAuth()` | Timing-safe PIN comparison |
| `/api/trade/execute` POST | ✅ `requireAuth()` | Gated — signs transactions |
| `/api/wallet/transfer` POST | ✅ `requireAuth()` | Gated — moves SOL |
| `/api/wallet/send` POST | ✅ `requireAuth()` | Gated — moves SOL |
| `/api/agent/chat` PUT | ⚠️ **No auth** | Hot-swaps AI provider (mutation) |
| `/api/rules` POST/PATCH/DELETE | ⚠️ **No auth** | Creates/modifies trading rules |

---

## 3. COMPONENTS — 13 Files

| Component | File | Purpose | Key Behaviors |
|-----------|------|---------|---------------|
| `AgentChat` | `components/AgentChat.tsx` | AI chat with 7 providers | Provider selector, dev mode PIN gate, headless gateway |
| `AutopilotPanel` | `components/AutopilotPanel.tsx` | Strategy slots (5 max), rules, ladder, DCA | Armed/locked state machine, bot log viewer |
| `EmbedChart` | `components/EmbedChart.tsx` | Birdeye/GeckoTerminal chart iframe | Provider toggle, timeframe mapping |
| `EventLog` | `components/EventLog.tsx` | System event log stream | Auto-scroll, source-color coding |
| `JupiterTerminal` | `components/JupiterTerminal.tsx` | Jupiter swap widget (Plugin v1 CDN) | Wallet passthrough, browser wallet adapter sync |
| `PositionsPanel` | `components/PositionsPanel.tsx` | Open/closed positions with live P&L | Real-time price overlay from SSE |
| `RuleBuilder` | `components/RuleBuilder.tsx` | Create/edit/toggle/delete trading rules | Armed strategy display, trigger types |
| `SettingsPanel` | `components/SettingsPanel.tsx` | Runtime config dashboard | 25+ settings, risk profile, DCA config |
| `SitePinGate` | `components/SitePinGate.tsx` | PIN-locked entry screen | Session storage, 5-min idle timeout |
| `ToastContainer` | `components/ToastContainer.tsx` | In-UI toast notifications | Auto-dismiss 6s, subscribe pattern |
| `UserAlertsPanel` | `components/UserAlertsPanel.tsx` | Personal price alerts (create/manage/history) | Quick-create form, alert mode rules |
| `WalletPanel` | `components/WalletPanel.tsx` | Multi-wallet dashboard + transfers | 30s polling, portfolio total, network pill |
| `WalletProviderWrapper` | `components/WalletProviderWrapper.tsx` | Solana wallet adapter context | Devnet/mainnet endpoint, auto-register |

---

## 4. LIB MODULES — 8 Files

| Module | File | Purpose | Exports |
|--------|------|---------|---------|
| `api-auth` | `lib/api-auth.ts` | Server-side auth (timing-safe PIN) | `requireAuth()` |
| `auth-headers` | `lib/auth-headers.ts` | Client-side Bearer token | `authHeaders()` |
| `ruleEvaluator` | `lib/ruleEvaluator.ts` | Client-side rule evaluation engine | `evaluateRules()`, `evaluateLadder()`, `evaluateStrategyRules()` |
| `supabase` | `lib/supabase.ts` | Client Supabase (anon key) | `supabase` |
| `supabase-admin` | `lib/supabase-admin.ts` | Server Supabase (service key) | `supabaseAdmin` |
| `toast` | `lib/toast.ts` | Toast + browser notification system | `showToast()`, `subscribeToasts()`, `dismissToast()`, `requestNotificationPermission()` |
| `tokens` | `lib/tokens.ts` | Unified token registry (7 tokens) | `KNOWN_TOKENS`, `findToken()`, `findTokenBySymbol()`, `shortMint()`, `SOL_MINT` |
| `wallet-manager` | `lib/wallet-manager.ts` | Server-side wallet management | `getTradingKeypair()`, `getConnection()`, `fetchAllWalletBalances()`, `signAndSendTransaction()` |

---

## 5. TYPE DEFINITIONS

| File | Exports |
|------|---------|
| `types/trading.ts` | `Rule`, `WalletConfig`, `WalletDiagnostics`, `TokenBalance`, `WalletBalance`, `WalletRole`, `TriggerOption`, `TRIGGER_OPTIONS`, `TRIGGER_LABELS` |
| `packages/shared-types/src/index.ts` | Shared types across monorepo |

---

## 6. CLOCKS, TIMERS, SYNCS & REFRESH CYCLES

### ⏱ Polling / Intervals (Client-Side)

| What | Interval | Where | Notes |
|------|----------|-------|-------|
| **Header wallet balances + blockhash** | 30s | `page.tsx` L254 | `setInterval(fetchHeaderWallet, 30_000)` — also re-fetches on `walletRefreshKey` change |
| **WalletPanel balances** | 30s | `WalletPanel.tsx` L68 | `setInterval(fetchWallets, 30_000)` — independent from header poll |
| **Jupiter SSE price stream** | 5s normal / 1s fast | `page.tsx` → `api/chart/stream` | `EventSource` — reconnects on mint change |
| **Adaptive polling trigger check** | Per SSE tick | `page.tsx` `checkAdaptivePoll()` | When price within 2% of armed strategy threshold → switches to fast mode (10s burst) |
| **Idle timeout (site lock)** | 5 min | `SitePinGate.tsx` L7 | Re-locks entire UI after 5 min of no mouse/key/touch/scroll |
| **Bottom panel height persist** | On mouseup | `page.tsx` | Saves to `localStorage('kt-bottom-height')` |
| **Toast auto-dismiss** | 6s | `lib/toast.ts` | `setTimeout(() => dismissToast(item.id), TOAST_DURATION_MS)` |
| **Clipboard copy feedback** | 1.5s | `WalletPanel.tsx` | `setTimeout(() => setCopied(false), 1500)` |
| **Strategies persist** | On change | `AutopilotPanel.tsx` | `localStorage('knightrader_strategies')` — schema migration on load |
| **Network mode persist** | On toggle | `page.tsx` | `localStorage('kt-network-mode')` |

### ⏱ Server-Side Timers

| What | Interval | Where | Notes |
|------|----------|-------|-------|
| **SSE price tick** | 5s / 1s | `api/chart/stream/route.ts` | `TICK_INTERVAL_MS = 5_000`, `TICK_INTERVAL_FAST_MS = 1_000` |
| **Dual-bucket stagger** | Every 3rd tick keyless | `api/chart/stream/route.ts` | Alternates keyed/keyless to achieve ~1.5x throughput |

### ⏱ Timeouts (Request-Level)

| What | Timeout | Where |
|------|---------|-------|
| Jupiter spot price | 4s | `api/chart/spot/route.ts` |
| Jupiter SSE tick | 4s | `api/chart/stream/route.ts` |
| Jupiter quote | 10s | `api/jupiter/quote/route.ts` |
| Jupiter order (trade) | 10s | `api/trade/execute/route.ts` L139 |
| Jupiter swap execution | 30s | `api/trade/execute/route.ts` L242 |
| AI chat response | 30s | `AgentChat.tsx` L251 |

---

## 7. MCP SERVERS — VS Code Agent Integration

Configured in `.vscode/mcp.json`:

| Server | Type | What It Does | Tools Available |
|--------|------|-------------|-----------------|
| **Supabase** | HTTP | Direct database queries, schema inspection, RLS management | Full Supabase MCP toolset |
| **Helius** | stdio (npx) | Solana RPC + DAS via AI agents | `get_asset`, `get_assets_by_owner`, `search_assets`, `get_token_accounts`, `get_signatures`, `get_parsed_transactions`, `get_current_tps`, `get_priority_fee_estimate` |
| **Jupiter** | stdio (npx) | Swap quotes + execution via AI agents | `get-ultra-order`, `execute-ultra-order` |
| **1inch** | HTTP | Multi-chain DeFi data (cross-chain quotes, portfolio, gas) | Read-only DeFi analytics tools |
| **Solscan** | stdio (npx) | On-chain analytics, account info, transaction details | Block explorer tools |

---

## 8. EXTERNAL SERVICES & API KEYS

| Service | Env Var(s) | Plan | Rate Limit | Used By |
|---------|-----------|------|------------|---------|
| **Helius RPC** | `HELIUS_RPC_URL`, `HELIUS_API_KEY` | Developer ($49/mo) | 50 RPS RPC, 10 DAS, 5 sendTx, 25 WS | ops-console, trading-bot |
| **Helius Sender** | `HELIUS_SENDER_URL` | Included | Staked connections | trade/execute |
| **Helius Webhook** | `HELIUS_WEBHOOK_ID`, `HELIUS_WEBHOOK_URL` | Included | 5 endpoints | trading-bot events |
| **Jupiter** | `JUPITER_API_KEY` | Free+Key | 1 RPS keyed, 0.5 keyless | ops-console (stream, quote, trade, spot) |
| **Supabase** | `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Free | 500 req/sec pooled, 200 realtime | ALL |
| **Birdeye** | `BIRDEYE_API_KEY` | Free | 1 RPS, 30k CU/mo | EmbedChart iframe |
| **Groq** | `GROQ_API_KEY` | Free | 30 RPM, 14.4k/day | AI chat (primary) |
| **GitHub Models** | `GITHUB_TOKEN` | Free | 15 RPM | AI chat (fallback) |
| **Ollama** | `OLLAMA_BASE_URL` | Local | Unlimited | AI chat, agent-gateway |
| **OpenAI** | `OPENAI_API_KEY` | Paid | Per plan | AI chat (fallback) |
| **xAI (Grok)** | `XAI_API_KEY` | Paid | Per plan | AI chat (fallback) |
| **Perplexity** | `PERPLEXITY_API_KEY` | Paid | Per plan | AI chat (search-augmented) |
| **Anthropic** | `ANTHROPIC_API_KEY` | Paid | Per plan | AI chat (Claude) |
| **Vercel** | Dashboard | Hobby/Pro | N/A | ops-console hosting + CDN |

---

## 9. NPM DEPENDENCIES — Complete

### ops-console (`apps/ops-console/package.json`)

| Package | Version | Why |
|---------|---------|-----|
| `next` | 15.3.9 | SSR framework, API routes, Vercel |
| `react` / `react-dom` | ^19.0.0 | UI rendering |
| `@solana/web3.js` | ^1.98.4 | Wallet ops, RPC, tx signing |
| `@solana/wallet-adapter-base` | ^0.9.27 | Wallet Standard types |
| `@solana/wallet-adapter-react` | ^0.15.39 | Jupiter passthrough, browser wallet |
| `@supabase/supabase-js` | ^2.49.0 | Database client |
| `bs58` | ^6.0.0 | Base58 encode/decode |
| `openai` | ^6.34.0 | Universal AI SDK (Groq/GitHub/Ollama/OpenAI/xAI/Perplexity/Anthropic) |

### trading-bot (`services/trading-bot/package.json`)

| Package | Version | Why |
|---------|---------|-----|
| `@supabase/supabase-js` | ^2.49.0 | State persistence |
| `dotenv` | ^16.4.0 | Env var loading |
| `ws` | ^8.18.0 | Helius WebSocket client |

### agent-gateway (`services/agent-gateway/package.json`)

| Package | Version | Why |
|---------|---------|-----|
| `express` | ^4.21.0 | HTTP API server |
| `openai` | ^4.77.0 | LLM client |
| `helmet` | ^8.0.0 | Security headers |
| `cors` | ^2.8.5 | Cross-origin |
| `dotenv` | ^16.4.7 | Env loading |

---

## 10. SUPABASE SCHEMA — 11 Tables, 7 Migrations

| Table | Migration | Purpose |
|-------|-----------|---------|
| `watchlists` | 001 | Tokens to monitor (mint, symbol, tier, auto_trade) |
| `strategy_rules` | 001 | Trading triggers (mint, mode, trigger_type, threshold, cooldown) |
| `execution_attempts` | 001 | Trade execution log (side, status, signature, dry_run) |
| `incident_log` | 001 | System events (severity, title, details) |
| `agent_conversations` | 002 | Chat history (session, role, content, provider) |
| `agent_memories` | 002 | Learned facts (category, subject, importance, tags) |
| `agent_context` | 002 | State snapshots (context_type, data jsonb) |
| `bot_settings` | 003 | Runtime KV config (key PK, value jsonb) |
| `positions` | 004 | Open/closed trades (entry/current price, P&L, status) |
| `agent_tasks` | 006 | Cross-machine job queue (task_type, command, status, claimed_by) |
| ~~`candles_1s`~~ | ~~001~~ → 008 | **DROPPED** — 1s OHLCV bars (moved to in-memory) |
| ~~`market_events`~~ | ~~001~~ → 008 | **DROPPED** — Raw Helius events (not needed) |

### Migration History

| # | File | What |
|---|------|------|
| 001 | `001_initial_schema.sql` | watchlists, strategy_rules, execution_attempts, incident_log, candles_1s, market_events |
| 002 | `002_agent_memory.sql` | agent_conversations, agent_memories, agent_context |
| 003 | `003_bot_settings.sql` | bot_settings with seed data + RLS |
| 004 | `004_cleanup_and_positions.sql` | positions table |
| 005 | `005_trading_engine.sql` | dry_run, action columns, indexes |
| 006 | `006_agent_tasks.sql` | agent_tasks with claim function + RLS |
| 008 | `008_drop_unused_tables.sql` | drops candles_1s + market_events |

---

## 11. ENVIRONMENT VARIABLES — Complete Reference

### Required (App Won't Function Without)

| Var | Used By | Example |
|-----|---------|---------|
| `NEXT_PUBLIC_SUPABASE_URL` | All Supabase clients | `https://xxxxx.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Client Supabase (realtime) | `eyJ...` |
| `SUPABASE_SERVICE_KEY` | Server Supabase (admin) | `eyJ...` |
| `JUPITER_API_KEY` | Price stream, quotes, trades | `jup_...` |
| `HELIUS_RPC_URL` | RPC connection | `https://devnet.helius-rpc.com/?api-key=...` |
| `HELIUS_API_KEY` | Helius MCP, CLI | UUID |
| `TRADING_WALLET_PRIVATE_KEY` | Server-side tx signing | base58 (64 bytes) |
| `TRADING_WALLET_ADDRESS` | Display fallback | base58 public key |

### Auth & Access Control

| Var | Used By | Default |
|-----|---------|---------|
| `NEXT_PUBLIC_SITE_PIN` | Client PIN gate | `7777` |
| `SITE_PIN` | Server auth (`requireAuth()`) | `7777` |
| `NEXT_PUBLIC_DEV_PIN` | Dev mode gate in AgentChat | `7777` |

### Optional (Wallet Architecture)

| Var | Used By |
|-----|---------|
| `FUNDING_WALLET_PRIVATE_KEY` | Funding wallet transfers |
| `FUNDING_WALLET_ADDRESS` | Funding wallet display |
| `COLD_WALLET_ADDRESS` | Cold wallet sweep destination |

### Optional (AI Providers)

| Var | Provider |
|-----|----------|
| `AGENT_PROVIDER` | Force specific provider |
| `GROQ_API_KEY` / `GROQ_MODEL` | Groq |
| `GITHUB_TOKEN` / `GITHUB_MODEL` | GitHub Models |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | Ollama (local) |
| `OPENAI_API_KEY` / `AGENT_MODEL` | OpenAI |
| `XAI_API_KEY` / `XAI_MODEL` | xAI (Grok) |
| `PERPLEXITY_API_KEY` / `PERPLEXITY_MODEL` | Perplexity |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | Anthropic (Claude) |

### Optional (Services)

| Var | Used By |
|-----|---------|
| `HELIUS_SENDER_URL` | Staked sender for tx landing |
| `HELIUS_WEBHOOK_ID` | Webhook management |
| `HELIUS_WEBHOOK_URL` | Webhook destination |
| `BIRDEYE_API_KEY` | Chart data (iframe auth) |
| `NEXT_PUBLIC_HELIUS_RPC_URL` | Client-side RPC (Jupiter widget) |
| `NEXT_PUBLIC_HELIUS_DEVNET_RPC_URL` | Devnet client RPC |
| `NEXT_PUBLIC_HEADLESS_URL` | Agent-gateway URL |
| `NEXT_PUBLIC_HEADLESS_KEY` | Agent-gateway auth key |
| `NEXT_PUBLIC_NETWORK_MODE` | `devnet` or `mainnet` |
| `SOLANA_RPC_URL` | Fallback RPC |

---

## 12. DOCS INVENTORY

| Directory | Files | Purpose |
|-----------|-------|---------|
| `docs/architecture/` | `latency-budget.md`, `repo-tree.md`, `service-boundaries.md` | System design |
| `docs/jupiter/` | `01-swap-api-reference.md`, `02-plugin-widget-guide.md` | Jupiter API reference |
| `docs/llm/` | `assistant-system-prompt.md`, `copilot-context.md`, `supabase-agent-prompt.md`, `tool-policies.md` | AI agent context |
| `docs/runbooks/` | `bootstrap.md`, `go-live-checklist.md`, `incident-response.md` | Operational procedures |
| `docs/skills/` | `00` through `12` skill docs | 13 domain-specific agent skill files |
| `docs/resources/` | `RESOURCES.md` | External tools/libraries evaluation |
| `docs/` (root) | `BUILD-HISTORY.md`, `HELIUS-MCP-CHECKLIST.md`, `operational-limits.md`, `STACK-DEPENDENCIES.md`, `TEO-SECRETS-TRANSFER.md` | Reference docs |

---

## 13. SERVICES (Headless Machine)

### trading-bot (`services/trading-bot/`)
- **Runtime**: Node.js + tsx watch
- **Purpose**: Helius WebSocket → 1s candle engine → rule evaluation → Jupiter execution
- **Deps**: `@supabase/supabase-js`, `dotenv`, `ws`
- **Config**: `.env` (separate from ops-console)

### agent-gateway (`services/agent-gateway/`)
- **Runtime**: Express.js on :4400
- **Purpose**: Headless agent with system + codebase access
- **Endpoints**: `POST /api/system`, `POST /api/project`, `GET /health`
- **Deps**: `express`, `openai`, `helmet`, `cors`, `dotenv`
- **Security**: Helmet headers, CORS, API key auth

---

## 14. TRIGGER TYPES & RULE EVALUATION

| Trigger | Evaluation | Where |
|---------|-----------|-------|
| `price_above` | Current or tick-high ≥ threshold | `lib/ruleEvaluator.ts` — wick detection via `tickHighRef` |
| `price_below` | Current or tick-low ≤ threshold | Same — wick detection via `tickLowRef` |
| `price_drop_pct` | Reference price tracking → % drop calc | Same — reference resets after fire |
| `price_rise_pct` | Reference price tracking → % rise calc | Same — reference resets after fire |
| `volume_surge` | Not evaluated client-side | Needs aggregated volume data (gap) |
| `immediate` | Fires instantly (swap/send actions) | Strategy rules only (AutopilotPanel) |

### Execution Modes (Global Ceiling)

| Mode | Log | Toast | Browser Push | Auto-Trade |
|------|-----|-------|-------------|------------|
| Observe | ✅ | ❌ | ❌ | ❌ |
| Alert | ✅ | ✅ | ✅ | ❌ |
| Autopilot | ✅ | ✅ | ✅ | ✅ |

---

## 15. WALLET ARCHITECTURE

| Wallet | Key Access | Purpose | Can Send? |
|--------|-----------|---------|-----------|
| **Trading** | Private key (server) | Bot-signed txns, Jupiter swaps | ✅ To funding/cold |
| **Funding** | Private key (optional) | Deposit SOL to trading wallet | ✅ To trading only |
| **Cold** | Address only | Profit sweep destination | ❌ Receive only |
| **Browser** | Wallet adapter | User-signed Jupiter swaps | ✅ Via Jupiter widget |

### Security Model
- Private keys: `.env.local` only, **NEVER** sent to client
- Server-side signing: `lib/wallet-manager.ts` via `Keypair.fromSecretKey()`
- RPC singleton: Cached `Connection` object
- Mainnet guard: External address transfers blocked on mainnet
- Max transfer: 100 SOL per transaction

---

## 16. DATA FLOW — Price → Rule → Trade

```
Jupiter Price API (V3)
    │
    ▼ (5s / 1s SSE tick)
/api/chart/stream (server)
    │
    ▼ (EventSource)
page.tsx (client)
    ├─ setPrices() → UI update
    ├─ prevPriceRef / tickLowRef / tickHighRef
    ├─ evaluateRules() → cooldown + threshold check
    │   ├─ Observe → addLog only
    │   ├─ Alert → showToast + browser push + addUserAlert
    │   └─ Autopilot → POST /api/trade/execute
    │
    ├─ evaluateStrategyRules() → armed strategy slots
    │   └─ Per-rule: dependency chain, denomination, slippage, wallet selection
    │
    └─ evaluateLadder() → sequential price ladder steps
        └─ Step by step: buy/sell at exact prices

/api/trade/execute (server)
    ├─ GET Jupiter V2 /order (quote or quote+tx)
    ├─ DRY RUN: log only
    ├─ LIVE + botSign: sign server-side → POST /execute
    └─ LIVE + !botSign: return serialized tx → client signs
```

---

## 17. GAPS & MISSING PIECES

### 🔴 Security Gaps

| Gap | Severity | Fix |
|-----|----------|-----|
| `/api/agent/chat` PUT has NO auth | HIGH | Add `requireAuth()` — anyone can hot-swap AI provider |
| `/api/rules` POST/PATCH/DELETE have NO auth | HIGH | Add `requireAuth()` — anyone can create/modify trading rules |
| `/api/watchlist` is read-only (no POST) | LOW | Not urgent — watchlist managed via Supabase directly |

### 🟡 Missing Integrations

| What | Priority | Notes |
|------|----------|-------|
| **Helius DAS** (`getAssetsByOwner`) | P0 | Show all token holdings for any wallet — currently uses basic `getParsedTokenAccountsByOwner` |
| **Helius Enhanced Transactions** | P0 | Parse swap results, auto-track P&L, fill trade history |
| **Helius Priority Fee Estimate** | P1 | Dynamic fee instead of hardcoded `priority_fee_lamports` |
| **Helius Webhook handler** | P1 | `/api/webhook/helius` route doesn't exist yet — URL configured but no handler |
| **Token Metadata** (Helius) | P1 | Auto-resolve unknown mints — currently only 7 hardcoded tokens |
| **Volume surge trigger** | P2 | `volume_surge` rule type exists but is never evaluated (needs aggregated data) |
| **Solscan API key** | P2 | Need `SOLSCAN_API_KEY` env var for Solscan MCP |
| **Jupiter Trigger API V2** | P2 | Limit orders, TP/SL, OCO — documented in Jupiter but not integrated |
| **Jupiter Recurring API** | P2 | DCA via Jupiter (currently DCA is client-side only) |

### 🟡 Missing Routes (Documented in AGENTS.md but Don't Exist)

All 12 documented routes exist and match. No phantom routes.

### 🟡 Operational Gaps

| Gap | Impact |
|-----|--------|
| **No health check endpoint** | Can't monitor if ops-console is alive |
| **No /api/webhook/helius handler** | Webhook URL configured but 404s |
| **Wallet balances polled by TWO independent 30s intervals** | `page.tsx` (header) AND `WalletPanel.tsx` poll `/api/wallet/balances` separately — double RPC load |
| **No error logging to Supabase** | Client errors vanish on page refresh — no `incident_log` writes from frontend |
| **Bot settings not synced on change** | Changing a setting requires manual refresh in other panels |
| **SSE stream never closes gracefully** | Client reconnects on unmount but server may hold stale connections |

### 🟢 Nice-to-Have

| What | Notes |
|------|-------|
| **qmd** local search over docs/ | Index knowledge base for agent queries (recommended in RESOURCES.md) |
| **Sentry** error tracking | Env var documented but not integrated |
| **Slack/Discord/Telegram** alerts | Env vars documented but not integrated |
| **Docker containerization** | Docker Desktop installed but no Dockerfiles |

---

## 18. FILE TREE — Source Files Only

```
solana-trading-agent-stack/
├── AGENTS.md                          # Architecture bible
├── STACK.md                           # THIS FILE
├── package.json                       # Monorepo root (pnpm)
├── pnpm-workspace.yaml                # services/* + apps/*
├── vercel.json                        # Vercel deploy config
├── .gitignore                         # node_modules, .env, .next, etc.
│
├── apps/ops-console/                  # ── MAIN APP ──
│   ├── package.json                   # Next.js 15.3.9, React 19
│   ├── next.config.mjs                # ESLint skip, LLM knowledge bundling
│   ├── tsconfig.json                  # ES2022, bundler resolution
│   ├── .env.local                     # SECRETS (gitignored)
│   ├── .env.example                   # Template
│   ├── .eslintrc.json                 # next/core-web-vitals
│   ├── app/
│   │   ├── layout.tsx                 # Root: WalletProvider → SitePinGate
│   │   ├── page.tsx                   # Main terminal page (~800 lines)
│   │   ├── globals.css                # TradingView dark theme + neon signals
│   │   └── api/
│   │       ├── agent/chat/route.ts    # AI chat (7 providers)
│   │       ├── chart/spot/route.ts    # Jupiter spot price
│   │       ├── chart/stream/route.ts  # Jupiter SSE (5s/1s)
│   │       ├── jupiter/quote/route.ts # Jupiter V2 quote
│   │       ├── positions/route.ts     # Open/closed positions
│   │       ├── rules/route.ts         # CRUD trading rules
│   │       ├── settings/route.ts      # Bot config KV
│   │       ├── trade/execute/route.ts # Trade execution
│   │       ├── wallet/balances/route.ts # Multi-wallet balances
│   │       ├── wallet/send/route.ts   # Internal transfers
│   │       ├── wallet/transfer/route.ts # SOL transfers
│   │       └── watchlist/route.ts     # Token watchlist
│   ├── components/                    # 13 React components
│   ├── lib/                           # 8 utility modules
│   └── types/trading.ts               # Shared type definitions
│
├── services/
│   ├── trading-bot/                   # Headless trading engine
│   │   ├── package.json               # ws, supabase, dotenv
│   │   └── src/index.ts               # Helius WS + rule engine
│   └── agent-gateway/                 # Headless agent API
│       ├── package.json               # express, openai, helmet
│       └── src/index.ts               # System + codebase tools
│
├── packages/shared-types/             # Cross-service types
│   └── src/index.ts
│
├── supabase/
│   ├── config.toml                    # CLI v2 config
│   └── migrations/                    # 7 SQL migrations (001-006, 008)
│
├── docs/                              # 20+ documentation files
│   ├── architecture/                  # System design
│   ├── jupiter/                       # Jupiter API reference
│   ├── llm/                           # AI agent context
│   ├── runbooks/                      # Operational procedures
│   ├── skills/                        # 13 domain skill docs
│   └── resources/                     # Tool evaluation
│
└── .vscode/mcp.json                   # 5 MCP servers configured
```

---

*End of inventory. Every file read. Every timer tracked. Every gap identified.*
