# HANDOFF — Cross-Machine Agent Sync

> **This file lives in the repo.** `git pull` on either machine to stay synced.
> Any Copilot agent on any machine can read this to know exactly what's going on.

---

## Current State

| Field | Value |
|-------|-------|
| **Last commit** | this session |
| **Date** | 2026-04-14 |
| **Branch** | `main` |
| **Build** | TS clean |
| **Pushed** | Pending |

## What Just Shipped (this session)

1. **Deployment Architecture Doc** — `docs/architecture/deployment-architecture.md` — full topology: 3 machines, golden rule (no LLM in hot path), process isolation proof, provider strategy, Vercel compatibility matrix.
2. **Gateway Watchdog** — `start-gateway.bat` on TEO now has auto-restart loop. Scheduled task `AgentGateway` triggers on logon.
3. **Agent Test Script** — `scripts/test-agent.mjs` — Node.js script to test both TEO agents end-to-end.
4. **AgentChat Timeout Fix** — Headless fetch now has 5-minute AbortSignal timeout (was infinite).
5. **Model Downgrade to 7B** — TEO runs `qwen2.5:7b` (was 14b). 14b was too slow on Ryzen 3 2200G (CPU-only). 7b responds in ~60-120s.
6. **Gateway Verified** — System agent responds correctly. Health endpoint confirmed ok.

## Key Files Quick Reference

| What | Where |
|------|-------|
| Agent Gateway server | `services/agent-gateway/src/index.ts` |
| System Agent (OS tools) | `services/agent-gateway/src/agents/system-agent.ts` |
| Project Agent (code tools) | `services/agent-gateway/src/agents/project-agent.ts` |
| Chat API (all providers) | `apps/ops-console/app/api/agent/chat/route.ts` |
| Chat UI + provider settings | `apps/ops-console/components/AgentChat.tsx` |
| PIN gate component | `apps/ops-console/components/SitePinGate.tsx` |
| Architecture diagrams | `docs/architecture/agent-wiring.md` |
| Wallet transfer lockdown | `apps/ops-console/app/api/wallet/transfer/route.ts` |
| Rule engine (send locked) | `apps/ops-console/lib/ruleEvaluator.ts` |
| Stack overview | `docs/STACK-DEPENDENCIES.md` |
| Cross-machine arch | `docs/architecture/cross-machine.md` |
| Deployment topology | `docs/architecture/deployment-architecture.md` |

## Required Env Vars (.env.local)

```
# Solana
HELIUS_API_KEY=
HELIUS_RPC_URL=

# Supabase
NEXT_PUBLIC_SUPABASE_URL=
SUPABASE_SERVICE_KEY=

# LLM Providers (add as needed)
OPENAI_API_KEY=
GROQ_API_KEY=
XAI_API_KEY=
PERPLEXITY_API_KEY=
ANTHROPIC_API_KEY=

# Agent Gateway
AGENT_GATEWAY_KEY=
AGENT_GATEWAY_URL=http://<headless-ip>:4400

# Security
SITE_PIN=
NEXT_PUBLIC_DEV_PIN=

# Ollama (headless machine)
OLLAMA_BASE_URL=http://127.0.0.1:11434
SYSTEM_MODEL=qwen2.5:7b
PROJECT_MODEL=qwen2.5:7b

# Headless Gateway (hardwired in UI)
NEXT_PUBLIC_HEADLESS_URL=http://192.168.100.150:4400
NEXT_PUBLIC_HEADLESS_KEY=

# Headless Gateway (hardwired in UI)
NEXT_PUBLIC_HEADLESS_URL=http://192.168.100.150:4400
NEXT_PUBLIC_HEADLESS_KEY=
```

## Headless Machine Checklist

Run this after `git pull` on the headless box:

```powershell
# 1. Pull latest
git pull origin main

# 2. Install deps
pnpm install

# 3. Verify .env.local exists with all keys above
Test-Path .env.local

# 4. Start Ollama (if not running)
ollama serve

# 5. Pull model (if first time)
ollama pull llama3.1:8b

# 6. Start agent gateway
cd services/agent-gateway
pnpm dev
# Should say: Agent Gateway ready on :4400

# 7. Test health
curl http://localhost:4400/api/health

# 8. Test system agent
curl -X POST http://localhost:4400/api/system `
  -H "Authorization: Bearer $env:AGENT_GATEWAY_KEY" `
  -H "Content-Type: application/json" `
  -d '{"message":"what OS am I running?"}'

# 9. Test project agent
curl -X POST http://localhost:4400/api/project `
  -H "Authorization: Bearer $env:AGENT_GATEWAY_KEY" `
  -H "Content-Type: application/json" `
  -d '{"message":"list the API routes"}'
```

## For Any Copilot Agent Reading This

You are working on **KnighTrader** — a Solana trading terminal.

- Read `AGENTS.md` for behavior rules (no silent risk changes, no auto-execute without approval)
- Read `docs/architecture/agent-wiring.md` for the full system diagram
- Read `docs/architecture/cross-machine.md` for how the two machines connect
- The gateway runs on the headless machine, the UI runs on Vercel or locally
- All wallet operations are locked to internal wallets — never add external address sends
- The repo owner is the only user. PIN gates protect public access.

## How To Update This File

After making significant changes on either machine:

1. Update the "Current State" table above
2. Replace "What Just Shipped" with your changes
3. Commit: `git commit -am "docs: update HANDOFF"`
4. Push: `git push origin main`
5. On the other machine: `git pull origin main`

That's it. This file IS the bridge between the two machines.
