# HANDOFF — Cross-Machine Agent Sync

> **This file lives in the repo.** `git pull` on either machine to stay synced.
> Any Copilot agent on any machine can read this to know exactly what's going on.

---

## Current State

| Field | Value |
|-------|-------|
| **Last commit** | `db2d80f` (tag `v1-frozen-2026-04-20` still points at `384cbc9`) |
| **Date** | 2026-04-21 (Session 5 — Rails 3/4/5/6) |
| **Branch** | `main` |
| **Build** | TS clean (apps/ops-console `tsc --noEmit` = exit 0); smoke tests green |
| **Pushed** | Pending operator greenlight — Rails 3/4/5/6 uncommitted |
| **Cursor active** | Yes — Opus 4.7, second co-architect |
| **VS Code/Copilot active** | Dormant (account throttled — see SESSION history) |

## Start Here — The Operator Guide

If you've been away for more than a day, start by reading **[`docs/OPERATOR-GUIDE.md`](docs/OPERATOR-GUIDE.md)** — it's the single self-contained explainer for the three-machine architecture, where keys live, what runs on TEO, how work syncs out to GitHub / Vercel / TEO / Supabase, and five independent ways to reach TEO when any single tool is down.

## What Just Shipped — 2026-04-21 Session 5 (Cursor / Opus 4.7) — Rails 3/4/5/6

Operator woke up, reported TEO chat "fetch failed" (he was on the Vercel UI which cannot reach a private LAN IP) and asked for: visible model indicators, alerts louder + phone push, a real UI clock, a way to add new tokens, and a master map of every configurable knob. All shipped additively — zero changes to signing flow, wallet-manager, or trading-bot stubs.

### Rail 3 — Master Clock (UI + Solana drift)
- `apps/ops-console/lib/master-clock/{types,clocks,format,useMasterClock,index}.ts` — **New.** `RealtimeClock` + `TestClock`, Intl-based ET/UTC/Solana formatting, drift thresholds, `useMasterClock()` hook (1s local tick, 30s Solana poll, pauses when tab hidden).
- `apps/ops-console/app/api/clock/solana-time/route.ts` — **New.** Server-side `getSlot`/`getBlockTime` on the configured RPC; returns `{ slot, blockTime, driftMs }`.
- `apps/ops-console/components/MasterClock.tsx` — **New.** Bottom-right liquid-crystal display, collapsible, three lanes (ET · UTC · SOL) with drift pill (green/amber/red).
- Mounted in `app/page.tsx`.

### Rail 4 — Alerts: louder + phone push
- `apps/ops-console/lib/toast.ts` — `alert` level now plays a louder double-beep (A5 → E6, 0.9s, gain 0.35). `warning`+`alert` toasts forward server-side to `/api/alerts/push` (fire-and-forget).
- `apps/ops-console/lib/alerts/push.ts` — **New.** Telegram provider. Gated by `PUSH_ENABLED`, `PUSH_MIN_LEVEL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. No-ops cleanly when unconfigured.
- `apps/ops-console/app/api/alerts/push/route.ts` — **New.** `requireAuth`-gated. In-memory rate limiter (30/min/IP) to prevent abuse if the PIN leaks.
- `docs/ALERTS-SETUP.md` — **New.** Step-by-step Telegram bot setup for the operator.

### Rail 5 — Master Config Map
- `scripts/generate-config-map.mjs` — **New.** Scans repo for `process.env.X` reads and `.env.example` declarations; classifies into 5 tiers (🔐 WALLET · 🔒 SECRET · 🌍 PUBLIC · 🔗 URL · ⚙️ CONFIG); flags undeclared vars; detects platform-provided vars (`VERCEL`, `NODE_ENV`, etc.) and labels them rather than false-flagging them.
- `docs/CONFIG-MAP.md` — **Generated.** 67 vars tracked. Includes a hardcoded-addresses section pulled from `apps/ops-console/lib/tokens.ts`. Regenerate any time with `pnpm config-map`.
- `package.json` — added `"config-map"` script.

### Rail 6 — Token Quick-Add
- `apps/ops-console/app/api/tokens/resolve/route.ts` — **New.** POST `{ mint }` → resolves via Jupiter `lite-api.jup.ag/tokens/v2/search`, falls back to DexScreener, finally on-chain SPL mint info (always mainnet RPC, since pump-era tokens are mainnet-first). 5-minute in-process cache.
- `apps/ops-console/app/api/watchlist/route.ts` — Added `POST` (auth-gated) to add a mint to the Supabase watchlist.
- `apps/ops-console/app/api/watchlist/[mint]/route.ts` — **New.** `DELETE` (auth-gated). Refuses to delete wSOL.
- `apps/ops-console/components/AddTokenForm.tsx` — **New.** Paste mint → preview card (symbol/name/decimals + source badge) → choose tier → add. Caches resolved metadata in `localStorage` so the main page can render unknown-tier tokens without crashing.
- `apps/ops-console/app/page.tsx` — Hardened `activeToken` resolution (falls back through `KNOWN_TOKENS` → watchlist → localStorage cache → wSOL); added AddTokenForm and per-row delete button for watchlist-only tokens.
- **Verified end-to-end**: operator's `CGEDT9QZDvvH5GmVkWJH2BXiMJqMJySC9ihWyr7Spump` (BARNEY) resolved with correct decimals and is addable to watchlist.

### Notes
- No commits yet; staged for operator review. TypeScript passes clean on ops-console.
- TEO chat "fetch failed" earlier today was root-caused to the operator being on the Vercel-hosted UI (Vercel's serverless functions cannot reach `192.168.100.150:4400` on his LAN). The fix is now live in code as hint-rich error messaging (`docs/OPERATOR-GUIDE.md` has the five independent ways to reach TEO); the one-liner for the operator is: **use `pnpm dev` on PRIMARY for TEO chat, or set up a tunnel.**

---

## What Just Shipped — 2026-04-20 Overnight (Cursor / Opus 4.7)

### Rail 1 — Auth & signing hardening (uncommitted, awaiting operator smoke test)

- `apps/ops-console/lib/api-auth.ts` — Dropped `NEXT_PUBLIC_SITE_PIN` fallback. Fail-closed in production when `SITE_PIN` is unset; permissive only with `ALLOW_UNAUTHED_LOCAL=1` on non-Vercel hosts.
- `apps/ops-console/lib/signing-guard.ts` — **New.** `assertCanSign()` returns 503 when `VERCEL`/`VERCEL_ENV` is set. Called after `requireAuth` in all signing routes.
- `apps/ops-console/app/api/trade/execute/route.ts`, `app/api/wallet/send/route.ts`, `app/api/wallet/transfer/route.ts` — Added `assertCanSign()` guard.
- `apps/ops-console/.env.example` — Clarified PRIMARY-only policy for private keys; clarified `SITE_PIN` vs `NEXT_PUBLIC_SITE_PIN` roles.

### TEO pipe — dev → remote now works from Vercel, slash commands, liveness badge (uncommitted)

Root cause of old "can't talk to TEO" was five things: mixed-content HTTPS→HTTP block, hardcoded Project Agent (SYS unreachable), 30s client timeout, misleading error copy, no liveness signal. All five addressed with additive code.

- `apps/ops-console/lib/teo-config.ts` — **New.** Server-side TEO URL+key resolver. Prefers `HEADLESS_URL`/`HEADLESS_KEY` (server-only, never client-bundled); falls back to `NEXT_PUBLIC_HEADLESS_URL`/`_KEY`.
- `apps/ops-console/app/api/agent/teo/health/route.ts` — **New.** GET proxy to TEO `/api/health`. requireAuth-gated. 5s timeout.
- `apps/ops-console/app/api/agent/teo/[agent]/route.ts` — **New.** POST proxy for `system` and `project`. requireAuth-gated. 180s timeout. Hint-rich errors.
- `apps/ops-console/lib/slash-commands.ts` — **New.** 23 slash commands: `/help /tools /health /ps /sys /disk /net /port /ls /run /tail /find /tree /git /grep /read /routes /components /migrations /deps /skill` + aliases.
- `apps/ops-console/components/TeoLivenessBadge.tsx` — **New.** 30s heartbeat, ⚫/🔴/🟡/🟢 pill, click-to-expand popover with hostname/provider/models/uptime/latency/config source.
- `apps/ops-console/components/AgentChat.tsx` — Surgical: added SYS/PRJ sub-toggle in DEV+Remote, swapped direct-to-TEO fetch for `/api/agent/teo/*` proxy, added slash-command interception, bumped client timeout 30s→180s, mode-aware error copy, embedded liveness badge, updated placeholder.
- `docs/TEO-COMMAND-MAP.md` — **New.** Human-readable operator's reference.
- `CURSOR-MANTRA.md` — **New.** One-page re-grounding file for the Cursor agent.

### Memory / docs (uncommitted)

- `docs/SECURITY-FINDINGS-2026-04-20.md` — **New** (from earlier this day). 18 findings, severity-sorted, with evidence and free-tier-compliant fix paths.
- `docs/proposals/MASTER-CLOCK.md` — **New** (from earlier this day). Unified time source spec.
- `CURSOR-AGENT.md` — Session log for Cursor agent. Appended overnight entry.
- `LEARNING-NOTES.md` — Operator's deep-notes. Appended **Entry 3** — full TEO pipe post-mortem.

## What Did NOT Ship (deliberately)

- **No commits, no pushes.** Awaiting operator greenlight after morning smoke test.
- **No Vercel env edits.** Operator will remove `TRADING_WALLET_PRIVATE_KEY` + `FUNDING_WALLET_PRIVATE_KEY` in the morning.
- **No gateway changes** on TEO. `services/agent-gateway/*` is untouched.
- **No wallet-manager changes.** Signing flow stays exactly as it was, plus the Rail 1 guard.
- **Trading bot `jupiter.ts` still a stub.** That's a Rail 2+ item.

## Morning Smoke Test (Operator)

1. `cd apps/ops-console; pnpm dev` → open `http://localhost:3100`, enter SITE_PIN.
2. Confirm USER-mode chat works as before.
3. ⚙ DEV → enter `NEXT_PUBLIC_DEV_PIN` → tick 🖥 Remote. Expect SYS/PRJ sub-toggle + 🟢 TEO badge.
4. Click the TEO badge — popover shows hostname / provider / models / uptime / latency.
5. Type `/help` — command list, no network call.
6. Type `/tree` — project file tree from TEO (PRJ agent).
7. Switch to 🖥 SYS, type `/sys` — hostname/CPU/RAM/uptime from TEO.
8. Try a manual devnet swap from the upper panel — Rail 1 guard lets it through on localhost.
9. (Optional) Deploy preview to Vercel — signing routes should return 503, read routes + TEO proxy should work if `HEADLESS_URL`/`HEADLESS_KEY` are set.

Greenlight Cursor agent to commit both sessions (two clean commits: Rail 1 / TEO pipe).

## Next Up (after morning greenlight)

- **Rail 2** — Network unification (upper + lower always same net, no accidental divergence).
- **Rail 2.5** — TEO Panel in Launchpad (heartbeat widget + command console). Liveness piece is already built; Launchpad section is not.
- **Rail 3** — Launchpad vs. Settings split.
- **Rail 4** — Lock system clarity (Quote-lock + Spend-lock + Slot-lock + ARM + LAUNCH as one UI flow).
- **Rail 5** — Kill Switch + Circuit Breaker primitives.
- **Master Clock** — implementation, per `docs/proposals/MASTER-CLOCK.md`.

---

## Prior Session — 2026-04-14 · VS Code / Copilot

### What shipped then

1. **Deployment Architecture Doc** — `docs/architecture/deployment-architecture.md` — full topology: 3 machines, golden rule (no LLM in hot path), process isolation proof, provider strategy, Vercel compatibility matrix.
2. **Gateway Watchdog** — `start-gateway.bat` on TEO now has auto-restart loop. Scheduled task `AgentGateway` triggers on logon.
3. **Agent Test Script** — `scripts/test-agent.mjs` — Node.js script to test both TEO agents end-to-end.
4. **AgentChat Timeout Fix** — Headless fetch had 5-minute AbortSignal timeout (was infinite).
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

# Headless Gateway — preferred server-side pair (not client-bundled)
HEADLESS_URL=http://192.168.100.150:4400
HEADLESS_KEY=

# Headless Gateway — legacy client-bundled pair (still works, but leaks to browser)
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
