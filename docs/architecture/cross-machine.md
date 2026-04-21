# Cross-Machine Architecture

> ⚠️ **SUPERSEDED 2026-04-21.** This document describes the v1 architecture
> (PRIMARY holds keys · TEO is a helper). The real architecture as of
> 2026-04-21 is **v2 — TEO is the 24/7 trader, the laptop/phone/Vercel are
> viewers**. Canonical reference: [`docs/ARCHITECTURE-V2.md`](../ARCHITECTURE-V2.md).
>
> This file is preserved as historical context (how v1 was designed and why
> the mental model evolved). Do NOT use it as source of truth for current
> state. All contradictions resolve in favor of `ARCHITECTURE-V2.md`.

## Overview (v1 — historical)

KnighTrader originally ran across **two machines** with shared state via Supabase.

```
┌─────────────────────────────────────────────────────┐
│  PRIMARY MACHINE (local)                            │
│                                                     │
│  ┌──────────────┐  ┌──────────────┐                │
│  │ ops-console  │  │ market-engine│                │
│  │ (Next.js)    │  │ (bg worker)  │                │
│  │ :3000        │  │              │                │
│  └──────┬───────┘  └──────────────┘                │
│         │                                           │
│         │ POST /api/agent/chat                      │
│         │    → Groq / GitHub / Ollama / OpenAI      │
│         │                                           │
│         │ PUT /api/agent/chat  (hot-swap provider)  │
│         │                                           │
│  ┌──────┴───────┐                                  │
│  │ .env.local   │  ← wallet keys, API keys         │
│  │ (NEVER git)  │    ONLY on this machine           │
│  └──────────────┘                                  │
└──────────┬──────────────────────────────────────────┘
           │
    ┌──────┴──────┐
    │  Supabase   │  ← shared state (both machines read/write)
    │  (cloud)    │
    │             │
    │  Tables:    │
    │  • agent_conversations  — chat history
    │  • agent_memories       — learned facts
    │  • agent_context        — project snapshots
    │  • agent_tasks          — cross-machine job queue
    │  • positions            — portfolio state
    │  • rules / alerts       — trading engine config
    │  • execution_attempts   — tx log
    │  • bot_settings         — config
    └──────┬──────┘
           │
┌──────────┴──────────────────────────────────────────┐
│  HEADLESS MACHINE (remote)                          │
│                                                     │
│  ┌──────────────┐  ┌──────────────┐                │
│  │ agent-gateway│  │ Ollama       │                │
│  │ (Express)    │  │ (local LLM)  │                │
│  │ :4400        │  │ :11434       │                │
│  └──────┬───────┘  └──────────────┘                │
│         │                                           │
│         ├─ POST /api/system   (OS commands)         │
│         ├─ POST /api/project  (codebase read)       │
│         └─ GET  /health                             │
│                                                     │
│  ┌──────────────┐                                  │
│  │ .env         │  ← gateway key, Supabase keys    │
│  │ (NEVER git)  │    NO wallet keys here            │
│  └──────────────┘                                  │
└─────────────────────────────────────────────────────┘
```

## What Goes Where

### In Git (pushed to GitHub)
- All source code (`apps/`, `services/`, `packages/`)
- Supabase migrations (`supabase/migrations/*.sql`)
- Documentation (`docs/`, `AGENTS.md`)
- Scripts (`scripts/`) — no secrets
- Config files (`package.json`, `tsconfig.json`, etc.)
- `.env.example` files (templates only, no real values)

### Local Only (NEVER in git)
- `.env.local` — all API keys (Helius, Jupiter, Groq, GitHub, Supabase)
- `wallet.json` — Solana keypair (PRIMARY machine only)
- Supabase access tokens (`supabase login` stores in ~/.supabase)
- Agent gateway API key (headless machine `.env`)

### Security Rules
1. **Wallet keys** exist ONLY on the primary machine
2. **Headless machine** has NO wallet access — it can analyze code and run OS commands, but cannot sign transactions
3. **Agent gateway** is protected by API key (`KTR_API_KEY` in `.env`)
4. **Supabase service_role key** is on both machines (needed for agent memory/tasks)
5. **All secrets** are in `.gitignore` — verified clean in git history

## Cross-Machine Communication

### Option A: Agent Gateway (real-time, interactive)
Primary machine sends chat messages to headless via HTTP:
```
Primary → POST http://<headless-ip>:4400/api/system
        → POST http://<headless-ip>:4400/api/project
```
Enabled via the "🖥 Remote" toggle in DEV mode.

### Option B: Task Queue (async, fire-and-forget)
Both machines poll Supabase `agent_tasks` table:
```sql
-- Primary dispatches a task
INSERT INTO agent_tasks (source_machine, task_type, command)
VALUES ('primary', 'build', 'pnpm build');

-- Headless claims and executes
UPDATE agent_tasks SET status='claimed', claimed_by='headless'
WHERE status='pending' AND id=<task_id>;
```

### Transferring Files to Headless
1. **Git pull** — headless clones the same repo, runs `git pull`
2. **SSH/SCP** — for one-off file transfers: `scp file.txt headless:/path/`
3. **Supabase** — for structured data (agent memories, tasks, positions)

## Provider Selection

```
User selects & locks a provider via Settings panel (⚡):

  Groq:       https://api.groq.com/openai/v1      (30 RPM free)
  GitHub:     https://models.github.ai/inference/v1 (15 RPM free)
  Ollama:     http://127.0.0.1:11434/v1            (unlimited, local)
  OpenAI:     https://api.openai.com/v1             (paid)
  xAI (Grok): https://api.x.ai/v1                  (paid)
  Perplexity: https://api.perplexity.ai             (paid, search-augmented)
  Anthropic:  https://api.anthropic.com/v1          (paid, deep reasoning)

Selection is explicit — user picks ONE provider and enters their API key.
On send failure → auto-fallback to other configured providers.
Hot-swap via PUT /api/agent/chat or Settings panel (⚡).
DEV mode is PIN-gated (NEXT_PUBLIC_DEV_PIN in .env.local).
```

## Migration Workflow

```powershell
# Check status
.\scripts\migrate.ps1 -Status

# Preview what would run
.\scripts\migrate.ps1

# Apply to Supabase
.\scripts\migrate.ps1 -Apply

# Create new migration
.\scripts\migrate.ps1 -NewMigration "add_alerts_history"
```

## Headless Machine: Runtime Stack

The headless box runs **Windows** with **WSL2 (Ubuntu)** and **Docker Desktop**.

### Why WSL2 is Required
Solana CLI (`solana`, `spl-token`, `anchor`) only ships Linux binaries.
All Solana program builds, wallet CLI ops, and on-chain interactions go through WSL2.

### What Runs Where

| Layer | Runs On | Services |
|-------|---------|----------|
| **Node.js services** | Windows (native) | trading-bot, agent-gateway |
| **Ollama** | Windows (native) | Local LLM on port 11434 |
| **Solana CLI** | WSL2 (Ubuntu) | solana, spl-token, anchor, cargo |
| **Docker** | Windows (Docker Desktop) | Future: containerized services |
| **VS Code Server** | Windows | `code tunnel` for unattended remote dev |

### Unattended Operation (No Monitor/Keyboard)

The headless machine must operate without human interaction.
Access methods, ranked by capability:

1. **VS Code Remote Tunnel** (`code tunnel`) — Full IDE experience from any machine.
   Runs as a Windows service. No port forwarding needed (uses GitHub auth).
   ```powershell
   # One-time setup (requires monitor for initial GitHub auth)
   code tunnel --accept-server-license-terms
   # Then register as Windows service:
   code tunnel service install
   ```

2. **Agent Gateway API** (`:4400`) — Programmatic access from ops-console.
   System Agent can run commands, Project Agent can read/search code.
   Accessed via DEV mode → Remote toggle in the UI.

3. **SSH** — Direct terminal access for manual intervention.
   ```powershell
   ssh headless-ktr   # uses config from configure-ssh-host.ps1
   ```

4. **Supabase Task Queue** — Fire-and-forget async jobs.
   Primary inserts task → headless polls and executes → result in stdout/stderr columns.

### Trust & Permissions
The headless machine auto-executes received tasks. It does NOT prompt for confirmation.
- System Agent: blocked from reading secrets, `.env`, wallet files
- Project Agent: read-only, cannot write or execute
- Trading bot: executes trades only when `dry_run=false` and rules match
- All actions are logged to Supabase (`agent_tasks`, `execution_attempts`)

### AI Agent Maintenance Jobs
Agents on the headless machine can be scheduled to:
- Run `git pull` and rebuild on new commits
- Scan for dependency updates (`pnpm audit`)
- Purge stale data (`RETENTION_HOURS` cleanup)
- Health-check all services and restart if down
- Security scan (Snyk/audit) on schedule
- Report status to Supabase/Slack/Discord
