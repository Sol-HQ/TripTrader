# KnighTrader — Full Stack Dependency Map

> Master reference for every dependency, service, tool, and external connection.
> Updated: 2026-04-13

---

## 1. Architecture Overview

```
┌─ PRIMARY MACHINE (Windows) ─────────────────────────────────┐
│                                                              │
│  ops-console (Next.js 15 · :3100)                           │
│    ├─ UI: React 19 · TradingView-style dashboard            │
│    ├─ API: /api/agent/chat, /api/rules, /api/trade/execute  │
│    ├─ AI:  Selectable — Groq, GitHub, Ollama, OpenAI,       │
│    │       xAI (Grok), Perplexity, Anthropic (Claude)       │
│    │       User picks & locks a provider via Settings panel  │
│    └─ Keys: .env.local (wallet keypairs, all API keys)      │
│                                                              │
│  Browser (Vercel-hosted or local dev)                        │
│    ├─ USER mode: trading assistant (open)                    │
│    └─ DEV  mode: codebase/agent access (PIN-gated)          │
└──────────────────────────────────────────────────────────────┘
        │ HTTP (Bearer)                │ Supabase (Postgres)
        ▼                             ▼
┌─ HEADLESS MACHINE (WSL2 on Windows) ────────────────────────┐
│                                                              │
│  trading-bot (Node.js · tsx watch)                           │
│    ├─ Helius WebSocket → real-time trade events              │
│    ├─ 1s candle engine (in-memory → Supabase flush)         │
│    ├─ Rule engine (observe / alert / auto)                   │
│    ├─ Jupiter quotes at execution time only                  │
│    └─ Dual-bucket rate limiter (keyed + keyless)             │
│                                                              │
│  agent-gateway (Express · :4400)                             │
│    ├─ POST /api/system  — OS control (run_command, etc.)     │
│    ├─ POST /api/project — codebase search/read/explain       │
│    ├─ GET  /health      — status (no auth)                   │
│    └─ Backed by Ollama (local LLM) or remote providers       │
│                                                              │
│  Ollama (:11434)                                              │
│    └─ llama3.1:8b default (unlimited, no API key)            │
│                                                              │
│  Solana CLI (via WSL2 Ubuntu)                                │
│    └─ solana, spl-token, anchor (Linux-only binaries)        │
│                                                              │
│  Docker (available, not yet wired)                            │
│    └─ Future: containerized services for isolation            │
└──────────────────────────────────────────────────────────────┘
        │
        ▼
┌─ CLOUD SERVICES ────────────────────────────────────────────┐
│  Supabase (PostgreSQL + RLS)     — shared state, queues      │
│  Helius  (WebSocket + RPC)       — market data               │
│  Jupiter (REST API)              — swap quotes + execution   │
│  Vercel  (Edge CDN + Serverless) — ops-console hosting       │
│  Groq    (LLM API · 30 RPM)     — fast AI, free tier        │
│  GitHub Models (LLM · 15 RPM)   — free, unlimited daily     │
│  OpenAI  (LLM API · paid)       — GPT-4o / GPT-4 Turbo     │
│  xAI     (LLM API · paid)       — Grok 2/3, real-time ctx   │
│  Perplexity (LLM API · paid)    — search-augmented AI       │
│  Anthropic  (LLM API · paid)    — Claude Opus/Sonnet/Haiku  │
└──────────────────────────────────────────────────────────────┘
```

---

## 2. Node.js Dependencies (by service)

### ops-console (apps/ops-console)
| Package | Version | Why |
|---------|---------|-----|
| next | 15.3.3 | SSR framework, API routes, Vercel deploy |
| react / react-dom | ^19.0.0 | UI rendering |
| @solana/web3.js | ^1.98.4 | Wallet operations, RPC calls, tx signing |
| @supabase/supabase-js | ^2.49.0 | Database client |
| bs58 | ^6.0.0 | Base58 encode/decode (Solana addresses) |
| openai | ^6.34.0 | OpenAI SDK (also used for Groq/GitHub/Ollama) |

### trading-bot (services/trading-bot)
| Package | Version | Why |
|---------|---------|-----|
| @supabase/supabase-js | ^2.49.0 | State persistence, rule config |
| dotenv | ^16.4.0 | Environment variable loading |
| ws | ^8.18.0 | Helius WebSocket client |

### agent-gateway (services/agent-gateway)
| Package | Version | Why |
|---------|---------|-----|
| express | ^4.21.0 | HTTP API server |
| openai | ^4.77.0 | LLM client (Ollama/Groq/GitHub/OpenAI) |
| helmet | ^8.0.0 | Security headers |
| cors | ^2.8.5 | Cross-origin access |
| dotenv | ^16.4.7 | Environment loading |

### shared-types (packages/shared-types)
| Package | Version | Why |
|---------|---------|-----|
| typescript | ^5.7.0 | Type definitions only |

---

## 3. External Services & API Keys

| Service | Env Var | Plan | Rate Limit | Used By |
|---------|---------|------|-----------|---------|
| **Helius** | `HELIUS_API_KEY`, `HELIUS_WS_URL` | Developer | 50 RPS RPC, 5 WS streams | trading-bot |
| **Jupiter** | `JUPITER_API_KEY` | Free+Key | 1 RPS keyed + 0.5 RPS keyless | ops-console, trading-bot |
| **Supabase** | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | Free | 500 req/sec pooled | ALL services |
| **Groq** | `GROQ_API_KEY` | Free | 30 RPM | ops-console AI chat |
| **GitHub Models** | `GITHUB_TOKEN` | Free | 15 RPM | ops-console AI fallback |
| **Ollama** | `OLLAMA_BASE_URL` | Local | Unlimited | agent-gateway, ops-console |
| **OpenAI** | `OPENAI_API_KEY` | Paid | Per plan | last-resort fallback |
| **Vercel** | Vercel Dashboard | Hobby/Pro | N/A | ops-console hosting |
| **Sentry** | `SENTRY_DSN` | Optional | N/A | Error tracking |
| **Slack** | `SLACK_WEBHOOK_URL` | Optional | N/A | Alert webhook |
| **Discord** | `DISCORD_WEBHOOK_URL` | Optional | N/A | Alert webhook |
| **Telegram** | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional | N/A | Alert bot |

---

## 4. Supabase Tables (11 tables, 7 migrations)

| Table | Purpose | Key Columns |
|-------|---------|-------------|
| `watchlists` | Tokens to monitor | token_mint, symbol, token_tier (A/B/C), auto_trade_allowed |
| `strategy_rules` | Trade triggers | token_mint, mode, trigger_type, threshold, action_type, cooldown_ms |
| `market_events` | Raw Helius events | token_mint, event_type, payload (jsonb) |
| `candles_1s` | 1-second OHLCV bars | token_mint + bucket_start (PK), open/high/low/close/volume |
| `execution_attempts` | Trade log | token_mint, side, status, signature, dry_run |
| `incident_log` | System events | severity, title, details (jsonb) |
| `positions` | Open/closed trades | entry_price, current_price, pnl_usd, pnl_pct, status |
| `bot_settings` | Runtime KV config | key (PK), value (jsonb) |
| `agent_conversations` | Chat history | session_id, role, content, mode, provider |
| `agent_memories` | Learned facts | category, subject, importance, tags[] |
| `agent_context` | State snapshots | context_type, data (jsonb) |
| `agent_tasks` | Cross-machine job queue | task_type, command, status, claimed_by, stdout/stderr |

---

## 5. API Routes (ops-console)

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/agent/chat` | GET | Provider status check |
| `/api/agent/chat` | POST | AI chat (routed through provider chain) |
| `/api/agent/chat` | PUT | Hot-swap provider/model/key (no restart) |
| `/api/chart/stream` | GET (SSE) | Real-time price stream (1-4s intervals) |
| `/api/chart/spot` | GET | Instant Jupiter spot price |
| `/api/jupiter/quote` | GET | Swap quote (inputMint, outputMint, amount) |
| `/api/rules` | GET/POST/PATCH/DELETE | CRUD strategy rules |
| `/api/settings` | GET/PATCH | Bot config KV store |
| `/api/trade/execute` | POST | Execute trade intent |
| `/api/wallet/balances` | GET | Multi-wallet SOL/token balances |
| `/api/wallet/send` | POST | Send transaction (stub) |
| `/api/wallet/transfer` | POST | Internal wallet transfer (stub) |
| `/api/watchlist` | GET | List watched tokens |
| `/api/positions` | GET | Open/closed positions with PnL |

---

## 6. CLI Tools Required on Headless Machine

### System-level (Windows host)
| Tool | Install | Purpose |
|------|---------|---------|
| Node.js 20 LTS | `nvm install 20` | Runtime for all services |
| pnpm 10 | `npm i -g pnpm` | Package manager (workspace) |
| Git | pre-installed or `winget install Git.Git` | Source control |
| Docker Desktop | installed | Future containerization |
| Ollama | `winget install Ollama.Ollama` | Local LLM inference |
| VS Code (CLI) | `winget install Microsoft.VisualStudioCode` | Remote development |

### WSL2 (Ubuntu)
| Tool | Install | Purpose |
|------|---------|---------|
| Solana CLI | `sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"` | Wallet ops, program deploy, RPC |
| spl-token | comes with Solana CLI | SPL token operations |
| Anchor CLI | `cargo install --git https://github.com/coral-xyz/anchor avm` | Program framework (if needed) |
| Rust + Cargo | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` | Build Solana programs |
| Node.js 20 | `curl -fsSL https://deb.nodesource.com/setup_20.x \| sudo bash -` | Shared runtime |

### Supabase CLI (either host or WSL)
| Tool | Install | Purpose |
|------|---------|---------|
| Supabase CLI | `npm i -g supabase` or `scoop install supabase` | Run migrations, manage schema |

---

## 7. Scripts Inventory

| Script | Purpose |
|--------|---------|
| `scripts/migrate.ps1` | Push/status/create Supabase migrations |
| `scripts/bootstrap-headless.ps1` | Full OS-level setup for headless machine |
| `scripts/setup-headless.ps1` | Service-level provisioning |
| `scripts/configure-ssh-host.ps1` | SSH key config for remote access |
| `scripts/seed-ollama-context.ps1` | Feed codebase context to Ollama |
| `scripts/remote-dispatch.ps1` | Send commands to headless agent-gateway |
| `scripts/generate-wallet.ts` | Generate Solana keypairs |

---

## 8. Ports Map

| Port | Service | Machine |
|------|---------|---------|
| 3100 | ops-console (Next.js) | Primary |
| 4400 | agent-gateway (Express) | Headless |
| 11434 | Ollama (LLM) | Headless |
| 54321 | Supabase local (if running) | Either |

---

## 9. Data Flow: Trade Execution (hot path)

```
Helius WS → trading-bot
  ├─ parse trade event
  ├─ update 1s candle (in-memory)
  ├─ evaluate strategy_rules
  │   ├─ observe → log only
  │   ├─ alert → notify (Slack/Discord/Telegram)
  │   └─ auto → fetch Jupiter quote → sign tx → submit
  ├─ log execution_attempt to Supabase
  └─ update position if fill confirmed
```

**Latency budget:** Helius event → Jupiter quote → tx submit < 400ms target

---

## 10. Security Boundaries

| Boundary | Rule |
|----------|------|
| Wallet keypairs | PRIMARY machine `.env.local` ONLY — never on headless, never in git |
| Agent gateway | Bearer token auth, 30 req/min rate limit, dangerous command blocklist |
| System agent | Can run OS commands but CANNOT read `.env`, `wallet.json`, or secrets |
| Project agent | Read-only codebase access, no write, no execute |
| Supabase | RLS enabled, service_role key for backend only, anon key for frontend reads |
| Git | `.gitignore` verified clean — no secrets in history |
| Trade execution | `dry_run=true` default, `max_trade_size_sol=0.1` cap |
