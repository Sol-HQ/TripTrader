# End-to-end: wallets, strategies, rules, and first test swap (TEO)

**Purpose.** One place a human (or agent) can read to **understand the whole path** from GitHub / Vercel / Supabase to **headless TEO** signing, before loading meaningful SOL.  
**Complements (read in order):** [`ARCHITECTURE-V2.md`](./ARCHITECTURE-V2.md) (authority) → this file (trading + wallet wiring) → [`OPERATOR-GUIDE.md`](./OPERATOR-GUIDE.md) (day-to-day) → [`OPERATOR-REMOTE-TEO-SETUP.md`](./OPERATOR-REMOTE-TEO-SETUP.md) (domain / Tunnel / Access, when ready).

**North star:** Trading and server-signed swaps run **only** where `apps/ops-console` runs **with** `TRADING_WALLET_PRIVATE_KEY` — **TEO** in production. GitHub, Vercel, and Supabase are **velocity and shared state**, not the signing machine.

---

## 1) Three layers you already use (mental model)

```mermaid
flowchart TB
  subgraph source["Code & deploy"]
    GH[GitHub main]
  end
  subgraph cloud["Cloud services — no private keys"]
    V[Vercel mirror — Next.js, VERCEL=1]
    SB[(Supabase — settings, logs, history)]
  end
  subgraph teo["TEO headless — Optimus / Knight machine"]
    OC[ops-console :3100 Next.js]
    GW[agent-gateway :4400]
    ENV[.env.local — TRADING_WALLET_PRIVATE_KEY, KNIGHT1, Helius...]
  end
  GH --> V
  GH --> OC
  V -->|read same DB| SB
  OC -->|read/write| SB
  OC --- ENV
  OC -->|optional agent proxy| GW
```

| Piece | Role |
|--------|------|
| **GitHub** | Source of truth; TEO (and you) `git pull` to deploy. |
| **Vercel** | Fast public UI + API routes that **refuse to sign** (`lib/signing-guard.ts` when `VERCEL` is set). Same Supabase for **read-mostly** mirror of state. **Jupiter KNIGHT2** (data) can be on Vercel for price reads — **not** for landing trades. |
| **Supabase** | Shared `bot_settings` (slippage, kill switch, network), execution logs, etc. TEO and mirror both talk to it. |
| **TEO** | The **only** place that should hold **wallet private keys** and run **`POST /api/trade/execute`** for real on-chain swap signing. |

---

## 2) Where a swap is actually built and signed (single path)

```mermaid
sequenceDiagram
  participant B as Browser (any device)
  participant N as Next.js on TEO :3100
  participant J as Jupiter API (order + execute)
  participant R as Solana RPC (e.g. Helius)

  B->>N: POST /api/trade/execute (Cookie / Bearer PIN)
  N->>N: requireAuth (SITE_PIN)
  N->>N: assertCanSign (refuse if Vercel)
  N->>N: load keypair from TRADING_WALLET_PRIVATE_KEY
  N->>J: swap v2 /order (KNIGHT1 / transaction)
  N->>J: /execute (signed)
  N->>R: sendRawTransaction
  N->>B: { signature, ... }
  N->>Supabase: log execution
```

- **All** of: manual Server Swap panel, Autopilot `ruleEvaluator` auto-fire, and ladder → eventually **`fetch('/api/trade/execute', …)`** in the client with `authHeaders()` from `apps/ops-console/lib/auth-headers.ts` (PIN bearer / session).
- **Jupiter org keys:** **KNIGHT1** = transaction surfaces; **KNIGHT2** = data-only (see [`docs/JUPITER-KEYS.md`](./JUPITER-KEYS.md) if present, else `.env.example` and `lib/jupiter/`).

---

## 3) Wallet “reads” vs “signs”

| Concern | API / module | Notes |
|--------|---------------|--------|
| Balances, diagnostics | `GET /api/wallet/balances` | Uses `TRADING_WALLET_ADDRESS` + optional keys server-side. |
| Internal transfer / send (dev path) | `transfer`, `send` routes | TEO only; same auth + signing guard. |
| **Public address without key** | `getTradingAddress()` in `wallet-manager` | You can *display* a trading address for UI even when the process can’t sign (e.g. wrong host). **Preflight** tells you if the key is really loaded. |
| **Preflight** | `GET /api/execution/preflight` | `canSign` / `preflightOk` only **true** on a non-Vercel host with a valid key and gates clear. Run from **Autopilot → Safety** or Launchpad. |

**Config map:** every env is catalogued in [`docs/CONFIG-MAP.md`](./CONFIG-MAP.md) (regenerate via `pnpm config-map` when knobs change). [`apps/ops-console/.env.example`](../apps/ops-console/.env.example) is the **annotated** template ([TEO] vs [VERCEL]).

---

## 4) Two *parallel* “rule” systems (do not confuse them)

**Product direction:** you are heading toward **Pilot / Pilot settings** (alarms, watches, notes, profile, future wallet views) as **separate** from **Autobot / Autopilot** (strategies, ARM, Launchpad). In the **current** UI, that split is approximated by **User Pilot** (legacy `rules` + WATCH/NOTIFY) vs **Autopilot** tab (`strategies`). Full plain-English map: [`PILOT-VS-AUTOPILOT-AND-TEST-CHECKLIST.md`](./PILOT-VS-AUTOPILOT-AND-TEST-CHECKLIST.md).

| System | State location | When it runs | Drives `trade/execute`? |
|--------|----------------|----------------|-------------------------|
| **User Pilot (legacy price rules)** | `rules` in `page.tsx` / Supabase | `evaluateRules` on each SSE tick for that **mint** | Yes, if `execution_mode` is `autopilot` and rule fires |
| **Autopilot strategy rules** | `strategies[]` in Autopilot (lifted to `page`) | `evaluateStrategyRules` only in **`autopilot`** mode, and only for strategies that match the tick | Yes — `fireStrategyRuleTrade` → `trade/execute` |

**Critical wiring detail (Autopilot):** in [`page.tsx`](../apps/ops-console/app/page.tsx), strategy rules are evaluated only when

- global **`execution_mode === 'autopilot'`**,
- strategy is **armed** and **enabled**,
- **`s.token_mint === mint`** (the `mint` for the **active SSE price stream**).

So the **chart / streamed token** for that strategy’s slot must be the strategy’s `token_mint` — or that strategy’s rules **do not** run on that price loop. (If your chart is on BONK but the strategy is bound to another mint, you won’t get Autopilot evaluation for that strategy until the chart and `token_mint` align with how you intend to trade.) Design strategies with that in mind.

---

## 5) Global caps vs strategy (execution limits)

- **Global** (Supabase / Settings UI): `slippage_bps`, `max_trade_size_sol`, `max_priority_fee_lamports`, kill switch, circuit breaker, `dry_run`, etc.
- **Per-strategy** `config` on the slot: defaults; **per-rule** overrides for slippage where implemented.
- Effective combination is in [`lib/execution-limits.ts`](../apps/ops-console/lib/execution-limits.ts) and enforced again server-side in `trade/execute` for priority and slippage.

---

## 6) First tiny SOL test (safe order of operations) — TEO only for LIVE

**Plain English:** “Open the runbook on TEO, use **devnet** and **tiny** size first” means: sit at the **signing** URL, follow the numbered steps below in order, don’t skip preflight, and don’t go **LIVE** mainnet until you’re bored of **Simulate**. Same list, expanded with *why* each step exists: [`PILOT-VS-AUTOPILOT-AND-TEST-CHECKLIST.md`](./PILOT-VS-AUTOPILOT-AND-TEST-CHECKLIST.md) §3.

Use **this checklist** on the **machine that will sign** (TEO, **not** the Vercel URL) unless you are **only** simulating.

1. **Service health:** ops-console listening on **:3100**; `GET /api/execution/preflight?network=devnet` (or `mainnet`) after PIN → **`preflightOk: true`**, `signingHostBlocked: false`, `tradingKeyConfigured: true`.
2. **Network:** set **devnet** first, fund trading wallet with **a little devnet SOL**; confirm **balances** in the header / Wallet panel.
3. **Jupiter + RPC:** `JUPITER_KNIGHT1_*` and Helius (or your RPC) set on TEO; chart prices load (SSE not dead).
4. **Manual path first:** use **Server Swap** (or smallest manual `trade/execute` path) for a **minimal** devnet swap to prove signing + send.
5. **Autopilot sim:** set **SIMULATE** (dry run), arm a one-rule strategy, confirm logs / quotes, **no** chain spend.
6. **Autopilot LIVE (tiny):** only after 1–5 are boring; keep **notional** below your comfort cap; **max trade** + kill switch in mind.
7. **Mainnet:** repeat preflight for `mainnet`; network lock rules if you use armed strategies (see app behavior).

**Vercel:** use the mirror to **rehearse UI + simulate** and read Supabase-backed state; do **not** expect LIVE signing there.

---

## 7) Agent / “Optimus + Knight1 + Knight2” (foreshadowing — not the trading hot path)

- **agent-gateway** on **:4400** (TEO) runs tools / project agents, separate process from **Next** trade signing.
- The ops-console **proxies** to the gateway with **`HEADLESS_URL` + `HEADLESS_KEY`** (server-only preferred) on routes like **`/api/agent/teo/*`** — see [`lib/teo-config.ts`](../apps/ops-console/lib/teo-config.ts). That way the **browser** never needs to hit `:4400` directly (mixed content, Vercel can’t hit private LAN).
- **Grok/LLM chat** and **Jupiter data** are different layers: trading execution stays **`trade/execute`** on TEO; agents are **orchestration / chat / tools**.

When you “talk to the dev UI from the library,” you still want that session to **hit your TEO-backed** Next + gateway — same as the “remote operator” story in [`OPERATOR-REMOTE-TEO-SETUP.md`](./OPERATOR-REMOTE-TEO-SETUP.md) (identity + **which origin** you opened).

---

## 8) Diagram: who talks to what (alerts, charts, trade)

```mermaid
flowchart LR
  subgraph client["Browser"]
    CH[Chart / prices SSE]
    AP[Autopilot + Launchpad]
    EV[Event log / push]
  end
  subgraph teo2["TEO :3100"]
    API[Next API routes]
  end
  subgraph data["Data plane"]
    J2[Jupiter data KNIGHT2]
    RPC[Helius / RPC]
  end
  subgraph sign["Sign plane — TEO only"]
    J1[Jupiter tx KNIGHT1]
    KM[Keypair in memory]
  end
  CH -->|/api/chart/stream| API
  AP -->|strategies, preflight| API
  API --> J2
  API --> RPC
  API -->|execute| J1
  KM --> API
  API -->|alerts| EV
```

---

## 9) Keeping notes “perfect”

- **Architecture** changes → update `ARCHITECTURE-V2.md` and this file’s diagrams if the flow changes.
- **New env** → `apps/ops-console/.env.example` + `pnpm config-map`.
- **New safety gate** → `lib/signing-guard.ts` / `lib/execution-gate.ts` / this §6 checklist.

**Last review:** 2026-04-22 — aligned with `ruleEvaluator` + `page.tsx` Autopilot gating and `trade/execute` stack.
