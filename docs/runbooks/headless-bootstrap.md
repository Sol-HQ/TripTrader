# Headless Machine Bootstrap — KnighTrader Agent Stack

> ⚠️ **SUPERSEDED 2026-04-21.** This document was written for the v1
> architecture, where TEO was a "helper" with no keys and no ops-console.
> Under v2, TEO is the **primary 24/7 trader** that runs both the
> agent-gateway AND the ops-console, holds wallet keys, and signs trades.
> Canonical reference: [`docs/ARCHITECTURE-V2.md`](../ARCHITECTURE-V2.md).
>
> The v2 bootstrap script is **Rail 0.C** (`scripts/teo-bootstrap.ps1`) —
> scheduled for the next code session. Until that ships, this v1 runbook
> still contains useful install steps for Node/Git/pnpm/Ollama; follow only
> the general-tooling sections and **ignore any step that says "keys stay
> on PRIMARY"** — under v2 the wallet keys are entered on TEO via the
> Wallet Setup UI panel (Rail 0.B), not written by hand.
>
> All contradictions resolve in favor of `ARCHITECTURE-V2.md`.

## 1. Hardware & OS Requirements (v1 — mostly still applicable)

> Complete zero-to-running guide for the Ryzen headless box. Covers ALL OS-level
> dependencies, VS Code extensions, background services, cross-machine communication,
> and project setup. An automated script handles most of this — see Section 2.

---

| Component | Minimum | Ryzen Box Actual |
|-----------|---------|------------------|
| OS | Windows 10 22H2+ or Windows 11 | Windows 10/11 |
| CPU | 4 cores | Ryzen 3 2200G (4C/4T) |
| RAM | 16 GB | 32 GB |
| Storage | 50 GB free | SSD recommended |
| GPU | Not required (Vega 8 = no ROCm) | Vega 8 (CPU-only AI) |
| Network | LAN access to primary machine | Same subnet |

---

## 2. Automated Bootstrap Script

The script installs everything. Run as Administrator:

```powershell
# Open PowerShell as Administrator, then:
cd F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack
.\scripts\bootstrap-headless.ps1
```

**What it installs** (8 phases):

| Phase | What | Details |
|-------|------|---------|
| 1 | Windows features | OpenSSH Server, Developer Mode, execution policy |
| 2 | Core programs (winget) | Node.js 20 LTS, Git, VS Code Insiders, PowerShell 7, Ollama, Python 3.13, Windows Terminal, fzf, bat, ripgrep, zoxide |
| 3 | Node.js ecosystem | pnpm 10 (corepack), tsx, turbo, vercel CLI, supabase CLI |
| 4 | Rust & Solana | Rust (rustup), Solana CLI (Agave), Anchor CLI (avm) |
| 5 | VS Code extensions | 37 extensions (Copilot, TypeScript, Solana, Supabase, Remote-SSH, GitLens, etc.) |
| 6 | Git & SSH | SSH key generation, git config, GitHub access |
| 7 | Background services | Ollama model pull (llama3.1:8b), LAN binding, firewall rules, SSH agent |
| 8 | Project workspace | Git clone, pnpm install |

---

## 3. What the Script Does NOT Do (Manual Steps)

These require human action:

### 3a. Add SSH Key to GitHub

After the script generates an SSH key, add the public key to GitHub:
1. Copy the key printed by the script (or `cat ~/.ssh/id_ed25519.pub`)
2. Go to https://github.com/settings/ssh/new
3. Paste and save

### 3b. Copy Environment Files

Transfer `.env` files from the primary machine. **Never send as plaintext.**

```powershell
# FROM PRIMARY MACHINE — copy via scp:
$headless = "chris@192.168.1.100"  # ← replace with actual IP
scp .env "${headless}:F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack\.env"
scp apps\ops-console\.env.local "${headless}:F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack\apps\ops-console\.env.local"
scp services\trading-bot\.env "${headless}:F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack\services\trading-bot\.env"
```

Required env files:
- `/.env` — Helius, Supabase, retention settings
- `/apps/ops-console/.env.local` — Jupiter, wallets, AI providers, RPC URLs
- `/services/trading-bot/.env` — Helius WSS, Supabase connection

### 3c. Set Headless IP on Primary Machine

```powershell
# On primary machine — set permanently:
[System.Environment]::SetEnvironmentVariable("HEADLESS_HOST", "chris@192.168.1.100", "User")

# Or per-session:
$env:HEADLESS_HOST = "chris@192.168.1.100"
```

### 3d. Configure Git Identity

```powershell
git config --global user.name "Your Name"
git config --global user.email "your@email.com"
```

---

## 4. Complete Dependency Inventory

### OS-Level Programs

| Program | Purpose | Install Method | Background? |
|---------|---------|---------------|-------------|
| Node.js 20 LTS | JavaScript runtime | winget | No |
| Git 2.49+ | Version control | winget | No |
| VS Code Insiders | Editor + Copilot host | winget | No |
| PowerShell 7 | Modern shell | winget | No |
| Windows Terminal | Terminal multiplexer | winget | No |
| Python 3.13 | Scripting, Supabase CLI dep | winget | No |
| Rust (rustup) | Solana/Anchor toolchain | rustup | No |
| Solana CLI | On-chain interaction | Agave installer | No |
| Anchor CLI | Solana framework | cargo (avm) | No |
| Ollama | Local LLM inference | winget | **YES** — port 11434 |
| OpenSSH Server | Remote access from primary | Windows capability | **YES** — port 22 |
| fzf | Fuzzy finder | winget | No |
| ripgrep | Fast code search | winget | No |
| bat | File viewer | winget | No |
| zoxide | Smart directory jumps | winget | No |

### Node.js Global Tools

| Tool | Purpose | Install |
|------|---------|---------|
| pnpm 10 | Package manager | corepack |
| tsx | TypeScript executor | pnpm add -g |
| turbo | Monorepo build orchestrator | pnpm add -g |
| vercel | Vercel deployment CLI | pnpm add -g |
| supabase | Database migrations CLI | pnpm add -g |

### VS Code Extensions (37 total)

| Category | Extensions |
|----------|-----------|
| Copilot | copilot-chat, pull-request-github, github-actions |
| Languages | typescript-next, eslint, prettier, rust-analyzer, python, powershell, toml, yaml |
| Solana/Web3 | solana (ackeeblockchain), solana-vs-code-extension-pack, anchor |
| Database | supabase-extension, postgrestools |
| Remote Dev | remote-ssh, remote-ssh-edit, remote-explorer, remote-server |
| Docker | vscode-docker |
| Productivity | gitlens, better-comments, errorlens, dotenv, path-intellisense, npm-intellisense, dependi, markdown-all-in-one, code-spell-checker, console-ninja |
| Security | snyk-vulnerability-scanner |
| AI | windows-ai-studio, vscode-speech, vscode-websearchforcopilot |

### Background Services

| Service | Port | Auto-start | Purpose |
|---------|------|-----------|---------|
| OpenSSH Server (sshd) | 22 | Yes | VS Code Remote-SSH from primary |
| Ollama | 11434 | Yes (tray) | Local LLM, LAN-accessible |
| SSH Agent | — | Yes | Key management |

### Firewall Rules Created

| Rule | Port | Protocol | Direction |
|------|------|----------|-----------|
| OpenSSH Server | 22 | TCP | Inbound |
| Ollama LLM Server | 11434 | TCP | Inbound |

---

## 5. Cross-Machine Communication

### Option A: VS Code Remote-SSH (Recommended)

The primary way to work across machines. From your primary workstation:

1. **Ctrl+Shift+P** → "Remote-SSH: Connect to Host"
2. Enter: `chris@<headless-ip>` (e.g., `chris@192.168.1.100`)
3. VS Code opens a new window connected to the headless machine
4. Copilot runs in that window with full access to the remote filesystem
5. You can have TWO Copilot conversations — one local, one remote

```
┌─────────────────┐         SSH          ┌─────────────────┐
│ Primary Machine  │◄───────────────────►│  Headless Ryzen  │
│                  │                      │                  │
│ VS Code Window 1 │                      │ VS Code Server   │
│ (local workspace)│                      │ (remote workspace)│
│ + Copilot Chat   │                      │ + Copilot Chat   │
│                  │                      │                  │
│ Port 3000 (UI)   │                      │ Port 3001 (UI)   │
│                  │                      │ Port 11434 (LLM) │
└─────────────────┘                      └─────────────────┘
```

### Option B: Remote Dispatch Script

Quick commands without opening a full remote session:

```powershell
# From primary machine:
.\scripts\remote-dispatch.ps1 -Action status      # Check headless state
.\scripts\remote-dispatch.ps1 -Action build        # Typecheck + Next.js build
.\scripts\remote-dispatch.ps1 -Action start-bot    # Start trading bot
.\scripts\remote-dispatch.ps1 -Action stop-bot     # Kill node processes
.\scripts\remote-dispatch.ps1 -Action start-ui     # Start Next.js on port 3001
.\scripts\remote-dispatch.ps1 -Action pull         # Git pull + pnpm install
.\scripts\remote-dispatch.ps1 -Action ollama-status # Check Ollama models
.\scripts\remote-dispatch.ps1 -Command "any powershell command here"
```

### Option C: Supabase Task Queue (Agent-to-Agent)

For autonomous agent coordination, both machines poll a shared `agent_tasks`
table in Supabase (migration: `002_agent_tasks.sql`):

```
Copilot on Primary → INSERT task → Supabase agent_tasks → Headless polls → Executes → Updates result
```

- Atomic task claiming with `SELECT ... FOR UPDATE SKIP LOCKED`
- Heartbeat-based timeout recovery
- Service-role only (RLS locked)
- Task types: `build`, `typecheck`, `pull`, `start-bot`, `stop-bot`, `ollama`, `custom`

### Option D: Shared Ollama (AI Offloading)

Point primary machine's Ollama config to the headless box for background AI:

```powershell
# On primary machine's .env.local:
OLLAMA_BASE_URL=http://192.168.1.100:11434
OLLAMA_MODEL=llama3.1:8b
```

This offloads background tasks (rule summaries, alert formatting, analysis)
to the Ryzen's CPU while Groq handles real-time chat on the primary.

---

## 6. Verify Everything Works

### On the headless machine

```powershell
# System tools
node --version        # v20.x
pnpm --version        # 10.x
git --version         # 2.49+
rustc --version       # 1.86+
python --version      # 3.13+
ollama list           # llama3.1:8b

# Project
cd F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack
pnpm install
cd services\trading-bot; pnpm typecheck
cd ..\..\apps\ops-console; pnpm exec next build

# Services
Get-Service sshd | Select-Object Status    # Running
Test-NetConnection -Port 11434 -ComputerName localhost  # Ollama
```

### From the primary machine

```powershell
# SSH connectivity
ssh chris@192.168.1.100 "hostname; node --version"

# Remote dispatch
.\scripts\remote-dispatch.ps1 -Action status

# Ollama over LAN
curl http://192.168.1.100:11434/api/tags

# VS Code Remote-SSH
# Ctrl+Shift+P → Remote-SSH: Connect to Host → chris@192.168.1.100
```

---

## 7. Ongoing Workflow

### Daily routine

```powershell
# On primary: push changes
git add -A; git commit -m "description"; git push

# On headless (or via remote-dispatch):
git pull origin main; pnpm install
```

### Agent handoff between machines

Both machines share the same:
- **Git repo** (push/pull via GitHub)
- **Supabase database** (same project, same data)
- **Copilot memories** (synced via GitHub account)
- **Agent task queue** (Supabase `agent_tasks` table)

To continue work from primary → headless (or vice versa):
```
"Read the work order and continue where we left off"
```

### Ollama model management

```powershell
# On headless:
ollama pull qwen2.5-coder:14b     # ~9GB, better for code tasks
ollama pull llama3.1:8b            # ~4.7GB, general purpose
ollama pull nomic-embed-text       # ~274MB, for RAG/embeddings
ollama list                         # See installed models
ollama ps                          # See running models
```

---

## 8. Solana CLI Setup

```powershell
# Set to devnet for testing
solana config set --url devnet

# Generate a new devnet testing wallet (or import existing)
solana-keygen new --outfile ~/.config/solana/devnet-test.json

# Fund devnet wallet
solana airdrop 2

# Verify
solana balance
solana config get
```

---

## 9. Troubleshooting

| Problem | Fix |
| ------- | --- |
| Port 3000 in use | `Get-Process -Name node \| Stop-Process -Force` |
| pnpm not found | `corepack enable` then retry |
| TypeScript errors | `pnpm install` in the failing workspace |
| Supabase connection refused | Check `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` |
| Jupiter 429 | Rate limit hit — dual-bucket handles backoff automatically |
| Helius 429 | Reduce `jupiterPollMs` or check plan credits |
| "Module not found" | Delete `node_modules` and `pnpm install` |
| Hydration errors | Clear `.next` cache: `Remove-Item -Recurse .next` |
| SSH "Connection refused" | Run `Start-Service sshd` on headless, verify firewall |
| Ollama "connection refused" | Run `ollama serve` or restart Ollama from system tray |
| VS Code Remote-SSH hangs | Kill remote VS Code server: `ssh user@host "pkill -f vscode-server"` |
