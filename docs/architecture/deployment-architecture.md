# KnighTrader Deployment Architecture

> ⚠️ **SUPERSEDED 2026-04-21.** This document describes the v1 topology
> (three independent machines with PRIMARY holding keys). The real
> architecture as of 2026-04-21 is **v2 — TEO is the 24/7 trader, the
> laptop/phone/Vercel are viewers**. Canonical reference:
> [`docs/ARCHITECTURE-V2.md`](../ARCHITECTURE-V2.md).
>
> This file is preserved as historical context. All contradictions resolve
> in favor of `ARCHITECTURE-V2.md`.

## Topology — 3 Machines, 3 Roles (v1 — historical)

```
┌─────────────────────────────────────────────────────────────────┐
│  PRIMARY MACHINE  (your dev PC)                                 │
│  ┌──────────────────┐  ┌──────────────────────────────────────┐ │
│  │  Ops-Console UI  │  │  Trading Bot (Node.js)               │ │
│  │  localhost:3100   │  │  Pure deterministic hot path         │ │
│  │  Next.js 15      │  │  NO LLM in loop — NEVER lagged      │ │
│  │  Agent Chat      │  │  Ingest → Candle → Rules → Execute  │ │
│  │  (7 AI providers)│  │  Websocket + Jupiter + Supabase      │ │
│  └────────┬─────────┘  └──────────────────────────────────────┘ │
│           │                                                      │
│           │  Supabase (shared state)                             │
│           │  Jupiter Price API                                   │
│           │  Cloud AI providers (Groq/xAI/OpenAI/etc.)         │
└───────────┼──────────────────────────────────────────────────────┘
            │
            │ HTTP (LAN only, port 4400)
            │ Authorization: Bearer <key>
            ▼
┌─────────────────────────────────────────────────────────────────┐
│  TEO  (headless Windows 11 — Ryzen 3 2200G, 32GB RAM)          │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │  Agent Gateway (Node.js, port 4400)                       │ │
│  │  ├── POST /api/system  → System Agent (OS control)        │ │
│  │  ├── POST /api/project → Project Agent (codebase reader)  │ │
│  │  └── GET  /api/health  → Health check                     │ │
│  │                                                            │ │
│  │  Groq Cloud (llama-3.3-70b-versatile, ~0.8-3.5s)         │ │
│  │  Ollama fallback (qwen2.5:7b, CPU-only, ~60-120s)        │ │
│  └────────────────────────────────────────────────────────────┘ │
│  Purpose: Remote system inspection + codebase Q&A              │
│  Groq = default (fast). Ollama = offline fallback.            │
└─────────────────────────────────────────────────────────────────┘
            │
            │ (optional — Vercel deployment)
            ▼
┌─────────────────────────────────────────────────────────────────┐
│  VERCEL  (optional production deployment)                       │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │  Ops-Console UI (serverless)                              │ │
│  │  ✅ User-mode chat (Groq/xAI/etc. + Supabase tools)      │ │
│  │  ✅ Wallet balances (read-only, public keys only)         │ │
│  │  ✅ Positions, rules, watchlists (Supabase)               │ │
│  │  ✅ Headless agent modes (proxy to TEO)                   │ │
│  │  ❌ Dev-mode filesystem tools (no local disk)             │ │
│  │  ⚠️ Requires tunnel/VPN to reach TEO on LAN              │ │
│  └────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
```

## Golden Rule

> **The trading bot's hot path NEVER touches an LLM.**
> The bot is pure deterministic code: price feed → candle engine → rule evaluator → Jupiter swap.
> AI is advisory only — the agent chat panel, the ops console, the memory system.
> These live in separate processes on separate machines with zero coupling.

## Where Each Service Runs

| Service | Machine | Port | Process | LLM? |
|---------|---------|------|---------|------|
| Ops-Console UI | Primary (dev) or Vercel | 3100 | `pnpm dev` | Cloud providers |
| Trading Bot | Primary (ONLY) | — | `pnpm start` | NEVER |
| Agent Gateway | TEO | 4400 | Scheduled task (auto-restart) | Groq (cloud) + Ollama (fallback) |
| Ollama | TEO | 11434 | System service | — |
| Supabase | Cloud | — | Managed | — |

## Agent Chat — Provider Strategy

The ops-console has **7 built-in AI providers**. Use the right one for the job:

| Provider | Speed | Cost | Best For |
|----------|-------|------|----------|
| **Groq** | ~1-2s | Free | Fast Q&A, price analysis, rule suggestions |
| **xAI (Grok)** | ~2-3s | Paid | Deep reasoning, market analysis |
| **GitHub Models** | ~2-5s | Free | Code questions, general Q&A |
| **Perplexity** | ~3-5s | Paid | Live web search, market news |
| **OpenAI** | ~2-5s | Paid | Complex reasoning |
| **Anthropic** | ~3-8s | Paid | Long analysis, security review |
| **Headless (TEO)** | ~60-120s | Free | System diagnostics, TEO file access |

**Default recommendation**: Set `AGENT_PROVIDER=groq` with a free Groq API key.
Groq serves Llama 3.3 70B at ~500 tok/s — faster than any local model.

## Vercel Deployment (If Needed)

### What Works on Vercel
- User-mode agent chat (all cloud providers)
- Supabase tools (prices, wallets, positions, rules, settings, watchlist)
- Agent memory (save/recall via Supabase)
- Headless agent modes (system/project — proxied to TEO gateway)
- Web search tool

### What Doesn't Work on Vercel
- Dev-mode filesystem tools (`get_codebase_map`, `get_file_content`) — serverless has no project disk
- Local Ollama — use headless-project mode on TEO instead

### Vercel Setup Steps
1. `vercel link` in `/apps/ops-console`
2. Set env vars in Vercel dashboard (SUPABASE_URL, SUPABASE_SERVICE_KEY, GROQ_API_KEY, etc.)
3. **⚠️ DO NOT put wallet PRIVATE KEYS on Vercel** — wallet balance reads use public keys only
4. Set `NEXT_PUBLIC_HEADLESS_URL` to a Cloudflare Tunnel or VPN URL pointing to TEO:4400
5. Set `HEADLESS_KEY` (server-only) to the agent gateway key
6. Deploy: `vercel --prod`

### Local Dev (Recommended for Daily Use)
```powershell
cd apps/ops-console
pnpm dev   # → http://localhost:3100
```
- Full dev-mode with filesystem access
- All providers available
- No wallet key exposure risk

## Process Isolation Proof

```
Trading Bot                     Agent Gateway
─────────────                   ──────────────
• Node.js process               • Node.js process
• Primary machine               • TEO machine
• Reads: Helius WSS, Jupiter    • Reads: Ollama API
• Writes: Supabase only         • Writes: nothing (read-only agents)
• CPU: minimal (event loop)     • CPU: Ollama saturates all 4 cores
• Memory: ~100MB                • Memory: ~6GB (7B model loaded)
• Dependencies: none shared     • Dependencies: none shared
• Network: Helius, Jupiter, RPC • Network: Ollama localhost only
```

**Zero coupling.** They don't share a process, machine, port, dependency, or event loop.
The trading bot cannot be slowed by Ollama inference — they are on different CPUs.

## TEO Gateway — Reliability

The gateway runs as a Windows scheduled task with auto-restart:
- Task name: `AgentGateway`
- Trigger: On logon (auto-starts when iokit logs in)
- Script: `start-gateway.bat` (watchdog loop — restarts on crash)
- Warm-up: Gateway pre-loads model on startup (`keep_alive=60m`)

To manually restart:
```powershell
ssh teo "schtasks /run /tn AgentGateway"
```

To check status:
```powershell
ssh teo "netstat -an | findstr 4400"
```

## Network Requirements

| Connection | Protocol | Direction | Required? |
|------------|----------|-----------|-----------|
| Primary → Supabase | HTTPS | Outbound | Yes |
| Primary → Jupiter | HTTPS | Outbound | Yes |
| Primary → Helius | WSS | Outbound | Yes (trading bot) |
| Primary → Groq/xAI/etc. | HTTPS | Outbound | Yes (agent chat) |
| Primary → TEO:4400 | HTTP | LAN | Optional (headless agents) |
| Primary → TEO:22 | SSH | LAN | Management only |
| TEO → Ollama:11434 | HTTP | Localhost | Yes (agent gateway) |
| Vercel → Supabase | HTTPS | Outbound | If Vercel deployed |
| Vercel → TEO | HTTPS | Tunnel | If headless agents from Vercel |
