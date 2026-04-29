# BUILD HISTORY — KnighTrader Solana Trading Terminal

> Complete record of what was built, why, when, and what's left.
> This file is the single source of truth for project history and current state.

---

## Table of Contents

1. [Project Overview](#project-overview)
2. [Two-Machine Architecture](#two-machine-architecture)
3. [Session Log](#session-log)
4. [TEO Setup (Headless Machine)](#teo-setup-headless-machine)
5. [Agent Architecture](#agent-architecture)
6. [Security Model](#security-model)
7. [What's Running](#whats-running)
8. [What's Next](#whats-next)
9. [Hindsight & Lessons Learned](#hindsight--lessons-learned)
10. [Task Scheduler Notes](#task-scheduler-notes)

---

## Project Overview

**KnighTrader** is a Solana trading terminal with a web UI, rule engine, multi-provider AI chat, and distributed agent system.

| Field | Value |
|-------|-------|
| Repo | `Sol-HQ/TripTrader` |
| Branch | `main` |
| Stack | Next.js 15, React 19, TypeScript, Supabase, Ollama, Express |
| Monorepo | pnpm workspaces |
| UI | `apps/ops-console/` — App Router + 7 provider chat |
| Bot | `services/trading-bot/` — consolidated ingest + market + rules + execution |
| Gateway | `services/agent-gateway/` — Express API, System + Project agents |
| Types | `packages/shared-types/` |
| DB | Supabase (cloud-hosted, RLS policies) |
| Deployment | Vercel (UI), headless machine (agent gateway + Ollama) |

---

## Two-Machine Architecture

```
┌─────────────────────────────────┐     ┌─────────────────────────────────┐
│   PRIMARY MACHINE               │     │   TEO (HEADLESS)                │
│   (development + deployment)    │     │   (background agent worker)     │
│                                 │     │                                 │
│   OS: Windows                   │     │   OS: Windows 11 Home           │
│   IP: 192.168.100.116           │     │   IP: 192.168.100.150           │
│                                 │     │   Host: TEO / iokit             │
│   ┌─────────────────┐           │     │                                 │
│   │ ops-console     │──HTTP────────────→  Agent Gateway :4400           │
│   │ (Next.js UI)    │           │     │   ├── System Agent              │
│   │ Vercel deploy   │           │     │   └── Project Agent             │
│   └─────────────────┘           │     │                                 │
│                                 │     │   Ollama :11434                 │
│   .env.local (ALL secrets)      │     │   ├── qwen2.5:14b (9GB)        │
│   wallet private keys           │     │   └── llama3.1:8b (5GB)        │
│   Jupiter execution             │     │                                 │
│   rule engine                   │     │   SSH :22 (key auth)            │
│                                 │     │   Parsec (remote desktop)       │
│   SSH → TEO                     │     │   VS Code Tunnel                │
│   VS Code (primary editor)      │     │                                 │
└────────────┬────────────────────┘     └────────────┬────────────────────┘
             │                                       │
             └─────────── Supabase (cloud) ──────────┘
                          shared state
```

### What Lives Where

| Item | Primary | TEO (Headless) |
|------|---------|---------------|
| Repo (git clone) | ✅ | ✅ (synced via git pull) |
| `.env.local` (secrets) | ✅ (all keys) | ✅ (gateway key + Supabase only) |
| Wallet private keys | ✅ | ❌ NEVER |
| Agent Gateway | ❌ | ✅ (port 4400) |
| Ollama | optional | ✅ (port 11434) |
| Next.js UI | ✅ (dev + Vercel) | ❌ |
| SSH access | outbound to TEO | inbound from primary |
| Parsec | client | host |

### Network Connectivity

| From → To | Protocol | Port | Auth |
|-----------|----------|------|------|
| Primary → TEO | SSH | 22 | Ed25519 key |
| Primary → TEO | HTTP | 4400 | Bearer token (timingSafeEqual) |
| Primary → TEO | Parsec | — | Parsec account |
| Both → Supabase | HTTPS | 443 | Service key |
| TEO → Ollama | HTTP | 11434 | localhost only |

---

## Session Log

### Session 2026-04-22 — Optimus / Cursor handoff, extension parity, knightrader.space (see commit on `main`)

**What (high level):** Documented **Optimus (TEO)** as the physical headless host; added **TEO Cursor runbooks** (`docs/TEO-CURSOR-LIVE-FOLDER.md`, `docs/TEO-CURSOR-HEADLESS-INSTALL.md`, paste rules, `docs/PASTE-TEO-EXTENSIONS-INSTALL.ps1`, `.vscode/extensions.json`, `.cursor/rules/teo-headless-station.mdc`); **Cursor vs VS Code** extension parity with Visual Studio Marketplace links (`docs/EXTENSIONS-CURSOR-AND-VSCODE.md`); clarified that handoff files live **in git** on `main`, not “local only.” Operator purchased **`knightrader.space`**, moved **DNS to Cloudflare** (nameservers `bill.ns.cloudflare.com`, `lorna.ns.cloudflare.com` from Vercel registrar), zone **Active**; next operator steps: **Zero Trust tunnel** public hostname to **`http://127.0.0.1:3100`**, Vercel **`TRADING_HOST_API_BASE` / `TEO_OPS_CONSOLE_URL`**, `SITE_PIN` match. Consolidated narrative: **`docs/Optimist-Transition.md`**.

**Why:** Reproducible setup on the headless box without relying on chat history; single **handoff** file for the other machine; domain ownership enables stable `https://ops.knightrader.space`-style origin for Vercel preflight / trading host proxy (see `lib/trading-host-proxy.ts`).

**Supabase / Rust / stack:** No migration authored in this session thread; **GitHub** = push `main` so Optimus `git pull` matches laptop. **“Ressel”** (as spoken) not applicable—no new Rust tooling in this handoff.

**Where we stand:** Cloudflare **protects** the zone; **tunnel route** + **:3100** on **Optimus** + **Vercel env** remain to validate end-to-end (checklist in `docs/Optimist-Transition.md`).

---

### Session 1 — Foundation (commits 9d9f817 → 05ff5dd)

**What:** Initial project scaffold, rule engine, Jupiter integration, provider fallback chain.
- pnpm monorepo structure
- Next.js 15 ops-console with App Router
- Multi-provider AI chat (Groq, GitHub, Ollama, OpenAI)
- Rule engine: price_drop/rise_pct, volume_surge, price_above/below
- Jupiter swap API with dual-bucket rate limiter
- Helius RPC + websocket streaming
- Supabase schema (migrations, candles, positions, rules)

### Session 2 — Multi-Provider + Agents (commits 50d301a → ec52a8b)

**What:** Agent gateway, PIN gating, wallet lockdown, headless machine concept.
- Agent gateway Express server with System + Project agents
- 7 LLM providers: Ollama, OpenAI, Groq, xAI/Grok, Perplexity, Anthropic, Headless
- Explicit provider selection (no fallback chain)
- Site-wide PIN gate (SitePinGate.tsx) + DEV mode PIN
- Wallet transfers locked to internal wallets only (trading/funding/cold)
- Architecture docs: agent-wiring.md, cross-machine.md, STACK-DEPENDENCIES.md
- bundle-secrets.ps1 for secure .env.local transfer

### Session 4 — Dynamic Token Registry + UI Layout Sweep (2026-04-20)

**What:** Fixed "newly added tokens don't appear anywhere" (BURNIE was in
Supabase `watchlists` but invisible to bot dropdowns, alert forms, and
the header pill row). Also repositioned the Master Clock, shrank header
pills, and landed the Clock Timers feature.

**Why this mattered:** The previous implementation used a hardcoded
`KNOWN_TOKENS` array as the single source of truth for every dropdown.
Adding a token via the sidebar Quick-Add form wrote to Supabase and
showed up in the sidebar, but every other surface read from the
compile-time constant — so custom tokens were effectively ghost entries.

**Changes:**

1. `apps/ops-console/lib/tokens.ts` — now a two-layer registry:
   - Seeds: compile-time `KNOWN_TOKENS` (SOL, USDC, JUP, BONK, RENDER, JTO, PYTH).
   - Runtime: `registerRuntimeTokens()` + pub/sub + `useTokenRegistry()`
     hook, populated from the Supabase `watchlists` table.
   - `findToken()` / `findTokenBySymbol()` check both layers.
2. `apps/ops-console/app/page.tsx` — new `useEffect` mirrors the
   watchlist state into the runtime registry on every change.
3. `components/AutopilotPanel.tsx`, `components/UserAlertsPanel.tsx`,
   `components/RuleBuilder.tsx` — switched all `KNOWN_TOKENS.map` calls
   to `useTokenRegistry()`. Custom tokens render with a purple-accent
   pill and a ` •` badge in dropdowns.
4. `components/MasterClock.tsx` — anchored top-left. Collapsed state
   snaps below the header; expanded state overlays the KnighTrader logo
   area (semi-transparent + backdrop-blur so the logo still reads).
   Removes the clock from the right side where it was overlapping
   trade/swap buttons.
5. `app/globals.css` — `.token-pill` shrunk (font 12→11, padding
   4px12→3px9), `.header-token-selector` set to `flex-wrap: wrap` so
   N+1 tokens always fit. `.token-pill.custom` purple styling. Removed
   the obsolete `padding-right: 280px` on `.agent-chat-input-row`.
6. Clock Timers: `lib/clock-timers.ts` + `components/ClockTimers.tsx`
   shipped as Rail 11. Wired into both User Pilot and Autopilot as an
   ⏰ Timers sub-tab. Shared store → no duplicate fires.
7. Docs: new `docs/TOKEN-INTEGRATION.md` (full flow + checklist for
   adding/removing a token), new `docs/TIMER-DRIVER-ARCHITECTURE.md`
   (explains how every timer slaves to the Master Clock's
   `Date.now()` anchor — countdowns/stopwatches store absolute start
   timestamps + durations, never decrementing counters).

**Verified:** `pnpm --filter ops-console exec tsc --noEmit` → exit 0.
`ReadLints` across all touched files → no errors.

**Follow-up for future agents:**
- Server-side `agent/chat` tool `get_prices` still uses seed-only tokens.
  Merge it with `watchlists` to give the agent visibility into custom
  tokens (rail: Session 5).
- Add a read-only `GET /api/tokens` endpoint so Vercel mirrors can show
  runtime tokens without needing a client session.

### Session 5 — Jupiter KNIGHT1 / KNIGHT2 split (2026-04-20)

**What:** Second Jupiter API key added (independent free-tier org).
Split the two keys into hard roles end-to-end so data polling can run
at 2 Hz without touching the swap quota, and so the data-only key
physically cannot sign a transaction even if misconfigured.

**Roles (enforced by type + runtime guard):**
- **KNIGHT1** = `JUPITER_KNIGHT1_API_KEY` (back-compat alias
  `JUPITER_API_KEY`). Trade + data fallback. Only key permitted on
  `swap/v2/order` with a taker and `swap/v2/execute`.
- **KNIGHT2** = `JUPITER_KNIGHT2_API_KEY`. **DATA ONLY.** Used for
  `price/v3`, `price/v2`, `tokens/v2/search`. The resolver throws if
  any caller pairs it with `purpose: 'transaction'`.

**New module:** `apps/ops-console/lib/jupiter/keys.ts`
- `resolveJupiterKey({ purpose: 'data' | 'transaction', prefer? })`
- `jupiterAuthHeaders(...)` — drop-in `x-api-key` header builder
- `alternateDataLabel(tick)` — returns `KNIGHT1`/`KNIGHT2` alternately
- `getJupiterKeyStatus()` — never exposes raw key values, feeds the
  Settings panel diagnostic endpoint

**Staggered polling:**
- `app/api/chart/stream/route.ts` now runs at 500 ms when both keys
  are configured; alternates KNIGHT1 on even ticks, KNIGHT2 on odd.
  Collapses to 1 s / 5 s cleanly when fewer keys are set.
- `services/trading-bot/.../dual-bucket.ts` renamed buckets to
  `knight1`/`knight2`. `DualBucketLimiter.acquire()` alternates
  bucket choice instead of preferring one. New explicit
  `acquireKnight1()` for transaction-path callers (when the bot's
  execution layer goes live) and `acquireKnight2()` for data-only.

**Transaction routes locked down:**
- `app/api/jupiter/quote/route.ts` → `purpose: 'transaction'`.
- `app/api/trade/execute/route.ts` (both `/order` and `/execute`
  calls) → `purpose: 'transaction'`.

**UI:** `SettingsPanel` now shows a KNIGHT1 and KNIGHT2 row under
Infrastructure. Each row shows `trade + data ✓` or `data only ✓` in
the correct accent color, plus the org ID on hover. Raw key values
are never sent to the browser.

**Env example updates:**
- `apps/ops-console/.env.example` — new KNIGHT1/KNIGHT2 block with
  placement matrix (TEO vs Vercel vs Laptop).
- `services/trading-bot/.env.example` — minimal KNIGHT1/KNIGHT2 slots.

**Docs:** `docs/JUPITER-KEYS.md` — naming convention, integration
map, staggered polling diagram, rotation playbook, security notes,
and the "adding a third key" procedure.

**Verified:**
- Grep confirms no `process.env.JUPITER_API_KEY` read remains in
  `app/api/**` — all routes route through the resolver.
- Old bucket names (`keyed`/`keyless`) fully retired from live code
  paths. `LegacyBucketKind` type alias remains for safety.

**Follow-up for future agents:**
- When the trading-bot's own execution layer (`services/trading-bot/
  src/execution/jupiter.ts`) starts issuing real HTTP calls, it must
  use `rl.jupiterDual.acquireKnight1()` and KNIGHT1's env key. Do
  not plumb KNIGHT2 into that path.
- Add a server-side smoke test that hits the SettingsPanel keys
  endpoint and asserts both slots report `configured: true` on
  staging before deploying a rotation.
- `apps/ops-console/app/api/agent/chat/route.ts` `get_prices` tool
  still uses the seed KNOWN_TOKENS list. Merge it with runtime
  watchlists so the chat agent sees operator-added tokens.
- Add a read-only `GET /api/tokens` endpoint so Vercel mirrors can
  render the runtime token list without a client session.

### Session 5 addendum — Hardening + Supabase mesh (2026-04-21)

Follow-on sweep after the initial KNIGHT1/KNIGHT2 split committed.
Three concrete fixes landed:

1. **`app/api/chart/stream/route.ts`** — interval ladder rewritten
   as a clear count-based switch. Old ternary had a redundant leaf
   (`anyKey && fast : anyKey` both returning `TICK_INTERVAL_FAST_MS`).
   Cadences unchanged: 500 ms / 1 s / 5 s.
2. **`services/trading-bot/src/rate-limits/dual-bucket.ts`** —
   fairness fix in the blocking fallback. When both buckets are
   empty we now `await` on whichever bucket was preferred *this
   round* rather than always KNIGHT1. Prevents KNIGHT2 from being
   under-used at saturation.
3. **Supabase migration 017** — adds
   `watchlists.{name, decimals, logo_uri, metadata_source, updated_at}`
   + a `before update` touch trigger + a partial index on
   `(token_mint) where auto_trade_allowed = true`. Backfills
   SOL/USDC/USDT. Closes the "decimals live in localStorage only"
   hole that Session 9 introduced — without this, fresh devices
   rendered custom tokens with decimals = 9 (wrong for everything
   but SOL, 1000× amount-scaling hazard on any rule that sizes by
   decimals).
4. **Watchlist write path** — `POST /api/watchlist` and
   `AddTokenForm.tsx` now pass `name`, `decimals`, `logoURI`,
   `metadataSource` from the resolver straight into Supabase.
   `app/page.tsx` runtime-register prefers DB columns over the
   localStorage cache. Cache becomes a transitional fallback.

**Operator must apply migration 017** before the new write path is
exercised, otherwise `POST /api/watchlist` will 500 with a
column-not-found error.

### Session 3 — TEO Setup + Agent Wiring (commits 6f82224 → current)

**What:** Full headless machine bootstrap, SSH setup, agent testing, model upgrade.

#### Steps Done on TEO:
1. ✅ Identified TEO IP: 192.168.100.150
2. ✅ SSH key-based auth set up (administrators_authorized_keys)
3. ✅ Verified all software: Node.js v24.14.1, pnpm 10.33.0, Git 2.53.0, Python 3.13.13, Rust 1.94.1, Solana CLI 3.1.13, Ollama 0.20.7
4. ✅ Verified VS Code + 31 extensions (including Speech for voice)
5. ✅ Cloned repo to `C:\Users\iokit\solana-trading-agent-stack`
6. ✅ Installed dependencies (`pnpm install`)
7. ✅ Installed Parsec (GUI login pending on physical access)
8. ✅ Generated agent-gateway `.env` with API key
9. ✅ Opened firewall ports: 22 (SSH), 4400 (gateway), 11434 (Ollama)
10. ✅ Started agent-gateway, tested both agents via API
11. ✅ Created `start-gateway.bat` startup script
12. ✅ Created `HEADLESS-IDENTITY.md` — machine awareness doc
13. ✅ Created `scripts/headless-health-check.ps1` — service verification
14. ✅ Installed `gh` CLI 2.89.0 on TEO
15. ✅ Pulled `qwen2.5:14b` model (9GB) — faster + better at tool calls
16. ✅ Updated gateway `.env` to use qwen2.5:14b
17. ✅ Hardwired `NEXT_PUBLIC_HEADLESS_URL` / `NEXT_PUBLIC_HEADLESS_KEY` env vars in UI
18. ✅ Enhanced both agent system prompts with identity, expandability, machine specs
19. ✅ Added `read_skill` tool to Project Agent (loads docs/skills/*.md on demand)

#### What Didn't Happen Yet:
- ⏸️ Parsec GUI login (requires physical access to TEO screen)
- ⏸️ Task Scheduler auto-start for agent-gateway (documented below)
- ⏸️ `gh auth login` on TEO (installed but not authenticated)

---

## Agent Architecture

### How They Work (The Simple Version)

There is **ONE Ollama model** (qwen2.5:14b) running on TEO. Two Express endpoints serve it with **different system prompts and tools**:

```
POST /api/system  → System Agent (OS tools: commands, processes, disk, network)
POST /api/project → Project Agent (Code tools: file tree, source, grep, git, skills)
GET  /api/health  → Health check (no auth required)
```

Both endpoints hit the same Ollama instance. The model sees different system prompts and tool definitions depending on which endpoint you call. Think of it as one brain with two work modes.

### Why This Design

- **Security**: System agent can run commands but can't read code deeply. Project agent can read code but can't run commands.
- **Clarity**: The model never has to decide "am I supposed to run an OS command or read a file?" — the tools available tell it.
- **Expandability**: Adding a 3rd agent (e.g., "research agent") = new file, new route, same model.

### Tools per Agent

**System Agent (9 tools):**
| Tool | What It Does |
|------|-------------|
| run_command | Execute PowerShell/bash (with safety blocks) |
| list_processes | Top 30 processes by memory |
| system_info | OS, CPU, RAM, disk, uptime |
| list_files | Browse any directory |
| read_file | Read file contents (≤32KB, security-filtered) |
| service_status | Check port/service |
| search_files | Find files by name pattern |
| disk_usage | Disk space by drive/folder |
| network_info | IPs, open ports, connections |

**Project Agent (9 tools):**
| Tool | What It Does |
|------|-------------|
| get_file_tree | Project structure (depth 3) |
| read_source | Read source file (≤16KB, security-filtered) |
| search_code | Grep for patterns |
| get_git_status | Branch, commits, changes |
| get_migrations | List Supabase migrations |
| get_dependencies | Package.json summaries |
| get_api_routes | Next.js API routes + methods |
| get_components | React components list |
| read_skill | Load skill docs from docs/skills/ |

### Security Constraints (Both Agents)

- **Cannot read**: `.env`, `.pem`, `.key`, wallet files, `id_rsa`, `id_ed25519`
- **Cannot run destructive**: `rm -rf`, `format`, `del /s`, `drop database`, `Stop-Computer`
- **All commands logged**
- **Rate limited**: 30 req/min per IP
- **Auth**: Bearer token, timing-safe comparison (prevents timing attacks)

---

## Security Model

### PIN Gating

| Gate | Purpose | Set In |
|------|---------|--------|
| `SITE_PIN` | Global site access (Vercel deployment) | `.env.local` |
| `NEXT_PUBLIC_DEV_PIN` | DEV mode access (codebase/agent tools) | `.env.local` |

- Site PIN uses `sessionStorage` — survives page refresh, dies on tab close
- DEV PIN unlocks agent mode selector and headless agent tabs

### Wallet Isolation

- **Trading wallet**: hot wallet for Jupiter swaps
- **Funding wallet**: replenishes trading wallet
- **Cold wallet**: manual sweeps only
- **All transfers**: locked to these 3 addresses only. The API route (`/api/wallet/transfer/route.ts`) validates destination against a whitelist.
- **TEO has NO wallet keys**. Zero. It cannot sign anything.

### Agent Gateway Auth

- Bearer token: generated once, stored in `.env` on both machines
- Timing-safe comparison (`crypto.timingSafeEqual`) prevents timing side-channel
- Rate limiting: 30 req/min per IP (in-memory)
- CORS: configurable (default `*`, lock down in production)

---

## What's Running

### On TEO Right Now

| Service | Port | Status |
|---------|------|--------|
| sshd | 22 | ✅ Running (auto-start) |
| ssh-agent | — | ✅ Running (auto-start) |
| Ollama | 11434 | ✅ Running |
| Agent Gateway | 4400 | ⏸️ Manual start (via `start-gateway.bat`) |

### How to Start Everything on TEO

```powershell
# SSH in from primary
ssh teo

# Start Ollama (if not running)
ollama serve

# Start agent gateway
cd C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway
pnpm dev

# Or use the startup script
C:\Users\iokit\start-gateway.bat
```

---

## What's Next

### Immediate (Priority Order)

1. **Git pull on TEO** — sync latest code changes from this session
2. **Restart agent gateway on TEO** — pick up new model (qwen2.5:14b) and code changes
3. **Test upgraded agents** — verify tool calling works with qwen2.5:14b
4. **Parsec GUI login** — requires physical access to TEO once, then remote forever
5. **`gh auth login` on TEO** — enables GitHub operations from headless

### Near-Term

6. **Task Scheduler** — auto-start agent gateway on boot (see notes below)
7. **Trading bot deployment** — services/trading-bot on TEO
8. **Supabase agent_tasks** — polling + execution from TEO
9. **Agent memory persistence** — write back to Supabase agent_memories
10. **Vercel deployment** — ops-console live with PIN gates

### Future

11. **3rd agent** — Research agent for market data fetching
12. **Ollama model upgrade** — when TEO gets a GPU
13. **Rule engine expansion** — more trigger types, backtesting
14. **Mobile responsive** — PWA with push notifications

---

## Hindsight & Lessons Learned

### What Went Well
- **SSH key auth setup** worked smoothly once we found the right path (`administrators_authorized_keys` for admin accounts on Windows)
- **Agent gateway design** — simple Express + Ollama + tool-call loop is surprisingly effective
- **pnpm monorepo** — clean workspace boundaries, shared types work well
- **PIN gating** — simple but effective for personal deployment
- **Model upgrade to qwen2.5:14b** — fits in 30GB RAM on CPU, much better tool-calling than 8B

### What Was Tricky
- **Windows SSH** — admin accounts need keys in `C:\ProgramData\ssh\administrators_authorized_keys`, not `~/.ssh/authorized_keys`
- **SSH quoting** — piping PowerShell commands through SSH from another PowerShell is a quoting nightmare. Better to write a script file on the remote machine.
- **TEO has no F: drive** — the primary machine's path structure doesn't match TEO's. Repo lives at `C:\Users\iokit\solana-trading-agent-stack` on TEO.
- **Ollama 8B model** was slow (~3min per tool call). The 14B is heavier but much smarter — worth the tradeoff on CPU-only.
- **Microsoft account SSH** — if your Windows account is linked to a Microsoft account, the SSH password is your Microsoft password. Key-based auth avoids this entirely.

### What to Watch Out For
- **TEO RAM** — 30GB with two Ollama models loaded (~14GB). If both load simultaneously, it's tight. Ollama unloads idle models automatically.
- **No GPU** — all inference is CPU only. Expect 30-90s per response with 14B model. Acceptable for background work, not for real-time chat.
- **CORS_ORIGIN=*** — fine for LAN, but must be locked down if gateway is ever exposed to internet.
- **Gateway key in localStorage** — cleared on browser data wipe. The `NEXT_PUBLIC_HEADLESS_KEY` env var fallback fixes this.

---

## Task Scheduler Notes

To auto-start the agent gateway on TEO boot (not yet implemented):

### Option 1: Task Scheduler (Recommended)

```powershell
# On TEO, run as Administrator:
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c cd C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway && npx tsx src/index.ts" -WorkingDirectory "C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway"
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId "iokit" -LogonType ServiceAccount -RunLevel Highest

Register-ScheduledTask -TaskName "KnighTrader-AgentGateway" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description "Auto-start KnighTrader Agent Gateway on boot"
```

### Option 2: Windows Service (nssm)

```powershell
# Install nssm (Non-Sucking Service Manager)
scoop install nssm

# Create service
nssm install KnighTrader-Gateway "C:\Program Files\nodejs\node.exe" "C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway\node_modules\.bin\tsx" "src/index.ts"
nssm set KnighTrader-Gateway AppDirectory "C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway"
nssm set KnighTrader-Gateway DisplayName "KnighTrader Agent Gateway"
nssm set KnighTrader-Gateway Start SERVICE_AUTO_START

# Start it
nssm start KnighTrader-Gateway
```

### Option 3: Startup Folder (Simplest)

Put `start-gateway.bat` in `shell:startup`:
```powershell
Copy-Item "C:\Users\iokit\start-gateway.bat" "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\"
```

---

## File Reference

| File | Purpose |
|------|---------|
| `AGENTS.md` | Agent behavior rules and forbidden actions |
| `HANDOFF.md` | Cross-machine sync — latest state and next steps |
| `docs/Optimist-Transition.md` | 2026-04-22+ Optimus/TEO + domain + Cloudflare handoff (append sessions here) |
| `HEADLESS-IDENTITY.md` | TEO machine identity, role, and allowed actions |
| `docs/BUILD-HISTORY.md` | **This file** — complete project history |
| `docs/architecture/agent-wiring.md` | Gateway internals + Mermaid diagrams |
| `docs/architecture/cross-machine.md` | Dual-machine architecture |
| `docs/STACK-DEPENDENCIES.md` | All dependencies with versions |
| `services/agent-gateway/src/index.ts` | Gateway Express server |
| `services/agent-gateway/src/agents/system-agent.ts` | System Agent (OS tools) |
| `services/agent-gateway/src/agents/project-agent.ts` | Project Agent (code tools) |
| `apps/ops-console/components/AgentChat.tsx` | Chat UI + provider settings |
| `apps/ops-console/components/SitePinGate.tsx` | PIN gate component |
| `start-gateway.bat` | TEO startup script (root) |
| `scripts/headless-health-check.ps1` | TEO health verification |
| `scripts/bundle-secrets.ps1` | Secure .env.local bundling |
| `.env.example` | Environment variable template |
| `services/agent-gateway/.env.example` | Gateway-specific env template |

---

## Session 2026-04-28 — Hardening + full audit pass

Operator asked for full-scope stabilization: persistence, throughput, security attack surface, and append-only memory sync.

### Implemented changes

- **Auth coverage:** enforced `requireAuth()` for `GET /api/rules`.
- **Secret boundary tightening:** removed `NEXT_PUBLIC_HEADLESS_KEY` fallback from server resolver (`teo-config` now uses server-only key path).
- **Client auth headers:** preserved header-free `authHeaders()` path so browser-side requests rely on HttpOnly session cookies.
- **Webhook replay mitigation:**
  - GitHub webhook now rejects duplicate `x-github-delivery` IDs in a TTL window.
  - Helius webhook now rejects duplicate payload hashes in a TTL window.
- **Stream throughput fix:** replaced interval-based polling with sequential timeout scheduling in `/api/chart/stream` to prevent overlapping in-flight requests.
- **Self-heal tooling:** added `scripts/tunnel-watchdog.ps1` to recover app/tunnel/url health.

### Operational verification snapshot

- `https://knightrader.space` → HTTP 200
- `https://www.knightrader.space` → HTTP 200
- local app port `3100` reachable
- `cloudflared` service running

### Remaining known items

- Dependency audit still reports moderate transitive advisories (`postcss`, `uuid`) pending controlled dependency upgrades.
- Continue migration away from legacy public env patterns in docs and stale notes.
