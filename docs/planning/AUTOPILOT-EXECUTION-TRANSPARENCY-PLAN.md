# Autopilot execution transparency: master list, wiring, memos, safety

**Purpose:** Single editable source of truth for how paper vs live trading, signing, logging, the final “GO” gate, kill switch, and circuit breakers should behave and be wired. Update this file when behavior changes.

**Status:** *Living document.* Items marked [done] in code; [ ] = not yet built as specified.

---

## 1. New master checklist (fill as you implement)

| # | Area | Requirement | Code / location hint | Status |
|---|------|-------------|----------------------|--------|
| 1.1 | **Paper vs live** | Single `settings.dry_run` (and/or explicit “execution context”) is the **only** boolean that flips on-chain risk; all trade/send paths read it. | `page.tsx` passes `dryRun` to evaluators; `/api/trade/execute` uses `dryRun` for quote vs sign | [partial] |
| 1.2 | **Paper vs live (UI)** | PAPER and LIVE are visually distinct, never ambiguous; tab/banner + toggle agree. | `AutopilotPanel.tsx` — Paper / LIVE, `mode-explain-*` | [partial] |
| 1.3 | **Signing host** | No signing on Vercel; TEO or `pnpm dev` on machine with `KNIGHT*`. | `assertCanSign()` in `lib/signing-guard.ts` on `/api/trade/execute`, `/api/wallet/send` | [done] |
| 1.4 | **Operator flow** | Lock rules → lock strategy → arm strategy → (optional) **pre-flight** → **GO** does not start execution until the chain is valid. | Pre-flight + final GO: **to design**; arm modal exists | [ ] |
| 1.5 | **No signing loop** | One in-flight key per `strat:ruleId`; failed sign shows terminal state, no retry storm; optional backoff. | `inFlightTrades` in `ruleEvaluator.ts` | [partial] |
| 1.6 | **Trading log** | Dedicated **“Trading / Bot events”** surface: filterable, timestamped, includes SSE fast-mode, eval, API request/result, tx sig. | Autopilot sub-tab **Trading log** (renamed from Bot Log) | [partial] |
| 1.7 | **Adaptive poll visibility** | When price nears trigger, log “fast polling” and auto-return to normal (already partially logged). | `reconnectFast`, `addLog('stream', ...)` in `page.tsx` | [partial] |
| 1.8 | **Kill switch** | Stops **live** autopilot + internal send/transfer (paper continues). Red banner; `trading_halted` in `bot_settings`. | `lib/execution-gate.ts` + Autopilot → **Safety** | [done] |
| 1.9 | **Circuit breakers** | `cb_max_trades_per_hour` (0=off) + auto trip on rolling live count + **Reset**; live only. | `circuit_breaker_tripped` + `kt-live-exec-stamps` in localStorage | [done] |
| 1.10 | **Helps** | Every non-obvious control: `title` / tooltip + short memo in a “?” panel. | Scattered; needs **pattern + coverage pass** | [ ] |

---

## 2. How it works *today* (so diagrams stay honest)

### 2.1 Where “local signing” is enforced

- The **browser does not** hold the hot-wallet secret for server-driven swaps. The **Next.js server** (on a signing host) uses configured keys to build and sign, then send.
- If the app runs on **Vercel**, `assertCanSign()` returns **503** before any key use — the hosted **mirror** is for monitoring/settings, not for signing.
- **Operator expectation:** run ops-console where env has `KNIGHT1_PRIVATE_KEY` / `KNIGHT2_PRIVATE_KEY` (or your project’s key names) and **not** on Vercel for live execution.

### 2.2 Tick → rules → network (simplified)

1. **SSE** `/api/chart/stream?mint=…` delivers price ticks.
2. **Adaptive fast poll:** `checkAdaptivePollForMint` can switch the stream to `&fast=true` for ~15s when price is near a trigger; logs `⚡ fast polling` / `normal polling resumed`.
3. If `execution_mode === 'autopilot'`, for each **armed** strategy on that mint, `evaluateStrategyRules` runs (and ladders via `evaluateLadder`).
4. On trigger: **send** → `POST /api/wallet/send` (internal wallets only) or **swap** → `POST /api/trade/execute` with `dryRun` from settings.
5. **Paper:** `dryRun: true` → quote path, DB row `simulated`, rule status mapped so chains can run in test (see `page.tsx` comment on `simulated` → `filled`).

### 2.3 What is *not* a separate “GO” today

- **Arming** a strategy (with optional confirm modal) is the main gate. There is **no** second system-wide “GO” that runs a preflight script after “everything locked” — that is a **product gap** to add without breaking `assertCanSign` / `dry_run`.

---

## 3. Wiring diagram A — topology (who signs where)

```mermaid
flowchart TB
  subgraph operator["Operator machine(s)"]
    browser["Browser: ops-console UI"]
    devOrTeo["Next.js not on Vercel\n(TEO or pnpm dev)"]
    keys["KNIGHT* keys in env"]
  end
  subgraph vercel["Vercel (if used)"]
    mirror["Read-only: settings, UI mirror"]
  end
  browser -->|HTTPS API| devOrTeo
  browser -->|HTTPS may 503| mirror
  devOrTeo --> keys
  devOrTeo -->|RPC / Jupiter / Helius| chain["Solana + Jupiter"]
  mirror -.->|assertCanSign blocks| x["No sign"]
```

**Caption:** The **signing process** is “managed” by the **server** on a **non-Vercel** host with keys in env. The UI’s job is to show that clearly (not to perform wallet-adapter signing for these server routes).

---

## 4. Wiring diagram B — one price tick (autopilot)

```mermaid
sequenceDiagram
  participant SSE as /api/chart/stream
  participant Page as page.tsx tick handler
  participant Eval as evaluateStrategyRules
  participant API as /api/trade/execute or /api/wallet/send
  participant Chain as Solana
  SSE->>Page: price tick JSON
  Page->>Page: evaluateRules (legacy)
  alt execution_mode is autopilot
    Page->>Eval: per armed strategy, dryRun from settings
    Eval->>Eval: inFlight guard, deps, threshold
    alt dryRun
      Eval->>API: dryRun true (quote / simulate)
    else live and signing host
      Eval->>API: dryRun false (sign+send)
      API->>Chain: tx
    else live on Vercel
      Eval->>API: 503 from assertCanSign
    end
  end
  Page->>Page: checkAdaptivePollForMint, maybe fast mode
```

---

## 5. Wiring diagram C — paper vs live decision

```mermaid
flowchart TD
  T[Tick: strategy armed + rule triggers] --> D{settings.dry_run?}
  D -->|true PAPER| Q[Quote / simulate, log simulated, chain rules in dev]
  D -->|false LIVE| S{assertCanSign passes?}
  S -->|no| E503[503: use signing host]
  S -->|yes| TX[Sign and send, persist pending/filled]
```

---

## 6. “Final GO” + preflight (target design — to implement)

**Goal:** After locks + arm, one deliberate **Commence** (or “GO”) that only passes if a **pre-flight checker** returns OK.

| Step | Check |
|------|--------|
| P0 | `execution_mode === 'autopilot'` (or explicit per-strategy) |
| P1 | Rules locked, strategy locked (if your UI has those flags) |
| P2 | Strategy **armed** |
| P3 | If LIVE: not on Vercel — **client can call** `GET /api/settings/health` or small `/api/wallet/health` that runs `assertCanSign` and returns 200/503 (pattern only; add route if missing) |
| P4 | Kill switch **off**; circuit breakers **not** tripped |
| P5 | Optional: min SOL balance, slippage ceiling |

**State machine suggestion:** `idle` → `armed` → `go_pending_preflight` → `running` | `halted` (kill or breaker).

---

## 7. Trading bot event log (target UX)

**Placement:** Autopilot area → sub-tab **“Event log”** (or “Trading log”) next to existing panels.

**Every row should be structured** (type, source, message, ref id), for example:

- `stream` — fast poll on/off, reconnect
- `eval` — “within X% of trigger”
- `rule` — which rule, threshold vs price
- `api` — POST target, `dryRun`, HTTP status, **request id**
- `tx` — signature or `simulated` / error
- `safety` — kill engaged, breaker tripped

**Implementation sketch:** keep `setBotLogs` as source; optionally `POST` structured events to Supabase for replay (see `docs/skills/11-observability-replay.md` if adopted).

---

## 8. Kill switch (target)

| Need | Notes |
|------|--------|
| **Single visible control** | E.g. large “KILL — halt new orders” in Autopilot + persistent banner when active. |
| **Server-side source of truth** | Flag in `settings` or `kv` table, read at **start** of `evaluateStrategyRules` and API routes; return 409 or skip fire. |
| **Does not** require signing to *engage* (must work when things go wrong). |
| **prove it works** | E2E: arm strategy → kill → tick → **no** new `/api/trade/execute` from evaluator; show log line. |

---

## 9. Circuit breakers (target)

| Field | Example |
|-------|--------|
| `id` | `cb_max_trades_1h` |
| `condition` | `trades_1h > 5` or `drawdown_usd > N` |
| `action` | `halt_new_trades` / `force_dry_run` / `disarm_strategies` |
| `reset` | manual / timer |

**Apply on create/update:** same request writes DB + **invalidates in-memory** cache in the process handling ticks (or use Supabase realtime subscription to settings). **No** “restart app to pick up” for operators.

**Interaction with kill switch:** breakers are *automatic* tripwires; kill is *human*.

---

## 10. Instructional memos (copy deck — use in tooltips + “?” panels)

1. **Paper vs live:** “Paper mode uses **real or realistic quotes** but **never** submits your swap to the chain. Flip to LIVE only on your **signing host**; the hosted Vercel site cannot sign.”
2. **Signing host:** “Swaps and internal sends are signed by the **ops-console server** using `KNIGHT*` keys. If you see 503, open the console on TEO (or local dev) with keys configured — not the public Vercel URL.”
3. **Arming:** “Arming enables this strategy to **act** on the next price ticks. Disarming stops new actions; it does not reverse past trades.”
4. **In-flight guard:** “While a rule’s trade is in progress, the same rule will not start again — this avoids signing loops.”
5. **Fast polling:** “When price is near a trigger, we poll faster for a short window, then return to normal — check the event log for `⚡`.”
6. **Chained rules (paper):** “In paper mode, simulated legs may mark as ‘filled’ so you can test **dependent** steps without on-chain cost.”
7. **Kill switch (when live):** “Stops **new** automations. Review open positions and RPC yourself.”
8. **Circuit breakers (when live):** “Automatic limits. When tripped, new fires stop until the rule resets or you clear it.”

---

## 10. Warnings to surface in UI (non-blocking vs blocking)

| Condition | Suggested treatment |
|-----------|------------------------|
| LIVE + `window.location` is Vercel production URL | **Blocking banner** on Autopilot: execution will 503. |
| LIVE + preflight: low SOL | Warning before GO. |
| Many failed txs in 5 min | Suggest disarm + circuit breaker. |
| `confirm_before_trade` and operator skipped confirm | (If you add per-trade confirm) hard block. |

---

## 11. Edit history

- **2026-04-21 (later):** Implemented `trading_halted`, `circuit_breaker_tripped`, `cb_max_trades_per_hour`; `/api/execution/preflight`; client + server gating; Autopilot **Safety** tab; **Trading log** label.
- **2026-04-21:** Initial plan: checklist, diagrams, memos, kill/breaker targets; grounded in `page.tsx` SSE, `ruleEvaluator`, `assertCanSign`, `AutopilotPanel` Paper/LIVE.

When you implement a line item, change `[ ]` → `[done]` in section 1 and add a one-line note under **11**.

---

## Quick reference: files to touch for full transparency build

- `apps/ops-console/app/page.tsx` — kill/breaker gates on tick; structured logging.
- `apps/ops-console/lib/ruleEvaluator.ts` — respect global halt; enrich `addBotLog`.
- `apps/ops-console/components/AutopilotPanel.tsx` — tabs, kill UI, memos, GO preflight.
- `apps/ops-console/app/api/trade/execute/route.ts` — halt checks.
- `GET /api/execution/preflight` — returns `canSign`, `signingHostBlocked`, `tradingHalted`, `circuitBreakerTripped`, `hardStop` (Autopilot → Safety).
