# BUYER HANDOFF — KnighTrader: Solana Trading Agent Stack

> ⚠️ **SUPERSEDED 2026-04-21 (v1 document).** This file was written as a
> hypothetical sale/handoff document for the v1 architecture. The project
> is **not currently for sale** and the architecture has moved to v2
> (TEO-primary — see [`docs/ARCHITECTURE-V2.md`](docs/ARCHITECTURE-V2.md)).
>
> Kept in-tree as a snapshot of v1 completeness. Do not treat any claim in
> this file as current state without cross-checking `ARCHITECTURE-V2.md`
> and `HANDOFF.md`.

> **Complete system audit, wiring map, env inventory, and setup instructions (v1 — historical).**
> Last updated: 2026-04-14 | Branch: `main` | Commit: `3ed0776`

---

## TABLE OF CONTENTS

1. [What You're Getting](#1-what-youre-getting)
2. [Architecture Overview](#2-architecture-overview)
3. [Full Service Map](#3-full-service-map)
4. [Agent Wiring — How AI Works](#4-agent-wiring--how-ai-works)
5. [Environment Variable Inventory](#5-environment-variable-inventory)
6. [Database (Supabase)](#6-database-supabase)
7. [Security Model](#7-security-model)
8. [File Inventory](#8-file-inventory)
9. [How to Set Up From Scratch](#9-how-to-set-up-from-scratch)
10. [How to Test Everything](#10-how-to-test-everything)
11. [Deployment Options](#11-deployment-options)
12. [What Works / What's Stubbed](#12-what-works--whats-stubbed)
13. [Costs](#13-costs)

---

## 1. WHAT YOU'RE GETTING

A production-grade **Solana trading terminal** with:

- **Next.js 15 ops console** — real-time dashboard with wallet management, strategy builder, live prices, positions, event log, alerts, autopilot panel
- **Trading bot** — headless market data ingestion (Helius WSS / Jupiter polling), deterministic rule engine, Jupiter swap execution (dry-run by default)
- **Agent gateway** — headless AI server with 2 agents: System (OS tools) and Project (codebase search/read)
- **7-provider AI chat** — Groq, GitHub Models, xAI, Perplexity, Anthropic, OpenAI, Ollama — all hot-swappable from the UI with zero code changes
- **Persistent agent memory** — Supabase-backed long-term memory that survives across sessions
- **3-wallet architecture** — trading (bot-signed), funding (read-only monitoring), cold (treasury)
- **PIN-gated UI** — site PIN + separate DEV PIN for engineering tools
- **12 skill docs** — deep technical documentation covering every subsystem
- **12 operational scripts** — bootstrap, health check, wallet generation, migrations, etc.
- **7 Supabase migrations** — complete schema with bot_settings, strategy_rules, positions, candles, watchlists, agent_memories, etc.

**What this is NOT:** This is not a copy-paste frontend. This is a full-stack trading system with real wallet integration, real market data, real trade execution paths, and a complete agent AI layer.

---

## 2. ARCHITECTURE OVERVIEW

```
┌─────────────────────────────────────────────────────┐
│  VERCEL (or any Node host)                          │
│  apps/ops-console (Next.js 15)                      │
│  ├─ Dashboard UI (React, server components)         │
│  ├─ Agent Chat (7-provider, tool-calling)           │
│  ├─ Wallet Panel (SOL + token balances)             │
│  ├─ Autopilot Panel (5 strategy slots)              │
│  ├─ Rule Builder (triggers + thresholds)            │
│  └─ API routes (wallet, agent, prices, rules, etc.) │
└──────────────────┬──────────────────────────────────┘
                   │ Supabase (shared state)
                   │ Jupiter Price API (live prices)
                   │ HTTP (agent gateway)
┌──────────────────┴──────────────────────────────────┐
│  HEADLESS MACHINE (TEO, or any server)              │
│  ├─ services/trading-bot                            │
│  │   ├─ Helius WSS ingest (optional)                │
│  │   ├─ Jupiter polling (always)                    │
│  │   ├─ 1s candle engine (ring buffer → Supabase)   │
│  │   ├─ Rule engine (deterministic, no AI)          │
│  │   └─ Jupiter v6 swap execution (dry-run default) │
│  └─ services/agent-gateway (Express :4400)          │
│      ├─ /api/system — OS tools agent                │
│      ├─ /api/project — codebase tools agent         │
│      └─ Groq (cloud) or Ollama (local) inference    │
└─────────────────────────────────────────────────────┘
```

### Golden Rule: No AI in the Hot Path

The rule engine is 100% deterministic. It evaluates price/volume triggers with pure math — no LLM calls, no network latency, no hallucination risk. AI is advisory only (chat panel, agent tools).

---

## 3. FULL SERVICE MAP

### `apps/ops-console/` — Next.js 15 Dashboard

| Component | Purpose |
|-----------|---------|
| `page.tsx` | Main dashboard layout with all panels |
| `components/AgentChat.tsx` | 7-provider AI chat with mode switching (user/dev/headless) |
| `components/AutopilotPanel.tsx` | 5 strategy slots: rules, ladder, config tabs |
| `components/WalletPanel.tsx` | 3-wallet display, SOL + token balances |
| `components/SettingsPanel.tsx` | Risk profile, execution mode, polling config |
| `components/RuleBuilder.tsx` | Strategy rule creation/editing |
| `components/PositionsPanel.tsx` | Open/closed positions with P&L |
| `components/SitePinGate.tsx` | PIN authentication gate |
| `components/EventLog.tsx` | Real-time event stream |
| `components/UserAlertsPanel.tsx` | Alert configuration |
| `components/ToastContainer.tsx` | Notification toasts |
| `components/EmbedChart.tsx` | TradingView-style chart embed |
| `components/JupiterTerminal.tsx` | Jupiter swap terminal embed |

| API Route | Purpose |
|-----------|---------|
| `api/agent/chat/route.ts` | Multi-provider AI chat (530+ lines, tool-calling, memory, fallbacks) |
| `api/agent/providers/route.ts` | List available AI providers + switch |
| `api/wallet/balance/route.ts` | Wallet SOL + token balances |
| `api/wallet/send/route.ts` | Send SOL/tokens (PIN-protected) |
| `api/wallet/transfer/route.ts` | **LOCKED** — disabled by design (**safety**) |
| `api/prices/route.ts` | Jupiter Price API proxy |
| `api/rules/route.ts` | CRUD strategy rules |
| `api/settings/route.ts` | Bot settings KV store |
| `api/watchlist/route.ts` | Token watchlist management |

### `services/trading-bot/` — Headless Trading Engine

| Module | Purpose |
|--------|---------|
| `src/index.ts` | Entry point: ingest → candle → rule → execute pipeline |
| `src/ingest/` | Helius Enhanced WSS subscription + normalized events |
| `src/market/` | 1s OHLCV candle engine (ring buffer, flush to Supabase) |
| `src/rules/` | Deterministic rule engine: price_drop/rise_pct, volume_surge, pct_change, price_above/below |
| `src/execution/` | Jupiter v6 swap routing (dry-run by default, explicit arm required) |
| `src/state/` | Supabase persistence layer |

### `services/agent-gateway/` — AI Agent Server

| File | Purpose |
|------|---------|
| `src/index.ts` | Express server (:4400), health endpoint, crash protection |
| `src/inference.ts` | Provider factory: Groq (cloud) → Ollama (local) |
| `src/agents/system-agent.ts` | OS tools: disk, CPU, memory, processes, uptime |
| `src/agents/project-agent.ts` | Codebase tools: file tree, search, read source, git status, dependencies |
| `start-gateway.bat` | Windows auto-restart batch file (for Scheduled Task) |
| `setup-task.ps1` | PowerShell: register Windows Scheduled Task |

### `packages/shared-types/` — Shared TypeScript Types

Shared interfaces used across services (token types, rule types, settings).

### `supabase/` — Database

| File | Purpose |
|------|---------|
| `config.toml` | Supabase local dev config |
| `migrations/001_initial_schema.sql` | Core schema + 6 incremental migrations |

---

## 4. AGENT WIRING — HOW AI WORKS

### Two Completely Independent Agent Systems

**System A: ops-console chat (in-browser)**
```
User ──→ AgentChat.tsx ──→ /api/agent/chat ──→ [Groq | GitHub | xAI | Perplexity | Anthropic | OpenAI | Ollama]
                               │
                               ├─ Tools: get_prices, get_wallets, get_rules, get_positions
                               ├─ Tools: get_settings, get_watchlist, web_search
                               ├─ Tools: save_memory, recall_memory (Supabase)
                               └─ Tools (DEV mode): get_codebase_map, get_file_content
```
- Runs in the Next.js process (Vercel or local)
- 7 providers, hot-swappable from the UI settings panel
- Rate limited: Groq 30 RPM, GitHub 15 RPM
- Automatic fallback chain — if one provider fails, tries next
- Persistent memory in Supabase `agent_memories` table

**System B: headless gateway (on TEO/server)**
```
User ──→ AgentChat.tsx ──→ HTTP to TEO:4400 ──→ /api/system or /api/project
                                                    │
                                                    └─ Groq (if GROQ_API_KEY set) or Ollama (local)
```
- Runs as a standalone Express server on the headless machine
- 2 specialized agents with OS/codebase tools
- Authenticated via `AGENT_GATEWAY_KEY` Bearer token
- Can run as a Windows Scheduled Task (auto-start at boot)

### How to Switch Providers

**In the UI:** Click the settings gear in the Agent Chat panel → select provider + model from dropdown → Apply. Changes are instant, no restart needed.

**Via env vars (ops-console):**
```bash
AGENT_PROVIDER=groq          # Force specific provider
GROQ_API_KEY=gsk_xxx         # Groq
GITHUB_TOKEN=ghp_xxx         # GitHub Models
XAI_API_KEY=xai-xxx          # xAI/Grok
PERPLEXITY_API_KEY=pplx-xxx  # Perplexity
ANTHROPIC_API_KEY=sk-ant-xxx # Anthropic
OPENAI_API_KEY=sk-xxx        # OpenAI
OLLAMA_BASE_URL=http://...   # Ollama (no key needed)
```

**Via env vars (gateway):**
```bash
GROQ_API_KEY=gsk_xxx         # If set → uses Groq
# If not set → falls back to Ollama at OLLAMA_BASE_URL
```

### How to Test Each Provider

1. **Groq (recommended, free):** Sign up at `console.groq.com/keys`, paste key, send any message
2. **GitHub Models (free):** Use existing GitHub PAT with no extra scopes
3. **Ollama (local, free, unlimited):** `ollama serve` → `ollama pull llama3.1` → set `OLLAMA_BASE_URL`
4. **xAI:** Get key at `console.x.ai`
5. **Perplexity:** Get key at `perplexity.ai`
6. **Anthropic:** Get key at `console.anthropic.com`
7. **OpenAI:** Get key at `platform.openai.com`

---

## 5. ENVIRONMENT VARIABLE INVENTORY

### ops-console `.env.local` (26 vars)

| Variable | Required | Purpose | Where to get |
|----------|----------|---------|--------------|
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ | Supabase project URL | supabase.com → project settings |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✅ | Supabase anon key (client-side) | same |
| `SUPABASE_SERVICE_KEY` | ✅ | Supabase service role key (server-side) | same |
| `TRADING_WALLET_PRIVATE_KEY` | ✅ | Bot's signing wallet (base58) | `npx ts-node scripts/generate-wallet.ts` |
| `FUNDING_WALLET_ADDRESS` | ❌ | Your personal wallet (read-only) | Your Phantom/Solflare |
| `COLD_WALLET_ADDRESS` | ❌ | Treasury/profit sweep destination | Any cold wallet |
| `HELIUS_RPC_URL` | ❌ | Helius RPC endpoint | helius.dev |
| `SOLANA_RPC_URL` | ❌ | Fallback RPC | Any Solana RPC provider |
| `JUPITER_API_KEY` | ❌ | Jupiter API key (higher rate limits) | jup.ag |
| `AGENT_PROVIDER` | ❌ | Force AI provider | `groq`, `github`, `ollama`, `openai`, `xai`, `perplexity`, `anthropic` |
| `GROQ_API_KEY` | ❌ | Groq cloud AI | console.groq.com/keys |
| `GROQ_MODEL` | ❌ | Groq model override | Default: `llama-3.3-70b-versatile` |
| `GITHUB_TOKEN` | ❌ | GitHub Models AI | github.com/settings/tokens |
| `GITHUB_MODEL` | ❌ | GitHub model override | Default: `openai/gpt-4o-mini` |
| `OPENAI_API_KEY` | ❌ | OpenAI fallback | platform.openai.com |
| `XAI_API_KEY` | ❌ | xAI/Grok | console.x.ai |
| `PERPLEXITY_API_KEY` | ❌ | Perplexity | perplexity.ai |
| `ANTHROPIC_API_KEY` | ❌ | Anthropic/Claude | console.anthropic.com |
| `OLLAMA_BASE_URL` | ❌ | Ollama URL | Default: `http://127.0.0.1:11434` |
| `OLLAMA_MODEL` | ❌ | Ollama model | Default: `llama3.1` |
| `NEXT_PUBLIC_HEADLESS_URL` | ❌ | Gateway URL on headless machine | `http://<ip>:4400` |
| `NEXT_PUBLIC_HEADLESS_KEY` | ❌ | Gateway API key | Must match `AGENT_GATEWAY_KEY` on gateway |
| `NEXT_PUBLIC_SITE_PIN` | ❌ | PIN to access the UI | Any string |
| `NEXT_PUBLIC_DEV_PIN` | ❌ | PIN to access DEV mode | Any string |
| `SENTRY_DSN` | ❌ | Error tracking | sentry.io |
| `DISCORD_WEBHOOK_URL` | ❌ | Discord alert notifications | Discord channel settings |

### trading-bot `.env` (5 vars)

| Variable | Required | Purpose |
|----------|----------|---------|
| `HELIUS_API_KEY` | ✅ | Helius streaming + RPC |
| `HELIUS_WS_URL` | ❌ | WSS endpoint (default: `wss://atlas-mainnet.helius-rpc.com`) |
| `SUPABASE_URL` | ✅ | Supabase project URL |
| `SUPABASE_SERVICE_KEY` | ✅ | Supabase service role key |
| `HELIUS_STREAM_ENABLED` | ❌ | Enable Helius WSS (default: `false`) |

### agent-gateway `.env` (7 vars)

| Variable | Required | Purpose |
|----------|----------|---------|
| `AGENT_GATEWAY_KEY` | ✅ | Bearer token for auth |
| `AGENT_GATEWAY_PORT` | ❌ | Port (default: `4400`) |
| `CORS_ORIGIN` | ❌ | CORS (default: `*`) |
| `GROQ_API_KEY` | ❌ | Groq inference (if set, used over Ollama) |
| `OLLAMA_BASE_URL` | ❌ | Ollama URL (default: `http://127.0.0.1:11434`) |
| `SYSTEM_MODEL` | ❌ | Override system agent model |
| `PROJECT_ROOT` | ✅ | Absolute path to repo root |

---

## 6. DATABASE (SUPABASE)

### Tables

| Table | Purpose | Key Columns |
|-------|---------|-------------|
| `bot_settings` | Key-value config store | `key`, `value` |
| `strategy_rules` | Trading rules/triggers | `token_mint`, `trigger_type`, `threshold`, `mode`, `enabled` |
| `positions` | Trade positions with P&L | `token_mint`, `side`, `entry_price`, `exit_price`, `pnl`, `status` |
| `execution_attempts` | Trade execution audit log | `rule_id`, `token_mint`, `status`, `tx_signature` |
| `candles_1s` | 1-second OHLCV candles | `token_mint`, `ts`, `open`, `high`, `low`, `close`, `volume` |
| `watchlists` | Watched tokens | `token_mint`, `symbol`, `token_tier`, `auto_trade_allowed` |
| `market_events` | Raw market events | `event_type`, `token_mint`, `price`, `amount` |
| `incident_log` | System incidents | `severity`, `component`, `message` |
| `agent_memories` | Persistent AI memory | `subject`, `content`, `category`, `importance`, `tags` |
| `agent_conversations` | Chat history | `session_id`, `role`, `content`, `provider`, `model` |

### Setup

```bash
# 1. Create project at supabase.com
# 2. Run migrations:
psql $SUPABASE_DB_URL -f supabase/migrations/001_initial_schema.sql
# Or use the Supabase dashboard SQL editor
```

---

## 7. SECURITY MODEL

### What's Protected

| Layer | Protection |
|-------|------------|
| UI access | PIN gate (`NEXT_PUBLIC_SITE_PIN`) |
| DEV tools | Separate PIN (`NEXT_PUBLIC_DEV_PIN`) |
| Wallet keys | `.env.local` only, never in DB/git/client code |
| Wallet send | Server-side only, PIN-gated |
| Wallet transfer | **Disabled by code** (returns 403) |
| Agent gateway | Bearer token auth (`AGENT_GATEWAY_KEY`) |
| File reading (agent) | Path-restricted: `apps/`, `services/`, `packages/`, `supabase/`, `docs/`, `scripts/` only |
| Path traversal | Blocked: `..`, `.env`, `.git`, `node_modules`, absolute paths |
| Rate limiting | Per-provider: Groq 30 RPM, GitHub 15 RPM |
| Codebase tools on Vercel | Disabled (returns "not available in cloud deployment") |

### Security Audit Results

- **No secrets in git history** — verified with `git log --diff-filter=A`
- **No hardcoded credentials in source** — only `.env.example` templates
- **`.gitignore` covers:** `.env`, `.env.local`, `.env.*.local`, `node_modules`, `.supabase`, `*.log`, `*-secrets-*.zip`, `docs/TEO-SECRETS-TRANSFER.md`
- **XSS protection:** No `eval()`, `innerHTML`, `dangerouslySetInnerHTML` in source
- **SSRF protection:** No user-controlled URLs in server-side fetches

### Before Going Live — Rotate These

1. Supabase service key (regenerate in Supabase dashboard)
2. `AGENT_GATEWAY_KEY` (generate a new random string)
3. Trading wallet (generate fresh: `npx ts-node scripts/generate-wallet.ts`)
4. All AI API keys (revoke old, create new)
5. PINs (set new `NEXT_PUBLIC_SITE_PIN` and `NEXT_PUBLIC_DEV_PIN`)

---

## 8. FILE INVENTORY

```
Total tracked files: ~100+
TypeScript/TSX source: ~40 files
Documentation: ~25 files
Scripts: ~12 files
Migrations: 7 files
Config: ~10 files
```

### Key Documentation

| Doc | What It Covers |
|-----|---------------|
| `AGENTS.md` | Agent behavior rules, forbidden actions, safety constraints |
| `HANDOFF.md` | Cross-machine sync, env var reference, headless setup |
| `docs/STACK-DEPENDENCIES.md` | Full dependency map |
| `docs/BUILD-HISTORY.md` | Session log of every architectural decision |
| `docs/operational-limits.md` | API rate limits for every external service |
| `docs/architecture/agent-wiring.md` | Agent system diagram |
| `docs/architecture/deployment-architecture.md` | 3-machine topology |
| `docs/architecture/cross-machine.md` | Primary ↔ TEO networking |
| `docs/architecture/latency-budget.md` | Timing constraints |
| `docs/architecture/service-boundaries.md` | Domain separation |
| `docs/runbooks/bootstrap.md` | Full setup from zero |
| `docs/runbooks/go-live-checklist.md` | Pre-mainnet verification |
| `docs/runbooks/incident-response.md` | Failure triage |
| `docs/skills/00-12` | 12 deep-dive skill docs (architecture, Solana, Helius, candles, rules, Jupiter, etc.) |

---

## 9. HOW TO SET UP FROM SCRATCH

### Prerequisites

- Node.js 20+
- pnpm 10+
- A Supabase project (free tier works)
- At least one AI provider key (Groq recommended — free)

### Step-by-Step

```bash
# 1. Clone
git clone <repo-url>
cd solana-trading-agent-stack

# 2. Install
pnpm install

# 3. Set up Supabase
#    Create project at supabase.com
#    Run migrations:
psql $SUPABASE_DB_URL -f supabase/migrations/001_initial_schema.sql

# 4. Generate trading wallet
npx ts-node --esm scripts/generate-wallet.ts
#    Copy the output into .env.local

# 5. Configure ops-console
cd apps/ops-console
cp .env.example .env.local
#    Fill in: SUPABASE_URL, SUPABASE keys, TRADING_WALLET_PRIVATE_KEY
#    Add at least one AI key (GROQ_API_KEY recommended)

# 6. Start ops-console
pnpm dev
#    Open http://localhost:3000

# 7. (Optional) Configure trading bot
cd services/trading-bot
cp .env.example .env
#    Fill in: HELIUS_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_KEY
pnpm dev

# 8. (Optional) Configure agent gateway
cd services/agent-gateway
cp .env.example .env
#    Fill in: AGENT_GATEWAY_KEY, GROQ_API_KEY (or setup Ollama)
#    Set PROJECT_ROOT to absolute path of repo
pnpm dev
```

---

## 10. HOW TO TEST EVERYTHING

```bash
# TypeScript (all services)
cd services/agent-gateway && pnpm exec tsc --noEmit
cd services/trading-bot && pnpm exec tsc --noEmit

# Agent gateway health
curl http://localhost:4400/api/health
# Expected: {"status":"ok","provider":"groq"}

# Agent test (requires AGENT_GATEWAY_KEY in env)
AGENT_GATEWAY_KEY=your_key node scripts/test-agent.mjs

# ops-console
cd apps/ops-console && pnpm dev
# Navigate to http://localhost:3000
# Enter PIN → dashboard loads → agent chat works
```

---

## 11. DEPLOYMENT OPTIONS

### Option A: Vercel (ops-console only)

```bash
cd apps/ops-console
vercel --prod
# Set env vars in Vercel dashboard
```

The ops-console works on Vercel with the following caveats:
- `get_codebase_map` and `get_file_content` tools are disabled (no filesystem)
- Headless agents (system/project) require a separate machine running the gateway

### Option B: Single Machine (everything local)

Run all 3 services on one machine. Set `NEXT_PUBLIC_HEADLESS_URL=http://localhost:4400`.

### Option C: Dual Machine (recommended for production)

- **Machine 1** (cloud/VPS): Vercel deploys ops-console
- **Machine 2** (headless): Runs trading-bot + agent-gateway
- Connected via: LAN IP, Cloudflare Tunnel, or VPN

---

## 12. WHAT WORKS / WHAT'S STUBBED

### ✅ Fully Working

- Multi-provider AI chat (7 providers, tool-calling, memory, fallbacks)
- Wallet management (SOL + token balances, send SOL)
- Strategy rule builder (CRUD, all trigger types)
- Live Jupiter prices (polling, SSE to UI)
- Autopilot panel (5 slots, rules/ladder/config tabs)
- Candle engine (1s OHLCV ring buffer, Supabase flush)
- Rule engine (deterministic evaluation)
- Agent gateway (system + project agents)
- PIN authentication gate
- Settings management (KV store)
- Watchlist management
- Positions tracking
- Event log
- Agent memory (save/recall across sessions)
- Agent conversation history (Supabase)

### 🔧 Stubbed / Phase 2

- **Live trade execution** — Jupiter swap routing code is complete, but gated behind `dry_run=true` by default. Flip to live requires explicit arm + mode change.
- **Helius Enhanced WSS** — Code is complete but disabled by default (`HELIUS_STREAM_ENABLED=false`). Jupiter polling is sufficient for Phase 1.
- **Jito Sender** — Documented in skill 06 but not implemented. For MEV-protected transaction landing.
- **Metaplex Identity** — Documented in skill 09 but not implemented. For on-chain agent identity.
- **Notification integrations** — Discord/Telegram/Slack webhook vars are defined but alert dispatch is minimal.
- **Wallet transfer** — Intentionally locked (returns 403). Enable if you want inter-wallet transfers.

---

## COSTS ESTIMATE

| Service | Free Tier | Paid Tier |
|---------|-----------|-----------|
| **Supabase** | 500 MB DB, 200 realtime, 5 GB egress | $25/mo Pro |
| **Groq** | 30 RPM, 14,400 req/day | N/A (free tier is generous) |
| **GitHub Models** | 15 RPM, budget-capped | N/A |
| **Ollama** | Unlimited (local) | $0 (your hardware) |
| **Helius** | 50 RPS standard | $50-200/mo Developer+ |
| **Jupiter** | 1 RPS (keyed), 0.5 RPS (keyless) | Free |
| **Vercel** | Hobby (1 project) | $20/mo Pro |

**Minimum cost to run:** $0/month (Supabase free + Groq free + local Ollama + local dev server)

---

*This document was generated from a complete codebase audit. All file paths, tool chains, and env vars were verified against the source.*
