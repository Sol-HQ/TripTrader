# ARCHITECTURE v2 — TEO-primary, thin-client everywhere else

**Status:** Authoritative. Supersedes every prior architecture document as of **2026-04-21**.
**Scope:** Where code runs. Where keys live. How machines talk. How deployments move.
**Audience:** The operator, Cursor, VS Code/Copilot, any future agent.

> If any older doc says *"PRIMARY machine holds the keys"*, that doc is stale.
> The authority-of-last-resort on architecture questions is **this file**.
> The authority-of-last-resort on current state is **[`HANDOFF.md`](../HANDOFF.md)**.

---

## 1. One sentence

**TEO is the trading machine. Everything else is a viewer.**

---

## 2. The picture

```
                    ┌────────────────────────────────────────────┐
                    │            TEO — always-on trader          │
                    │           192.168.100.150 (LAN)            │
                    │                                            │
                    │  apps/ops-console     :3100  (prod build)  │
                    │  agent-gateway        :4400                │
                    │                                            │
                    │  .env.local  (holds wallet keys, TEO only) │
                    │  Windows service (auto-start on boot)      │
                    │  Git checkout: C:\SOLANA2026\TRADINGASSIST │
                    │                \solana-trading-agent-stack │
                    │                                            │
                    │  Signs all trades. Never sleeps.           │
                    └──┬──────────────────┬──────────────────┬───┘
                       │                  │                  │
                Tailscale (mesh)   Cloudflare Tunnel      LAN (home)
                       │                  │                  │
                       ▼                  ▼                  ▼
        ┌─────────────────────────────────────────────────────────┐
        │             PIN-gate + rate-limit + audit-log          │
        │  (SITE_PIN on every protected route, same on both      │
        │   paths, same on the /agent chat-only URL)              │
        └──┬────────────────────┬─────────────────────┬──────────┘
           │                    │                     │
      ┌────▼─────┐         ┌────▼──────┐        ┌─────▼─────────┐
      │   /      │         │  /agent   │        │ Vercel mirror │
      │ Full UI  │         │  minimal  │        │ (read-only;   │
      │ dashboard│         │  chat-only│        │  signing-     │
      │  + chat  │         │   UI      │        │  guard 503s)  │
      └──────────┘         └───────────┘        └───────────────┘
             ▲                     ▲
             │                     │
    ┌────────┴────────┐   ┌────────┴────────┐
    │  This laptop    │   │    Phone        │
    │  (dev + viewer) │   │    (viewer)     │
    │                 │   │                 │
    │  • Cursor IDE   │   │  • Browser      │
    │  • Browser tab  │   │  • Tailscale    │
    │  • NO keys      │   │  • NO keys      │
    │  • Git push     │   │                 │
    │    → GitHub     │   │                 │
    └─────────────────┘   └─────────────────┘
            │
            │ git push
            ▼
       ┌───────────┐
       │  GitHub   │
       │  Sol-HQ/  │
       │ TripTrader│
       └─────┬─────┘
             │
     auto    │    manual button │ webhook │ 20-min timer (master-clock driven)
             ▼                  ▼                       ▼
        [ TEO git pull → pnpm build → service restart ]
```

---

## 3. Three roles, crystal clear

| Role | Machine(s) | Holds keys? | Signs trades? | Runs 24/7? |
|---|---|---|---|---|
| **Trader** | TEO only | ✅ Yes — the only place | ✅ Yes — the only place | ✅ Yes |
| **Developer Workstation** | This laptop | ❌ No | ❌ No | ❌ Only when editing code |
| **Viewer** | This laptop (browser) · Phone · Vercel | ❌ No | ❌ No | n/a |

The laptop and the phone are **interchangeable viewers**. Lose the laptop — you still have phone. Lose the phone — you still have laptop. Lose TEO — trading stops; you can't recover by promoting a viewer.

---

## 4. Why it's this way (the decisions)

### 4.1 Why keys live only on TEO

- TEO is always-on, locked down (headless, dedicated service account, no casual software installs).
- The laptop is a general-use dev machine: it runs IDEs, browsers, experiments, random downloads. Not a threat model where you want a $X wallet key sitting.
- The phone is lost easily.
- Vercel is multi-tenant cloud. Never.
- **One box has the keys. One.** That's the whole rule.

### 4.2 Why both Tailscale AND Cloudflare

Two independent paths. If one is broken, the other works.

| Path | Purpose | Auth |
|---|---|---|
| **Tailscale** | Primary — your personal devices (laptop, phone). WireGuard mesh, low latency, never public. | Tailscale identity + SITE_PIN |
| **Cloudflare Tunnel** | Secondary — public HTTPS URL for emergencies and sharing. Easy to add on any browser. | Cloudflare Access (email) + SITE_PIN |
| **LAN direct** | Tertiary — when you're physically home, `http://192.168.100.150:3100` still works. | SITE_PIN |

All three resolve to the **same TEO**, all three ride through the **same PIN gate**.

Solo operator with a **custom domain** and **phone/remote control**: the trading UI for LIVE must be that same origin (Tunnel or Tailscale to **:3100** on TEO), not the Vercel mirror. Step-by-step: [`OPERATOR-REMOTE-TEO-SETUP.md`](./OPERATOR-REMOTE-TEO-SETUP.md).

### 4.3 Why the `/agent` chat-only URL

Phone use. When the operator is out and wants to quickly tell the agent "check BONK, flip autopilot off, run `/git status`", loading the whole dashboard is wasteful. `/agent` is a full-screen chat pointing at the same agent-gateway, PIN-gated, big font, thumb-friendly. Same auth as `/`, same model picker under the hood.

### 4.4 Why Vercel stays as a read-only mirror

- Takes display load off TEO's CPU for casual viewers
- Backup viewer if TEO reboots mid-day
- Signing is refused structurally (`signing-guard.ts` refuses whenever `process.env.VERCEL` is set → 503)
- Banner at top: **"READ-ONLY MIRROR — signing disabled, TEO is the live terminal"**

The mirror reads Supabase (the same DB TEO writes to) so live rule state and prices appear. It cannot initiate trades, cannot touch TEO's agent-gateway (no HEADLESS_URL set on Vercel), and cannot reveal keys it doesn't have.

### 4.5 Why git-sync is triple-source

Trading is time-sensitive. You want to push a fix at 2 AM and have TEO pick it up without you SSHing.

| Source | Trigger | Use case |
|---|---|---|
| **Manual UI button** | Operator clicks "Deploy now" in AgentChat | Controlled release during an agent conversation |
| **GitHub webhook** | Push to `main` → TEO agent-gateway receives POST → builds | Hands-free auto-deploy |
| **Master Clock timer** | Every 18–22 min jittered, anchored to NTP via `worldtimeapi.org` | Insurance: catches a push even if the webhook fails |

The timer is **clock-anchored** — it trusts the Master Clock, not TEO's local clock, so TEO can't be tricked by a date-skew into pulling untrusted code out of schedule.

### 4.6 Why multi-provider AI (NEW finding, 2026-04-21)

TEO's agent-gateway today defaults to **Groq cloud** (`llama-3.3-70b-versatile`). Groq free tier is **100,000 tokens/day**. Active inventory + chat sessions can exhaust this in hours. Without a fallback, when Groq caps, TEO's agent goes mute and the entire chat surface dies.

Architectural rule: agent-gateway **must** have at least two independent providers configured, with automatic failover. Priority ladder lives in `services/agent-gateway/src/providers/*`:

```
1. Groq cloud          (llama-3.3-70b)      ← fastest
2. Anthropic cloud     (claude-haiku-4.5)   ← fallback A
3. OpenAI cloud        (gpt-4o-mini)        ← fallback B
4. Ollama local        (qwen2.5:7b)         ← offline-only fallback
```

Gateway tries (1); on 429 or 5xx, drops to (2); on failure, (3); on failure, (4). Operator is notified via alert when the ladder shifts down. Implemented in Rail 0.D.

---

## 5. Port assignments (canonical)

| Port | Process | Host | Access |
|---|---|---|---|
| 3100 | `apps/ops-console` (Next.js prod) | TEO | LAN, Tailscale, Cloudflare tunnel |
| 4400 | `agent-gateway` (Express) | TEO | LAN, Tailscale, Cloudflare tunnel |
| 11434 | Ollama (dormant today, fallback) | TEO | localhost only |
| 5432 | Supabase Postgres (managed) | supabase.co | HTTPS only |

**No other ports should listen on TEO.** Before installing any new service, confirm the target port against this table and update this table if adding.

---

## 6. Data flow for a trade (the single authoritative sequence)

```
1. Browser (laptop or phone) on /
   └─ operator clicks "Execute" on a swap panel
      └─ POST /api/trade/execute  (to TEO:3100)

2. TEO ops-console receives
   └─ requireAuth()              → SITE_PIN check
   └─ assertCanSign()             → VERCEL env unset (we're on TEO), pass
   └─ getTradingKeypair()         → reads TRADING_WALLET_PRIVATE_KEY
                                    from TEO's .env.local, decodes bs58
   └─ Jupiter quote → signed tx
   └─ connection.sendRawTransaction
   └─ logs to Supabase (bot_logs, trade_history)

3. Response streams back to browser
   └─ Toast fires                 → if level ≥ PUSH_MIN_LEVEL,
                                     POST to /api/alerts/push
   └─ Push dispatcher             → Telegram (and any other providers)
                                     → operator's phone
```

**No other path signs.** The trading-bot `jupiter.ts` module is a stub. All production signing is in `apps/ops-console/app/api/{trade/execute, wallet/send, wallet/transfer}`. These API routes run on TEO in production.

**Expanded walkthrough** (strategies vs legacy rules, wallet reads, first tiny swap checklist): [`END-TO-END-TRADING-AND-WALLETS.md`](./END-TO-END-TRADING-AND-WALLETS.md).

---

## 7. Development flow (the code-change loop)

```
1. Operator opens Cursor on laptop
2. Cursor agent (Opus 4.7) reads, plans, edits files in
   F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack\

3. typecheck: pnpm --filter ops-console exec tsc --noEmit
4. commit locally
5. git push origin main
6. One of:
      (a) operator clicks "Deploy now" in AgentChat on the live UI (served from TEO)
      (b) GitHub webhook fires → TEO agent-gateway /api/deploy runs the sequence
      (c) Master Clock 20-min timer catches it on the next tick
7. TEO runs:  git pull → pnpm install (if lockfile changed) → pnpm --filter ops-console build
              → nssm restart knighttrader-ops
8. Health check: TEO ops-console back up at :3100, live UI refreshes
9. Telegram push notification: "Deploy complete (commit abc1234)"
```

No need to SSH. No manual pull. No manual restart. No manual test. Every step happens via the AgentChat or a webhook.

---

## 8. Where every secret lives

| Secret | TEO (.env.local) | Laptop | Phone | Vercel | GitHub Actions |
|---|---|---|---|---|---|
| `TRADING_WALLET_PRIVATE_KEY` | ✅ Only here | ❌ | ❌ | ❌ | ❌ |
| `FUNDING_WALLET_PRIVATE_KEY` | ✅ Only here | ❌ | ❌ | ❌ | ❌ |
| `SITE_PIN` | ✅ | ❌ (not needed — browser types it) | ❌ | ✅ (for PIN gate on mirror) | ❌ |
| `NEXT_PUBLIC_SITE_PIN` | ✅ (matches SITE_PIN) | ❌ | ❌ | ✅ | ❌ |
| `SUPABASE_SERVICE_KEY` | ✅ | ❌ | ❌ | ✅ (so Vercel mirror can read DB) | ❌ |
| `NEXT_PUBLIC_SUPABASE_*` | ✅ | ❌ | ❌ | ✅ | ❌ |
| `HELIUS_*_RPC_URL` | ✅ | ❌ | ❌ | ✅ (URLs only, no signing) | ❌ |
| `GROQ_API_KEY` | ✅ (for agent-gateway) | ❌ | ❌ | ❌ (no agent chat on mirror) | ❌ |
| `ANTHROPIC_API_KEY` | ✅ (failover) | ❌ | ❌ | ❌ | ❌ |
| `AGENT_GATEWAY_KEY` | ✅ (gateway expects it) | ❌ | ❌ | ❌ | ❌ |
| `TELEGRAM_BOT_TOKEN` | ✅ | ❌ | ❌ | ❌ | ❌ |
| `TELEGRAM_CHAT_ID` | ✅ | ❌ | ❌ | ❌ | ❌ |

**Laptop's `.env.local`** — purely optional and purely for local development. It only needs:
- `NEXT_PUBLIC_HEADLESS_URL` — to point AgentChat at TEO's gateway when testing
- `NEXT_PUBLIC_HEADLESS_KEY` — the AGENT_GATEWAY_KEY value
- `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` — to read DB from local dev server

If the laptop `.env.local` is empty, the operator uses the live TEO UI instead and doesn't miss anything.

---

## 9. How the operator enters wallet keys on TEO (Rail 0.B)

The operator **never edits `.env.local` on TEO by hand**. That was one of the old-architecture pain points. The replacement:

1. TEO's ops-console exposes a **Wallet Setup** panel at `/settings/wallet-setup`. PIN-gated, rate-limited, rendered only when the relevant env vars are empty.
2. Operator opens the panel from laptop or phone. Pastes the bs58 private key into a password-style input.
3. On submit, the key travels over HTTPS (Tailscale / Cloudflare tunnel / LAN) → TEO server → `fs.writeFile('.env.local', …)` → triggers service restart.
4. The key is **never logged**, **never displayed back**, **never persisted anywhere else**.
5. Panel then disappears from the UI until the operator explicitly opens "Rotate wallet" in settings.

This is a one-time migration. After it runs, TEO has the key on its disk, the laptop/phone never did.

---

## 10. Kill-switches and shutdown sequences

| Switch | What it kills | Where | Recovery |
|---|---|---|---|
| **Trade Halt** (button) | Writes `kill_switch=1` to Supabase; all rule evaluators refuse new trades | UI top bar | Flip back to 0 |
| **Autopilot Disarm** (button) | Sets every strategy's `armed=false` | Autopilot tab | Re-arm strategies individually |
| **Service Stop** (slash `/service stop`) | `nssm stop knighttrader-ops` on TEO | AgentChat | `nssm start knighttrader-ops` |
| **Gateway Stop** (slash `/gateway stop`) | Stops agent-gateway on TEO | AgentChat | Restart via Windows Service Manager or Parsec |
| **Machine Power Off** | Physical button on TEO | Physically pressed | Physically pressed |

Each higher switch is a superset of the lower. Trade Halt alone is usually enough.

---

## 11. What's broken if each thing dies

| If this dies | Trading still works? | What you lose |
|---|---|---|
| Laptop (this PC) | ✅ | Your IDE; can't edit code. Phone still works. |
| Phone | ✅ | Mobile view; laptop still works. |
| Tailscale | ✅ | Remote access; use Cloudflare tunnel instead. |
| Cloudflare tunnel | ✅ | Public URL; use Tailscale instead. |
| LAN router | ✅ while you're home (wait, no — Tailscale needs internet) | All remote access; TEO still trades against its own local config. |
| Internet | ⚠️ Partial | Solana RPC dies, Jupiter dies, trades stop. TEO keeps running but can't fetch quotes or post txns. |
| TEO | ❌ No trading at all | Everything. Signing is impossible without TEO's keys. |
| Vercel | ✅ | The read-only mirror. Not used for trading. |
| GitHub | ✅ (until TEO needs to pull) | Deployment pipeline. TEO runs the last pulled commit. |
| Supabase | ⚠️ Partial | Rule state, logs, watchlist. Manual trades from UI still work (pure wallet ops). |
| Groq | ✅ | Primary AI. Failover to Anthropic / OpenAI / Ollama. |
| All AI | ✅ | Chat goes dark; deterministic hot path keeps trading. |

**Trading (the hot path) has exactly one single-point-of-failure: TEO itself.** Everything else degrades gracefully.

---

## 12. Migration from v1 (the old "PRIMARY has keys" model)

Rail 0 executes in this order:

| Phase | What | Touches |
|---|---|---|
| 0.A | Doc rewrite (this doc + HANDOFF + OPERATOR-GUIDE + MANTRA + AGENT + .env.example + SECURITY-FINDINGS amendment) | Docs only |
| 0.B | Build Wallet Setup UI panel | `apps/ops-console/` |
| 0.C | TEO bootstrap script (`scripts/teo-bootstrap.ps1`) — installs pnpm via corepack, builds, registers nssm service, opens firewall :3100 | New script + one-time run on TEO |
| 0.D | Deploy pipeline (`/deploy` slash command + `/api/deploy` webhook + Master Clock timer) + multi-provider AI failover | `services/agent-gateway/` + `apps/ops-console/` |
| 0.E | Tailscale on TEO, laptop, phone | Infra |
| 0.F | Cloudflare Tunnel on TEO | Infra + `cloudflared.yml` |
| 0.G | `/agent` minimal chat route + Vercel read-only banner | `apps/ops-console/` |

After 0.G, v1 is gone. No machine calls itself "PRIMARY" any more — there's just TEO and viewers.

---

## 13. What this doc does not try to be

- **Not a tutorial.** It assumes you know what Next.js, Windows services, and Solana are.
- **Not the change log.** See `HANDOFF.md` / `BUILD-HISTORY.md`.
- **Not the UI spec.** See `docs/proposals/*`.
- **Not the security audit.** See `docs/SECURITY-FINDINGS-2026-04-20.md` (amended 2026-04-21 for v2).

If a fact here contradicts another doc, **this doc wins** and the other doc is stale until updated.

---

*Authored 2026-04-21 by Claude Opus 4.7 (via Cursor) in collaboration with I.o.*
*Next revision when architecture changes at the machine-topology level.*
