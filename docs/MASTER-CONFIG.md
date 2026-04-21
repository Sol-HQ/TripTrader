# MASTER CONFIG · KnighTrader v2

> **One place to look.** Wallets · API keys · routes · sequences · alerts.
> Human-friendly single-source-of-truth for the operator.
>
> **Last updated:** 2026-04-21 · v2 architecture
> **Canonical companions:**
> - [`docs/CONFIG-MAP.md`](CONFIG-MAP.md) — auto-generated env-var map (`pnpm config-map`)
> - [`docs/ARCHITECTURE-V2.md`](ARCHITECTURE-V2.md) — topology · trust model
> - [`STACK.md`](../STACK.md) — full stack inventory (depth reference)
> - [`HEADLESS-IDENTITY.md`](../HEADLESS-IDENTITY.md) — TEO's self-awareness doc

If a value ever appears here AND in `.env.local` AND in code — this doc
wins on intent, `CONFIG-MAP.md` wins on exact string, and code wins on
behavior. If any of those disagree, open an incident.

---

## Table of Contents

1. [Where every secret lives](#1-where-every-secret-lives)
2. [Wallet key inventory](#2-wallet-key-inventory)
3. [API keys inventory](#3-api-keys-inventory)
4. [Route map — every API endpoint](#4-route-map--every-api-endpoint)
5. [Port map — who listens where](#5-port-map--who-listens-where)
6. [Sequences — what fires what](#6-sequences--what-fires-what)
7. [Alert pipeline — UI to phone](#7-alert-pipeline--ui-to-phone)
8. [Deploy pipeline — code to TEO](#8-deploy-pipeline--code-to-teo)
9. [AI provider ladder](#9-ai-provider-ladder)
10. [How to change anything safely](#10-how-to-change-anything-safely)

---

## 1. Where every secret lives

Under v2 the rule is dead simple:

| Machine | Holds wallet keys? | Holds API keys? | Purpose |
|---------|--------------------|-----------------|---------|
| **TEO** · `192.168.100.150` | **YES** — all of them | YES — all of them | 24/7 trader · signer · ops-console host |
| **Laptop** · `192.168.100.116` | **NO** | only `AGENT_GATEWAY_KEY` + Supabase anon | Dev workstation · viewer |
| **Vercel** · read-only mirror | **NO** | only publishable keys (Supabase URL/anon, Helius public RPC, Jupiter public) | Public mirror · no signing |
| **Phone** | **NO** | none | Browser viewer via Tailscale/Cloudflare |

**Tagging convention in `.env.example`:** every variable is annotated
`[TEO]`, `[LAPTOP]`, or `[VERCEL]` to mark where it's allowed. If you see
`[TEO]` on a variable in the Vercel dashboard, that's an incident.

### Files that hold secrets on TEO

| File | Contains | Who reads it |
|------|----------|--------------|
| `apps/ops-console/.env.local` | Wallet keys · Supabase service · Helius · Jupiter · Groq · alerts · `SITE_PIN` · `AGENT_GATEWAY_KEY` | Next.js server routes |
| `services/agent-gateway/.env` | `AGENT_GATEWAY_KEY` · Groq config · Ollama URL · port | Express gateway |
| `services/trading-bot/.env` | Supabase service · Helius · Jupiter · `TRADING_WALLET_PRIVATE_KEY` | Node.js bot |

None of these are ever committed. `.gitignore` enforces it. Backups are
encrypted to a password vault — never plain text.

---

## 2. Wallet key inventory

| Wallet | Env variable (key) | Env variable (address) | Lives on | Used by | Signs? |
|--------|--------------------|------------------------|----------|---------|--------|
| **Trading** (hot) | `TRADING_WALLET_PRIVATE_KEY` | `TRADING_WALLET_ADDRESS` | TEO only | ops-console `/api/trade/execute`, `/api/wallet/transfer`, `/api/wallet/send` · trading-bot | **YES** — every autopilot + manual server-signed swap |
| **Funding** (warm) | `FUNDING_WALLET_PRIVATE_KEY` | `FUNDING_WALLET_ADDRESS` | TEO only | ops-console internal transfers | **YES** — funding→trading refills only |
| **Cold** (receive-only) | *(none)* | `COLD_WALLET_ADDRESS` | Read anywhere | Sweep target; displayed in UI | **NO** — address only |
| **Browser** (user-held) | *(in wallet extension)* | *(shown by Jupiter widget)* | User's phone/laptop | Jupiter widget swaps | User signs in extension |

### Rules

- Wallet keys are base58-encoded 64-byte secret keys.
- **Never committed.** `.env.local` is gitignored.
- **Never bundled into client JS.** `wallet-manager.ts` is a server-only module.
- **Never on Vercel.** `assertCanSign()` returns 503 if `process.env.VERCEL` is set.
- **Never on the laptop.** The laptop is a viewer and dev workstation; it calls TEO's signing routes over LAN/Tailscale/Cloudflare, it does not sign locally.
- Keys are entered on TEO via the **Wallet Setup UI panel** (Rail 0.B · forthcoming — see [`docs/proposals/WALLET-SETUP-PANEL.md`](proposals/WALLET-SETUP-PANEL.md)) or the bootstrap script (Rail 0.C).

### Small-balance policy

| Wallet | Target balance |
|--------|----------------|
| Trading | 0.1 – 1 SOL (working capital only) |
| Funding | bulk reserve; refills Trading when under threshold |
| Cold | receives profit sweeps; zero outbound |

---

## 3. API keys inventory

Grouped by provider. Each row names the env variable, who uses it, and the
public/secret split.

### On-chain data & RPC

| Provider | Env var(s) | Secret? | Used by |
|----------|------------|---------|---------|
| **Helius RPC** | `HELIUS_RPC_URL`, `HELIUS_API_KEY` | **SECRET** (TEO) | server routes, trading-bot |
| **Helius public widget RPC** | `NEXT_PUBLIC_HELIUS_RPC_URL` | public (TEO+Vercel) | Jupiter widget in browser |
| **Helius devnet public RPC** | `NEXT_PUBLIC_HELIUS_DEVNET_RPC_URL` | public | Jupiter widget devnet mode |
| **Helius Sender** | `HELIUS_SENDER_URL` | SECRET | `/api/trade/execute` tx landing |
| **Helius Webhook** | `HELIUS_WEBHOOK_ID`, `HELIUS_WEBHOOK_URL` | SECRET | webhook management |
| **Solana RPC fallback** | `SOLANA_RPC_URL` | SECRET (if paid) | fallback when Helius unreachable |

### Swap routing

| Provider | Env var(s) | Secret? | Used by |
|----------|------------|---------|---------|
| **Jupiter API** | `JUPITER_API_KEY` | SECRET | `/api/chart/{spot,stream}`, `/api/jupiter/quote`, `/api/trade/execute` |
| **Jupiter Lite (public)** | *(no key)* | n/a | `/api/tokens/resolve` fallback |

### State & persistence

| Provider | Env var(s) | Secret? | Used by |
|----------|------------|---------|---------|
| **Supabase URL** | `NEXT_PUBLIC_SUPABASE_URL` | public | all clients |
| **Supabase anon** | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public | client-side realtime |
| **Supabase service** | `SUPABASE_SERVICE_KEY` | **SECRET** (TEO) | server routes, trading-bot |

### AI providers (failover ladder)

| Provider | Env var(s) | Secret? | Status | Used by |
|----------|------------|---------|--------|---------|
| **Groq** | `GROQ_API_KEY`, `GROQ_MODEL` | SECRET | **Primary** (free tier · 100k TPD daily limit) | `/api/agent/chat`, agent-gateway |
| **GitHub Models** | `GITHUB_TOKEN`, `GITHUB_MODEL` | SECRET | Secondary (free · 15 RPM) | failover |
| **OpenAI** | `OPENAI_API_KEY`, `AGENT_MODEL` | SECRET | Paid fallback | failover |
| **xAI (Grok)** | `XAI_API_KEY`, `XAI_MODEL` | SECRET | Paid fallback | failover |
| **Anthropic** | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | SECRET | Paid fallback | deep analysis |
| **Perplexity** | `PERPLEXITY_API_KEY`, `PERPLEXITY_MODEL` | SECRET | Paid fallback | search-augmented |
| **Ollama (local)** | `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | n/a | Local last-resort (on TEO) | offline mode |

Unified provider-picker UX design: [`docs/proposals/MODEL-PICKER.md`](proposals/MODEL-PICKER.md). Goal: one-click-per-provider with inline API-key entry, auto-wire, auto-failover.

### Charts & enrichment

| Provider | Env var(s) | Secret? | Used by |
|----------|------------|---------|---------|
| **Birdeye** | `BIRDEYE_API_KEY` | SECRET | chart iframe auth |
| **DexScreener** | *(none)* | public | `/api/tokens/resolve` fallback |

### Alerts (push)

| Provider | Env var(s) | Secret? | Used by |
|----------|------------|---------|---------|
| **Telegram bot** | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | SECRET (TEO) | `/api/alerts/push` |
| Level floor | `PUSH_MIN_LEVEL` (info/warning/alert) | config | `/api/alerts/push` |
| Master switch | `PUSH_ENABLED` | config | `/api/alerts/push` |

Setup guide: [`docs/ALERTS-SETUP.md`](ALERTS-SETUP.md).

### Auth & access

| Key | Env var(s) | Used by |
|-----|------------|---------|
| **UI screen-lock PIN** | `SITE_PIN` (server), `NEXT_PUBLIC_SITE_PIN` (client UX) | `SitePinGate`, `requireAuth()` |
| **Dev chat gate PIN** | `NEXT_PUBLIC_DEV_PIN` | `AgentChat` dev-mode prompt |
| **Agent gateway auth** | `AGENT_GATEWAY_KEY` (TEO) ↔ `HEADLESS_KEY` (laptop env) | Bearer on `/api/agent/teo/*` |
| **TEO LAN URL** | `HEADLESS_URL` | `/api/agent/teo/*` proxy target |

---

## 4. Route map — every API endpoint

All routes live under `apps/ops-console/app/api/` on TEO.

### Trading / signing (all `requireAuth()` + `assertCanSign()` on Vercel)

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/trade/execute` | POST | Jupiter V2 quote → sign → send (Helius Sender) · server-signed from Trading wallet |
| `/api/wallet/transfer` | POST | Internal Trading↔Funding SOL transfer · server-signed |
| `/api/wallet/send` | POST | External SOL send (devnet only) · server-signed |

### Market data (read-only · no auth)

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/chart/spot` | GET | Jupiter spot price one-shot |
| `/api/chart/stream` | GET (SSE) | Jupiter SSE price stream (5s normal · 1s fast) |
| `/api/jupiter/quote` | GET | Quote-only (no tx build) |
| `/api/wallet/balances` | GET | Multi-wallet SOL + SPL balances + current blockhash |

### Tokens & watchlist

| Route | Method | Auth | Purpose |
|-------|--------|------|---------|
| `/api/tokens/resolve` | POST | none | Resolve mint → {symbol, name, decimals} via Jupiter lite → DexScreener → on-chain |
| `/api/token/info` | GET | none | Legacy token info endpoint |
| `/api/watchlist` | GET | none | List watched tokens |
| `/api/watchlist` | POST | `requireAuth` | Add token to watchlist |
| `/api/watchlist/[mint]` | DELETE | `requireAuth` | Remove token (except SOL) |

### Rules / positions / settings

| Route | Method | Auth | Purpose |
|-------|--------|------|---------|
| `/api/rules` | GET/POST/PATCH/DELETE | *(pending auth — Rail 1.2)* | Trigger rule CRUD |
| `/api/positions` | GET | none | Open/closed positions + live P&L |
| `/api/settings` | GET | none | Bot settings read |
| `/api/settings` | PATCH | `requireAuth` | Bot settings write |
| `/api/settings/health` | GET | none | Settings subsystem health |
| `/api/settings/retention` | GET/PATCH | `requireAuth` on PATCH | Log-retention config |

### AI chat

| Route | Method | Auth | Purpose |
|-------|--------|------|---------|
| `/api/agent/chat` | GET | none | Provider status |
| `/api/agent/chat` | POST | none | Send chat turn |
| `/api/agent/chat` | PUT | *(pending auth — Rail 1.1)* | Hot-swap active provider |

### TEO proxy (laptop → TEO agent-gateway)

| Route | Method | Auth | Purpose |
|-------|--------|------|---------|
| `/api/agent/teo/health` | GET | server-side bearer from env | Proxy to TEO `:4400/api/health` · also drives `<TeoLivenessBadge/>` |
| `/api/agent/teo/[agent]` | POST | server-side bearer from env | Proxy to TEO `:4400/api/{system\|project}` · used by slash commands |

Slash-command map: [`docs/TEO-COMMAND-MAP.md`](TEO-COMMAND-MAP.md).

### Alerts & clock

| Route | Method | Auth | Purpose |
|-------|--------|------|---------|
| `/api/alerts/push` | POST | rate-limit (30/min/IP) | Relay toast → Telegram (and future providers) |
| `/api/clock/solana-time` | GET | none | Current Solana block time + drift (used by `<MasterClock/>`) |

---

## 5. Port map — who listens where

| Port | Service | Host | LAN? | Public? |
|------|---------|------|------|---------|
| 3000 | ops-console (laptop dev) | Laptop | no (localhost) | no |
| **3100** | ops-console (production) | **TEO** | yes (firewall: LAN-only rule — Rail 0.C) | no (unless Cloudflare Tunnel enabled) |
| **4400** | agent-gateway | **TEO** | yes (firewall: LAN-only) | no |
| 11434 | Ollama | TEO | localhost only | no |
| 22 | SSH | TEO | yes (key-only) | no |

**Update (Session 8, 2026-04-21):** Earlier sessions flagged a "PID 4540 on port 3100 blocking ops-console." Confirmed via direct `/api/tool` probe that **port 3100 is free** — PID 4540 was actually the agent-gateway itself on port 4400 (same process, misread in a prior LLM probe). Nothing to clear before Rail 0.C; ops-console will bind 3100 cleanly.

---

## 6. Sequences — what fires what

### Signal → decision → trade (hot path · deterministic)

```
Helius WS stream
    └─▶ 1s candle engine (trading-bot)
            └─▶ rule engine (pure functions)
                    └─▶ Jupiter quote (quote-only check)
                            └─▶ wallet-manager.sign() [TRADING_WALLET_PRIVATE_KEY on TEO]
                                    └─▶ Helius Sender submit
                                            └─▶ Supabase.execution_attempts INSERT
                                                    └─▶ UI log + toast + push
```

### Chart → rule → UI feedback (warm path)

```
Jupiter SSE /api/chart/stream
    └─▶ page.tsx onmessage
            ├─▶ setPrices() → UI refresh
            ├─▶ evaluateRules()  ← cooldown + threshold
            │       ├─ OBSERVE → addLog only
            │       ├─ ALERT   → toast + browser push + Telegram relay
            │       └─ AUTO    → POST /api/trade/execute
            └─▶ evaluateStrategyRules() → armed slots
                    └─▶ dependency chain → per-rule action
```

### Page load / re-auth

```
User opens UI
    └─▶ SitePinGate checks sessionStorage
            └─▶ PIN prompt (if idle > 5 min or first load)
                    └─▶ PIN matches SITE_PIN → session unlocked
                            └─▶ all API mutations send Authorization: Bearer <PIN>
                                    └─▶ requireAuth() timing-safe compare
```

### Wallet refresh

```
Header poll (30s) ──┐
WalletPanel (30s) ──┴─▶ /api/wallet/balances
                             └─▶ wallet-manager.fetchAllWalletBalances()
                                    ├─▶ Trading SOL + SPL
                                    ├─▶ Funding SOL + SPL
                                    ├─▶ Cold (address-only lookup)
                                    └─▶ current blockhash
                             └─▶ React setState → HUD refresh
```

### Token add / resolve

```
User types mint into AddTokenForm
    └─▶ POST /api/tokens/resolve
            ├─▶ Jupiter lite-api /tokens/v2/search
            ├─▶ DexScreener (fallback)
            └─▶ on-chain getParsedAccountInfo (mainnet) for decimals
    └─▶ User confirms tier
            └─▶ POST /api/watchlist [requireAuth]
                    └─▶ Supabase.watchlists INSERT
                            └─▶ UI refresh; activeToken resolution picks up new mint
```

---

## 7. Alert pipeline — UI to phone

```
 evaluation                               in-browser                                              push
 ─────────────────                        ───────────────────────                                 ────────────────
 rule fires (level) ─▶ showToast(level) ─▶ ToastContainer renders            if level ≥ PUSH_MIN_LEVEL
                       │                                                         │
                       └─▶ WebAudio double-beep (alert) / single (info)          │
                       └─▶ Notification API (OS banner)                          │
                                                                                 ▼
                                                                         POST /api/alerts/push
                                                                                 │
                                                                                 ▼
                                                                         lib/alerts/push.ts
                                                                                 │
                                                                          provider dispatch
                                                                                 │
                                                                          Telegram bot sendMessage
                                                                                 │
                                                                                 ▼
                                                                          operator's phone
```

Setup: [`docs/ALERTS-SETUP.md`](ALERTS-SETUP.md). UI-based setup shipping under Rail 8.

---

## 8. Deploy pipeline — code to TEO

Three trigger sources, all produce the same result (TEO's ops-console restarts with new code):

```
 ┌─ manual trigger ───────────────┐
 │  UI button "Deploy to TEO"     │
 │  POST /api/deploy [requireAuth]│
 └──────────────┬─────────────────┘
                │
 ┌─ webhook ────┴─────────────────┐
 │  GitHub push → /api/deploy      │         ┌────────────────────────┐
 │  signed with DEPLOY_SECRET      │────────▶│ deploy handler on TEO  │
 └──────────────┬─────────────────┘         │ 1. git fetch && pull   │
                │                             │ 2. pnpm install        │
 ┌─ timer ──────┴─────────────────┐         │ 3. pnpm build          │
 │  Master Clock 20-min window    │         │ 4. restart via nssm    │
 │  randomized jitter             │         │ 5. health-check probe  │
 └────────────────────────────────┘         └────────────────────────┘
```

**Status:** Rail 0.D pending. All three triggers are scheduled for
implementation together to ensure consistent deploy semantics.

---

## 9. AI provider ladder

Spec for the UI: [`docs/proposals/MODEL-PICKER.md`](proposals/MODEL-PICKER.md).

**Operator-visible:** one clickable tile per provider. Click → inline
"paste your API key" field → Save → tile turns green = wired. One tile is
marked **ACTIVE**. Radio-style: only one active at a time.

**Under the hood (agent-gateway failover on TEO):**

```
User prompt
    │
    ▼
primary provider (active tile)
    ├─ success → return
    └─ fail (rate-limit · timeout · key invalid)
            │
            ▼
    secondary (next configured in ladder)
            ├─ success → return
            └─ fail
                    │
                    ▼
            Ollama local (always-on if model pulled)
                    ├─ success → return
                    └─ fail → mute reply + UI banner "all providers down"
```

Failover events are logged to `agent_context` so the operator can see why
a particular model answered.

---

## 10. How to change anything safely

| I want to... | Do this |
|---------------|--------|
| Add a wallet key | Open the Wallet Setup UI panel on TEO (Rail 0.B). Never edit `.env.local` by hand. |
| Rotate an API key | Same panel → provider tile → paste new key → Save. The service hot-reloads on the next request. |
| Add a token to the dashboard | Open the **Add Token** form, paste the mint, confirm the resolved metadata, pick a tier, save. |
| Change the site PIN | Rail 0.B panel → Security tab → new PIN → confirm. Both `SITE_PIN` and `NEXT_PUBLIC_SITE_PIN` update together. |
| Add a new API route | Drop a `route.ts` under `apps/ops-console/app/api/...`. If it signs or mutates, wrap in `requireAuth()` + `assertCanSign()`. Add it to §4 of this doc. |
| Change a trading rule | Use the Rules tab (or Autopilot strategy slots). Never edit Supabase directly. |
| Change a circuit breaker / kill-switch | Settings tab → Risk. Mutations require PIN re-entry. |
| Deploy a code change | Commit → push → Deploy pipeline handles it (manual button, webhook, or timer — §8). |
| Regenerate the machine config map | `pnpm config-map` → refreshes `docs/CONFIG-MAP.md`. |

---

## Change log

| Date | What | Who |
|------|------|-----|
| 2026-04-21 | Initial v2 MASTER-CONFIG creation · all routes, keys, sequences documented against current tree | Cursor agent (Opus 4.7) + I.o. |

---

*This document is the operator's home base. When in doubt, open this file first.*
