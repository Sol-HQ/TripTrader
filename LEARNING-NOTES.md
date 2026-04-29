# LEARNING-NOTES.md — Operator's Deep-Understanding Notebook

> **Purpose.** This file is the operator's (I.o.'s) durable learning notebook for
> the KnighTrader project. It explains the *structure, wiring, and function* of
> the system in plain language — big picture and small picture, particle and wave.
>
> **Convention.** Append-only. New entries get a date. Old entries stay put. If
> something changes, write a new dated entry that says "SUPERSEDES entry X: …".
> Do not overwrite. Do not rewrite. Do not truncate. This is a memory file, not
> a handbook.
>
> **Relationship to other memory files:**
> - `HANDOFF.md` → current-state snapshot + "what just shipped"
> - `BUILD-HISTORY.md` → per-session changelog
> - `CURSOR-AGENT.md` → Cursor agent's own append-only log
> - `LEARNING-NOTES.md` (this) → operator's conceptual understanding, answered questions, mental models
>
> When the operator asks "how does X work?" or "what did we learn today?", the
> answer gets recorded here so the next session starts further ahead than this
> one did.

---

## Entry 1 — 2026-04-20 · Three Machines, One Trading Terminal

**Context.** Operator asked for a clear, plain-language explanation of:
- What wallet keys live where, and why
- What "hot path" means and which machine runs it
- What actually breaks if PRIMARY, TEO (headless), Vercel, or GitHub goes down
- How to reach the headless unit from a random URL
- Whether Ollama is actually running (it isn't — gateway is using Groq cloud)

Operator also expressed feeling under-equipped to communicate with TEO directly
when Copilot/GitHub access was throttled. This entry is the answer.

---

### 1. The Three Machines — A Single-Sentence Each

- **PRIMARY** = your dev PC. The only machine that holds wallet private keys. The only machine that may ever sign or send a Solana transaction. Runs the UI during daily use, and runs the trading bot when you're trading.
- **TEO (headless)** = your Ryzen 3 2200G box at `192.168.100.150`. No wallet keys. Runs a small HTTP server (the agent gateway) that lets any authorized machine ask it to look at the codebase or run OS commands. Can run a local LLM (Ollama) or delegate to Groq cloud.
- **Vercel** = optional public home for the UI only. No bot. No wallet keys (per the design — see §4 for the current violation).

Three machines. Three jobs. Zero overlap on secrets.

---

### 2. The Hot Path vs. The Cold Path — What "Hot" Means

These are terms from real-time systems. They're not metaphors.

**The Hot Path** is the sequence of steps from "a trade happens on Solana" to
"the bot decides whether to act on it." Every millisecond on this path costs
you price accuracy. Anything slow on this path loses money.

```
  ① Helius streams a trade event (or Jupiter poll returns a new price)
            ↓  (~50 ms network)
  ② Candle engine updates the 1-second candle for that token
            ↓  (sub-millisecond, in-memory)
  ③ Rule engine evaluates each rule (price drop %, volume surge, etc.)
            ↓  (sub-millisecond, pure arithmetic)
  ④ If a rule fires → Jupiter quote → build tx → sign → send
            ↓  (~1–2 seconds, signed locally, broadcast to Solana)
  ⑤ Result logged to Supabase
```

**Zero LLMs in that chain.** Not one. That is the *golden rule* of the project
(see `SOUL.md §Core Principles`, `deployment-architecture.md §Golden Rule`).
The moment you put an LLM between steps ②–④, your latency goes from ~10 ms to
~2000+ ms and the price has already moved. An LLM can't be in the hot path.

**The Cold Path** is everything else: the UI, the agent chat, the memory
system, the analysis, "what do you think of this token?" conversations,
dashboards, settings edits, incident review. Cold path can take 30 seconds per
response and no one cares. That's where AI lives.

---

### 3. Who Runs What — The Precise Table

Based on the authoritative doc (`docs/architecture/deployment-architecture.md`)
and verified against source code (`services/trading-bot/src/index.ts`,
`services/agent-gateway/src/index.ts`).

| What | Machine | Port | Process | Must be on? |
|---|---|---|---|---|
| Ops-Console UI (Next.js 15) | PRIMARY (dev) *or* Vercel | `:3100` locally / 443 via Vercel | `pnpm dev` or serverless | Only when you want to use the UI |
| **Trading Bot** (hot path: ingest+candle+rules+execute) | **PRIMARY ONLY** | — (no HTTP port; locks UDP `:39741` as singleton) | `pnpm start` in `services/trading-bot` | Only when you want the bot awake |
| Agent Gateway (System + Project agents) | TEO | `:4400` | scheduled Windows task, auto-restart | Any time you want to talk to TEO |
| Ollama (local LLM) | TEO | `:11434` | Windows service | Only if Agent Gateway is configured to use `ollama` provider — currently it is using `groq` cloud instead |
| Supabase (Postgres + REST) | Cloud | 443 | managed | Always |
| Helius WSS (trade firehose) | Cloud | — | managed | Only when bot is running WSS mode |
| Jupiter Price/Swap | Cloud | — | managed | Always (price polling + swap execution) |

**Trading bot detail.** `services/trading-bot/src/index.ts` is a single Node.js
process. It boots in this order: load config → connect Supabase → purge stale
data → load settings → create rate limiters → load watchlist + rules → start
candle engine → start price poller (Jupiter) → optionally start Helius WSS
→ sit in an event loop. It has **no HTTP server**. You interact with it by
editing its Supabase-backed config (watchlist, rules, settings) and by reading
its logs. It locks port 39741 to prevent two bots running at once.

---

### 4. Wallet Keys — The Current Reality vs. The Intended Design

This is the thing you were asking about and it's the most important section.

**The intended design** (per `HEADLESS-IDENTITY.md`, `cross-machine.md`, `deployment-architecture.md`):

```
┌─────────────────────────────────────────────────────────────┐
│  PRIMARY  — holds BOTH trading + funding wallet private keys│  ✅
│  TEO      — holds NO wallet keys, ever                      │  ✅
│  Vercel   — holds NO wallet keys, ever                      │  ← intended
└─────────────────────────────────────────────────────────────┘
```

Rationale: the bot that signs transactions must run where the keys are. The
keys must live on a machine you physically control. Vercel is multi-tenant
serverless — lots of processes, shared runtime. TEO is headless and auto-executes
tasks without prompt, so keys there = keys that run code on auto-pilot. Only
PRIMARY is a single-tenant, operator-attended machine. Keys go there.

**What is actually on each machine right now** (verified this session):

| Secret | PRIMARY `.env.local` | TEO `.env` | Vercel env |
|---|---|---|---|
| `TRADING_WALLET_PRIVATE_KEY` | ✅ present (correct) | ❌ must not exist | ⚠️ **present (violation — must remove)** |
| `FUNDING_WALLET_PRIVATE_KEY` | ✅ present (correct) | ❌ must not exist | ⚠️ **present (needs confirmation — likely same as trading)** |
| `TRADING_WALLET_ADDRESS` | ✅ | (read-only copy OK) | ✅ fine (public address) |
| `FUNDING_WALLET_ADDRESS` | ✅ | (read-only copy OK) | ✅ fine (public address) |
| `HELIUS_API_KEY` | ✅ | ✅ if bot runs there | ✅ fine |
| `GROQ_API_KEY` | ✅ | ✅ (gateway currently uses Groq) | ✅ fine |
| `SUPABASE_SERVICE_KEY` | ✅ | ✅ | ✅ fine |
| `AGENT_GATEWAY_KEY` (server side) | — | ✅ (auth token) | — |
| `NEXT_PUBLIC_HEADLESS_KEY` | ✅ (same value as above) | — | ✅ (same value) |
| `SITE_PIN` | ✅ | — | ✅ |
| `NEXT_PUBLIC_SITE_PIN` | ✅ | — | ✅ |

**Conclusion.** The operator's memory of "I was trying to keep them all on the
headless machine" is *not quite right* — the design always placed wallet keys
on PRIMARY, not on TEO. TEO is deliberately wallet-less so it can auto-execute
without risk. The real concern is that Vercel has the trading wallet private
key and it shouldn't. That's the fix.

**Action (not executed yet, waiting for operator approval):**
1. Remove `TRADING_WALLET_PRIVATE_KEY` and `FUNDING_WALLET_PRIVATE_KEY` from
   Vercel (all three environments: Development, Preview, Production).
2. Rotate both keys on-chain (create new wallets, transfer balances).
3. Leave public addresses in Vercel (they're not secrets — they're printed on
   every on-chain tx).
4. Keep service_role, Helius, Groq, Supabase URLs in Vercel — those are needed
   for the UI to read state; they're secrets but they're the *right* secrets
   for a serverless runtime.

---

### 5. What Breaks If Each Machine Goes Down

| If this dies… | …this stops working | …this still works |
|---|---|---|
| **PRIMARY** goes offline | Trading bot (no signing, no execution); local UI at `:3100`; live signing for swaps; dev-mode filesystem tools | Vercel UI (reads Supabase fine); TEO gateway (independent); all agent chat via cloud providers; Supabase state; historical data |
| **TEO** goes offline | Agent Gateway (`:4400`); System Agent + Project Agent; any UI feature using "headless" mode in the AgentChat panel | Trading bot (completely independent); signing/execution; ops-console UI; cloud AI providers (Groq, xAI, GPT, Claude, etc.); Supabase |
| **Vercel** goes offline / un-deployed | Public URL of the UI (if you were using it) | Everything else. Local `pnpm dev` at `:3100` serves the identical UI. Vercel is optional. |
| **GitHub** goes offline (or your Copilot account gets throttled) | Ability to `git push/pull`; GitHub Models API (one of 7 AI providers); CI/CD to Vercel via git | Everything else. The repo is cloned locally on both machines. Cursor + Claude 4.7 runs independent of GitHub. Vercel deployments triggered via `vercel --prod` still work without git. |
| **Supabase** goes offline | Bot startup (needs to load settings); persistence of candles, rules, positions; agent memory; cross-machine task queue | In-memory trading (bot keeps running on cached rules until next flush); agent chat to cloud providers (unless they use memory tools) |
| **Helius** goes offline | WSS stream (if enabled) | Jupiter price polling (the default — always on) |
| **Jupiter** goes offline | Price polling; swap quote/build/execute | Helius WSS data intake; rule engine can still fire on WSS data |

**Headline:** TEO and the trading bot are **independently fault-tolerant**.
Either can die and the other keeps working. This was by design.

---

### 6. The Ollama Confusion — Resolved

The docs describe TEO as "the headless machine running Ollama for local LLM
inference." That was true in an earlier phase. **Current reality (verified
today via `GET /api/health`):**

```json
{
  "status":"ok",
  "uptime":12801,
  "hostname":"TEO",
  "provider":"groq",
  "ollama":null,
  "agents":{
    "system":{"model":"llama-3.3-70b-versatile"},
    "project":{"model":"llama-3.3-70b-versatile"}
  },
  "timeoutMs":90000
}
```

The gateway is configured to use **Groq cloud** as the active provider. Ollama
is installed on TEO but the gateway isn't talking to it. This is why responses
from "headless" mode are fast (~3s) instead of slow (~60-120s).

**Why the switch happened** (per `HANDOFF.md` §What Just Shipped 2026-04-14):
"Model Downgrade to 7B — TEO runs qwen2.5:7b. 14b was too slow on Ryzen 3 2200G
(CPU-only). 7b responds in ~60-120s." Then at some point it was switched
further, from local 7B to Groq cloud, because 60-120s is unusable for chat.

**What this means for the operator:**
- "Local-only AI" is not currently an option through the gateway. If TEO's
  internet goes out, the gateway's Groq calls fail.
- Ollama can be re-enabled at any time by editing TEO's `services/agent-gateway/.env`
  (set `INFERENCE_PROVIDER=ollama` or equivalent — check `inference.ts`).
- If you want truly-local, offline-capable AI on TEO, the Ryzen 3 2200G is
  your bottleneck. A newer CPU or a cheap GPU would let you run a useful 7B
  model at usable speeds.

---

### 7. Talking to TEO From a Random URL — The Operator's Actual Ask

> "I don't know if maybe I need another intelligent model to handle that so
> that I can talk to this headless unit just from a random URL."

Right now the gateway is only reachable on the LAN (`192.168.100.150:4400`).
Three clean ways to make it reachable from anywhere:

**Option A — Cloudflare Tunnel (recommended).** Free, no port forwarding, no
static IP needed, encrypted, you get a public HTTPS URL that points at TEO.
Install on TEO, run once, get a URL like `knightrader-teo.trycloudflare.com`.
Put that URL in Vercel as `NEXT_PUBLIC_HEADLESS_URL`. Done.

**Option B — Tailscale.** Free for personal use. Creates a private virtual
network. Every device you install Tailscale on can reach every other one by a
clean hostname. `http://teo:4400` works from your laptop, your phone, wherever.
No public URL exists, which is more secure. Slightly harder to use from
Vercel (would need a Tailscale Funnel).

**Option C — SSH reverse tunnel** via a $5/mo VPS. Most control, most setup.
Not recommended unless Option A or B can't work.

**Can I (Cursor) talk to it too?** Yes — already verified this session, from
PRIMARY over LAN. If you add Option A, I can talk to it from Cursor even when
I'm not on the same network.

---

### 8. "I Need Another Model to Handle the Headless Unit" — Proposal

The operator said talking through the UI feels clumsy because "I don't know the
commands that well enough to guide him." This is a real UX gap. Three ways to
close it:

1. **A translator agent.** Right now the UI just sends your raw message to the
   gateway which hands it to System or Project agent. We could add a small
   layer in front: operator types "check if trading bot is running" in plain
   English → translator formats it as "run `tasklist | findstr node` on TEO
   and summarize" → System agent executes it. This is ~2 hours of work to a
   first draft. Lives in `apps/ops-console/app/api/agent/chat/route.ts` as a
   new "headless-pilot" mode.

2. **A runbook menu.** Simpler: a dropdown of common asks — "Check gateway
   uptime", "Rebuild project", "Pull latest git", "Run tests" — that map to
   canned gateway calls. One button, one known-good command. Lives in
   AgentChat.tsx as a "Headless Quick Actions" panel. ~3 hours.

3. **Shortcut commands.** Slash commands like `/health`, `/pull`, `/build`,
   `/status` that hit the gateway with specific queries. Fastest to use day-to-day
   once muscle memory builds. ~1 hour.

Recommendation: ship **#2 (runbook menu) and #3 (slash commands)** together.
They reinforce each other and give the operator predictable, named, discoverable
controls without needing an extra LLM in the loop.

---

### 9. What I (Cursor) Can Do For TEO Right Now — Verified

I have the gateway URL (`http://192.168.100.150:4400`) and the bearer key on
this machine. I just called `/api/system` and got a response. This means from
inside this Cursor session I can:

- `GET /api/health` → check TEO's uptime and provider status
- `POST /api/system` → ask TEO's System Agent to run OS commands and summarize
  (ask "is the trading bot running?", "what's disk usage?", "tail the gateway log")
- `POST /api/project` → ask TEO's Project Agent to read/search the codebase on
  its side (useful for cross-checking: does TEO's git have the same commit I do?)

I will **not** call these endpoints without the operator's say-so, and I won't
ask TEO's system agent to do anything destructive without explicit approval.
But the wire is live. If the operator says "ask TEO what time it is", I can
do that in one round trip.

---

## Entry 2 — 2026-04-20 · The Two-Fold Machine, The Lock Tree, and the Network-Unification Rule

**Context.** Operator corrected several of my assumptions from Entry 1 and handed
me a precise architectural picture. This entry records those corrections and the
new rules they imply, so no future session has to re-derive them.

**Also records the outcome of the deep-research pass that preceded the
`v1-frozen-2026-04-20` tag.** Tag was cut at commit `384cbc9` (HEAD at the time
of writing), before any code changes from this session landed.

---

### 1. The Two-Fold Machine — Upper Panel vs. Lower Bot

The KnighTrader UI is not one trading machine. It is **two**, stacked on one
screen, and they do not share state.

```
┌──────────────────────────────────────────────────────┐
│  UPPER (manual trade panel — top right)              │
│  ─ outside the lock system                           │
│  ─ Browser wallet    → Jupiter mobile widget direct  │
│  ─ Trading/Funding   → custom panel that MIRRORS     │
│                        Jupiter's API routing and     │
│                        signs server-side (because    │
│                        the widget requires a browser │
│                        extension which our server    │
│                        wallets can't have)           │
│  ─ Has its own Helius-send toggle                    │
│  ─ Has its own network mode display                  │
├──────────────────────────────────────────────────────┤
│  LOWER (bot / strategy autopilot — below)            │
│  ─ Inside the lock system                            │
│  ─ Always uses Jupiter routing (gamified dev plan)   │
│  ─ Has Helius-send toggle for special cases          │
│  ─ Exists only to fire rulesets when conditions hit  │
└──────────────────────────────────────────────────────┘
```

**Do not assume the upper and lower match.** Their settings *can* diverge today
(they read different state). That divergence is acceptable for manual use — it
is **not** acceptable for network mode. See §4.

**SUPERSEDES any earlier assumption that the upper-right panel is governed by
the strategy-lock tree.** It is not. It is its own manual execution surface.

---

### 2. The Lock Tree — What Each Lock Actually Means

The operator's words: "each strategy has rules and rulesets, each ruleset has
quote token and spend token locks, any rulesets have if/and/why differentials
on firing orders, round-trip swaps have two swaps in one ruleset (A,B), once a
strat is ruleset-locked and all rulesets are locked the strat can be locked,
then once locked we ARM for fire and launch."

**Mapping onto the existing code** (verified by reading
`apps/ops-console/components/AutopilotPanel.tsx` — the `StrategySlot` and
`StrategyRule` types):

| Operator's vocabulary | Code's field | Where |
|---|---|---|
| Strategy | `StrategySlot` | `AutopilotPanel.tsx` |
| Ruleset | `StrategyRule` (one row) | inside a slot's `rules[]` |
| Quote token lock | `tokens_locked: boolean` (FROM/TO pair) | per rule |
| Spend token lock | `target_locked: boolean` (price trigger) | per rule |
| Whole-ruleset lock | `locked: boolean` | per rule |
| Strategy-level lock | `locked: boolean` | per slot |
| Round-trip swap | two `StrategyRule` rows sharing `chain_group` with `chain_leg: 'A'` and `'B'` | per slot |
| Fork logic (if/and/why) | `dependency: 'none' \| 'prev_filled' \| 'prev_not_filled' \| 'any_above_filled' \| 'all_above_filled'` | per rule |
| Network snapshot | `locked_network: 'devnet' \| 'mainnet'` | per slot, set at arm-time |
| ARM | `armed: boolean` | per slot |
| Observe/alert linearity | `alert_mode: 'linear' \| 'continuous'`, `alert_max_fires`, `alert_cooldown_ms` | per rule |

**The chain (what must be true before a strategy can fire):**

```
per rule:     target_locked  AND  tokens_locked  →  rule-level locked
per slot:     every rule's locked = true         →  slot-level locked
per slot:     locked = true AND armed = true     →  launch-eligible
global:       bot_settings.execution_mode = 'auto' (ARMED+LIVE)  →  fires
```

**What is missing in code today** (from a glance — not yet verified every line):
- No aggregate "all rulesets locked?" gate on the slot — the slot `locked` flag
  is set independently of rule `locked` flags. A mis-set lock can slip through.
- No Launchpad UI that shows this tree visually; today it lives inside
  AutopilotPanel's strategy editor.
- No strategy-level "dependency on another strategy" — round-trip is within a
  slot via `chain_group`, but the operator's phrasing "round-trip swaps have
  two swaps in one ruleset (A,B) in one strategic ruleset sequence" maps to
  chain_group, not to two linked slots. **Correction to my prior read:
  round-trip is two linked *rules* inside one strategy, not two linked
  strategies.** This matches code; my earlier summary was wrong.

**Naming note for future sessions.** The code says "rule" for what the operator
calls "ruleset." The code's words and the operator's words drift apart here. I
will not try to rename the code. I will use code names in code and operator
names when talking to the operator, and this table is the bridge.

---

### 3. The Trading Modes — Simplified to Two

**SUPERSEDES the three-mode model** (`observe` / `alert` / `auto`) scattered
through the docs and the `bot_settings.execution_mode` key.

Operator's decision:

| Mode | Description | What the bot does |
|---|---|---|
| **OBSERVE** | Default resting mode | Watches, computes rules, logs alerts, sends notifications. **Never signs or sends.** |
| **ARMED + LIVE** | Active trading mode | Everything OBSERVE does, plus: when a locked-and-armed rule fires, it signs and sends. |

"Alert" is not a separate mode — it's a permanent feature of OBSERVE. Alerts
always flow out (toast, push, log). The switch is only "are we also acting on
them."

**Where the mode lives in code today:** `bot_settings.execution_mode`. Currently
stored as `"autopilot"` (per live Supabase read). That value is not in the
two-mode vocabulary. Rail 2 action: rename to `"armed_live"` vs `"observe"` and
migrate. Deferred, tracked.

**Display rule:** wherever the mode is shown in the UI, the network mode
(mainnet/devnet) and recent-blockhash freshness and wallet-connection status
must be shown in the same block. One header, one truth, four indicators.

---

### 4. The Network-Unification Rule — **HARD CONSTRAINT**

Operator's words: "both upper and lower run on main or dev at the same time,
nowhere can we switch this on accident, and all use the same."

**Current reality** (verified by searching the code this session):

- `NEXT_PUBLIC_NETWORK_MODE` env var is the default — read at 4 places (`page.tsx`,
  `wallet-manager.ts`, `WalletProviderWrapper.tsx`, and each wallet/trade route
  accepts a `network` body param that *overrides* the env).
- Each wallet/trade route (`/api/wallet/send`, `/api/wallet/transfer`,
  `/api/trade/execute`) trusts a client-provided `network` body param:
  `network === 'mainnet' ? 'mainnet' : 'devnet'`. That means the upper panel's
  toggle and the lower bot's toggle can diverge.
- `StrategySlot.locked_network` takes a per-strategy snapshot at arm-time, but
  it's per-strategy, not global.

**The rule the operator has now fixed:**

1. There is one network mode for the whole application at any given instant.
2. It is stored in `bot_settings.network` in Supabase (the field already
   exists — verified).
3. Both the upper manual panel and the lower bot read that value and **do not
   accept a network override** from the client body.
4. Changing the network mode requires an explicit confirmation flow (hold-to-confirm
   + SitePin re-entry — same pattern as the existing `HoldToConfirm` component),
   and it is **refused** if any strategy is currently armed, or any trade is
   in-flight, or the mode toggle was changed less than 30 seconds ago.
5. Devnet is "for now and rough testing." Default UI state, default docs,
   default muscle memory is **mainnet**.

**Display.** Network mode appears in the header *once*, large, color-coded
(green for mainnet, amber for devnet). It also appears next to every wallet
card and every strategy card, but always reading from the single source. It
never shows the env var — only the DB value.

**This is Rail 2 work.** It is not Rail 1. But I am recording it now because
the rule is binding and must survive session resets.

---

### 5. The Launchpad vs. Settings Split

**Rule:** The Settings tab holds **user preferences**. Nothing else.

All bot/trading controls move to a new **Launchpad** section:

- Strategy slots (view, edit, lock, arm)
- Network mode toggle (with the guards from §4)
- Mode toggle (OBSERVE vs ARMED+LIVE)
- Kill switch (operator-initiated stop)
- Circuit breakers (bot-initiated auto-stop, with their thresholds)
- Pre-flight "engine-lights" panel — shows which of the gates in §2 are green
- Launch button — enabled only when every gate is green + slot is armed + mode
  is ARMED+LIVE

Settings keeps: plan tiers, rate-limit overrides, retention, credit budgets,
log level, polling intervals, UI preferences, notification preferences,
alert-mode defaults.

This split is not implemented yet. It is Rail 2 and part of Rail 3 (lock model).

---

### 6. Kill Switch vs. Circuit Breaker — The Operator's Question Answered

| | Kill Switch | Circuit Breaker |
|---|---|---|
| **Who trips it** | Operator (human, deliberate) | Bot (auto, on condition) |
| **How it trips** | Big red button in Launchpad; long-press + PIN | Threshold breach: max drawdown, stale price, quote failure rate, slippage excess, consecutive losses, explicit rule list |
| **What it does** | Immediately flips `execution_mode` to `observe` + sets `kill_switch_engaged = true` in `bot_settings` + cancels any in-flight builds (not in-flight sends — can't cancel those on chain) + logs incident | Same end-state as kill switch, plus: records which breaker tripped + locks itself until operator acks |
| **How you reset it** | Another deliberate button press + PIN | Operator must **acknowledge** in Launchpad (sees what tripped, why, confirms safe), then release the breaker, which also requires PIN |
| **Where they can appear** | One global (Launchpad header), one per strategy slot (pause this strategy only) | Global (portfolio-level) and per-strategy (slot-level) and per-rule (rule-level) — operator can place them wherever needed |
| **Default state** | Off (not engaged) | Armed (breakers are always watching) |

**The operator's phrasing** — "knowledge of these can be universal, so we can
place them anywhere in our rulesets and strategy sequence" — maps to a single
`breaker.ts` module whose `check(scope)` function is called at each scope (global,
slot, rule) and which reads its thresholds from `bot_settings` with scope overrides
stored on the slot or rule itself.

**Rail 4 work.** Not Rail 1.

---

### 7. End-State Goal — Headless Keyholding (Future, Rail 6)

The operator's long-term vision: a dedicated headless signing service. Not
TEO as it stands — TEO is deliberately wallet-less today — but either a
hardened upgrade of TEO or a new box whose only job is to hold keys, receive
pre-built unsigned transactions from PRIMARY (over a mutually authenticated
channel), sign them, and return the signed bytes for PRIMARY to broadcast.

**Why this is the endgame:**
- PRIMARY never holds the raw private key material on disk at rest.
- The signer machine never has an internet-facing UI surface.
- The ops-console lives on Vercel with *zero* key material (the Rail 1 end-state).
- Compromise of any single machine doesn't compromise the keys.

**This is months of work.** Requires: request signing protocol, policy engine
on the signer ("refuse any tx that spends >X SOL"), operator approval UI for
unusual transactions, HSM-style key storage on the signer (OS keyring, TPM, or
YubiHSM depending on budget), network segmentation.

Tracked here so it doesn't drift out of memory. Not on this session's plate.

---

### 8. Auth Coverage Inventory — Verified This Session

`grep -n requireAuth apps/ops-console/app/api/**/route.ts` (Apr 20, 2026):

**Mutation routes — all 9 authed** ✅

| Route | Methods | `requireAuth` present |
|---|---|---|
| `/api/settings` | PATCH | ✅ |
| `/api/settings/health` | (POST) | ✅ |
| `/api/settings/retention` | POST | ✅ |
| `/api/rules` | POST, PATCH, DELETE | ✅ all three |
| `/api/agent/chat` | POST, PUT | ✅ both |
| `/api/trade/execute` | POST | ✅ |
| `/api/wallet/send` | POST | ✅ |
| `/api/wallet/transfer` | POST | ✅ |
| `/api/wallet/balances` | GET | ✅ (authed even though GET — wallet addresses + balances) |

**Read-only routes — 6 unauthed GETs** (intentional, low risk)

- `/api/jupiter/quote` (public Jupiter proxy)
- `/api/watchlist` (watchlist read)
- `/api/positions` (positions read)
- `/api/token/info` (token metadata)
- `/api/chart/stream` (SSE)
- `/api/chart/spot` (chart snapshot)

**The real auth work for Rail 1** is not adding auth to GETs — it is fixing the
auth that already exists (`lib/api-auth.ts`):

- Line 13: drop the `NEXT_PUBLIC_SITE_PIN` fallback (A2).
- Line 17: when no `SITE_PIN` is configured and the process is not local-dev,
  fail closed instead of allowing through (A3).

Exact change plan is in the Rail 1 brief Cursor is about to deliver to the
operator separately. **No code changes applied yet.**

---

### 9. Manual Panel Signing Flow — Verified Exactly

The upper manual panel (for Trading / Funding wallets) uses a custom UI that
mimics the Jupiter widget's flow, but because our server wallets have no
browser extension, the signing must happen **server-side on PRIMARY**. That's
why the private keys must live in the ops-console's `.env.local` and why they
must *never* leave PRIMARY.

The call chain:

```
 WalletPanel.tsx (upper UI)
   → fetch POST /api/trade/execute (or /api/wallet/send, /api/wallet/transfer)
       → apps/ops-console/app/api/trade/execute/route.ts
           → lib/wallet-manager.ts:getTradingKeypair()  (loads from env)
           → lib/wallet-manager.ts:signTransactionOnly(tx)
           → connection.sendRawTransaction(tx.serialize())
```

No other code path signs. The trading bot's `services/trading-bot/src/execution/jupiter.ts`
is **stubbed** — it logs "PAPER" or "BLOCKED" and does not sign. Confirmed by
reading the file line 1 through the end. The "bot executes trades" capability
is an empty shell today, and that is consistent with where the project is:
manual trading from the UI is live; bot auto-execution is pending the
completion of Rails 1 through 5.

---

### Summary of Entry 2

- The UI is two independent machines (upper manual, lower bot). Lock system
  governs only the lower one.
- The lock tree has 3 per-rule locks → 1 per-slot lock → ARM → LAUNCH.
  `tokens_locked` = Quote lock, `target_locked` = Spend lock, `locked` = whole rule.
- Modes are OBSERVE and ARMED+LIVE. Alerts flow in both.
- Network mode is global, one source of truth (`bot_settings.network`), and
  cannot be flipped accidentally. Devnet is rare.
- Launchpad is a new section for bot/trading controls. Settings keeps user
  prefs only.
- Kill switch = operator; Circuit breaker = bot; both end in the same safe
  state; both require explicit unlock.
- Endgame is headless-keyholding on a dedicated signer machine.
- All 9 mutation API routes are authed. Rail 1 fixes the auth helper itself,
  not the routes.
- All actual signing today is in ops-console API routes on PRIMARY. The trading
  bot's executor is a stub.

---

## Entry 3 — 2026-04-20 (overnight) · The TEO Pipe — Why It Was Broken, What Actually Fixes It

**Context.** Operator said: "When those lines are run to the dev unit and my remote... I need clear lines to my Ollama and I need slash commands and some kind of key or map as well for how I can speak to my learned agent." They had been unable to trust the headless because it kept feeling unresponsive or silent. This entry is the full post-mortem + the fix that shipped overnight.

---

### 1. What was happening (root cause analysis)

Five things were wrong, each quietly contributing to "the headless doesn't work":

**(a) Mixed-content block.** The chat in `AgentChat.tsx` was calling `${headlessUrl}/api/project` **directly from the browser**. When the ops-console was served from Vercel (HTTPS), Chrome/Firefox refuse to speak plain HTTP to `192.168.100.150:4400` — silently. The browser throws a console error and the app catches a generic exception with a message that blamed `GITHUB_TOKEN`. The operator saw "Connection error" and assumed the agent was broken. It wasn't. The browser was refusing to speak.

**(b) No System Agent access from DEV+Remote.** The code hardcoded `effectiveMode = 'headless-project'` whenever `devHeadless` was checked (old `AgentChat.tsx:204`). The OS-control agent — the one that can actually `run_command`, `list_processes`, `network_info`, etc. — was unreachable through the UI. The operator could never "do anything" through TEO because the right agent was behind a toggle that didn't exist.

**(c) 30-second client timeout.** The old client had `AbortSignal.timeout(30_000)`. The gateway's Ollama ceiling is 180s. If the operator ever flipped the gateway to Ollama (which is what they wanted — local inference, no cloud dependency), every request would be killed client-side before Ollama could warm up and answer.

**(d) Wrong error copy.** The catch block said: *"Connection error — check GITHUB_TOKEN in .env.local, or start Ollama with: ollama serve."* That message is for the local agent path, not the headless path. It made it look like the app had lost its mind.

**(e) No liveness signal.** The chat header had a generic "🖥 Headless (PRJ)" label. It showed up even when TEO was powered off. The operator had no way to tell at a glance whether TEO was reachable, alive, slow, or misconfigured.

### 2. What shipped (permanent fix)

New files (all additive — nothing existing was removed):

- `apps/ops-console/lib/teo-config.ts` — server-side TEO URL+key resolver. Preference order: `HEADLESS_URL`+`HEADLESS_KEY` (server-only) → `NEXT_PUBLIC_HEADLESS_URL`+`NEXT_PUBLIC_HEADLESS_KEY` (legacy, still works). Never imported by client components, so the key cannot leak to the browser bundle when the operator migrates to the server-side pair.

- `apps/ops-console/app/api/agent/teo/health/route.ts` — GET proxy to TEO `/api/health`. Requires SITE_PIN. Returns 200 always, with `ok: false` + `error` + `hint` when TEO is down. 5s timeout.

- `apps/ops-console/app/api/agent/teo/[agent]/route.ts` — POST proxy for `system` and `project`. Requires SITE_PIN. Forwards `{message, history}`, adds the `HEADLESS_KEY` bearer server-side, 180s timeout, returns 502 with `hint:` on unreachable/timeout.

- `apps/ops-console/lib/slash-commands.ts` — the command map for the operator's dev agent, as code. 23 commands: `/help`, `/tools`, `/health`, `/ps`, `/sys`, `/disk`, `/net`, `/port`, `/ls`, `/run`, `/tail`, `/find`, `/tree`, `/git`, `/grep`, `/grep:ts`, `/read`, `/routes`, `/components`, `/migrations`, `/deps`, `/skill`, plus aliases. `parseSlashCommand()` expands the slash to a plain-English prompt that's pre-disambiguated for the right tool — so even a small local model routes reliably.

- `apps/ops-console/components/TeoLivenessBadge.tsx` — polls the health proxy every 30s. Shows ⚫ (not configured) / 🔴 (unreachable) / 🟡 (slow) / 🟢 (healthy with provider + uptime). Click-to-expand popover with hostname, provider, system/project model, timeout, latency, and whether the config came from `server` or `public` env.

- `docs/TEO-COMMAND-MAP.md` — the human-readable operator's reference. How to open the line, the two agents, every slash, the security blocks, typical workflows, known limits, and where the plumbing lives.

Surgical edits to `apps/ops-console/components/AgentChat.tsx`:

1. Added `headlessAgent` state (SYS | PRJ) and fixed `effectiveMode` to honor it in DEV+Remote. USER+Remote is locked to `headless-project` (read-only).
2. Replaced the direct-to-TEO fetch with `/api/agent/teo/${targetAgent}`. Browser never talks to TEO again.
3. Added slash-command interception before the fetch. `/help` and `/tools` short-circuit without a network call. All other slashes expand to explicit tool prompts.
4. Bumped timeout from 30s → 180s.
5. Rewrote the catch-block error to be mode-aware: headless failures say "TEO request failed. Click the TEO badge above for details." Local failures keep their old copy.
6. Added a SYS / PRJ sub-toggle that appears only when DEV + Remote are both on.
7. Embedded `<TeoLivenessBadge />` in the header when Remote is checked.
8. Input placeholder now shows the relevant slash commands inline.

### 3. How the call path looks now

**Before (broken on Vercel):**
```
Browser ──HTTP──> 192.168.100.150:4400   ← BLOCKED (mixed content)
```

**After (works everywhere):**
```
Browser ──same-origin HTTPS──> /api/agent/teo/{system|project}
           (Next.js server)  ──HTTP/tunnel──> TEO :4400
```

From PRIMARY (localhost, HTTP everywhere) the effect is the same — the Next.js server just calls TEO's LAN IP. No mixed content, no change in behavior.

### 4. What this means for the operator

- **One place to look** for TEO health: the green/red pill in the chat header. 30-second heartbeat.
- **One place to find commands**: `/help` inside the chat OR `docs/TEO-COMMAND-MAP.md` on disk.
- **SYS vs PRJ is explicit**: they're two different buttons now, not hidden behind a mode guess.
- **Errors are honest**: when TEO is down you see "TEO unreachable — gateway may be down" instead of "check GITHUB_TOKEN".
- **The key stops leaking to browsers** once the operator migrates from `NEXT_PUBLIC_HEADLESS_KEY` to `HEADLESS_KEY` in .env / Vercel. Both still work; server is preferred.
- **Ollama migration is unblocked**: the 180s client timeout removes the ceiling that was forcing the gateway to stay on Groq. When the operator flips TEO to Ollama, the UI won't time out before Ollama answers.

### 5. What did NOT change (deliberately)

- The gateway itself (`services/agent-gateway/*`) is untouched. Its security model, rate limit, timing-safe auth, and blocked-command patterns are exactly what they were.
- The existing `{headlessUrl, headlessKey}` localStorage override in the Settings panel still exists as a fallback. If the operator prefers that flow, it still works — but the badge and proxy use the server-env config.
- No wallet-manager or signing-path changes. Rail 1 stays intact.
- No commits. No pushes. No Vercel env edits.

### 6. Remaining TEO work (future sessions)

- **Public tunnel for Vercel** — currently `HEADLESS_URL` on Vercel needs to point to something Vercel's serverless runtime can reach (Cloudflare Tunnel, Tailscale Funnel, or a port-forward). On PRIMARY, `http://192.168.100.150:4400` is fine.
- **Streaming responses** — gateway already uses the OpenAI SDK; adding `stream: true` + SSE passthrough would make long answers feel faster.
- **Gateway provider toggle from UI** — flip TEO between Ollama and Groq without editing env files. Would require a PATCH endpoint on the gateway that swaps inference config at runtime.
- **Audit log panel** — last N `run_command` calls with timestamps. TEO already logs them to console; surface them in the UI.
- **Warm-up on mount** — if TEO is running Ollama, automatically hit `/api/warm` on first chat load.

---

### Summary of Entry 3

- The "dev → remote" path wasn't broken — it was being silently blocked by mixed-content and misrouted to the wrong agent.
- Fixed with a server-side proxy (`/api/agent/teo/*`) that also shields the gateway key from the browser bundle.
- SYS vs PRJ is now a visible button, not hidden state.
- 23 slash commands + a live liveness badge + a full command-map doc give the operator deterministic, legible control over TEO.
- Zero changes to wallets, signing, or the gateway itself.
- No code committed — everything staged for the operator to smoke-test in the morning.

---

## Entry 4 — 2026-04-20 (morning) · Keys, TEO Ground Truth, and the Sync Fan-Out

**Context.** After sleeping on the overnight work, the operator asked three things:
1. "Get the keys where they need to be on PRIMARY, and explain how they're there."
2. "I need to know how I interact with what's going on on the headless unit."
3. "When GitHub Copilot limited my use, I was stuck. I don't want to be stuck again."

This entry captures the answers and the new doc that makes them durable.

### 4.1 Keys — already in place

`.env.local` at `apps/ops-console/.env.local` already contains both `TRADING_WALLET_PRIVATE_KEY` and `FUNDING_WALLET_PRIVATE_KEY` (verified via PowerShell env-name scan — values never printed). The Vercel removal the operator did this morning is what closes the loop. No key migration is needed; the safer architecture is now the real architecture.

### 4.2 How the code uses the keys — one path, no branches

```
Browser click
  → POST /api/trade/execute (or /wallet/send, /wallet/transfer)
  → requireAuth(SITE_PIN)                ← auth
  → assertCanSign()                       ← refuses on Vercel (Rail 1)
  → getTradingKeypair()                   ← bs58.decode + Keypair.fromSecretKey
  → signTransactionOnly(tx)               ← sign in memory
  → connection.sendRawTransaction(...)    ← broadcast
```

`wallet-manager.ts` caches the `Keypair` as a module-scoped singleton. The private bytes never leave the Node.js process. They go straight from env var → decoded Keypair → into `@solana/web3.js`'s signer. No file I/O, no logging, no wire transmission. The trading-bot's `jupiter.ts` is still a stub and signs nothing.

### 4.3 TEO — verified alive

`curl http://192.168.100.150:4400/api/health` returns:
- `status: ok`
- `uptime: 67870s` (≈ 18.8 hours — stable)
- `hostname: TEO`
- `provider: groq` (Ollama is dormant; `ollama: null`)
- `agents.system.model: llama-3.3-70b-versatile`
- `agents.project.model: llama-3.3-70b-versatile`
- `timeoutMs: 90000`

So TEO has been up ~19 hours with no intervention. The operator's concern about "no idea if it's alive" is now answered by the liveness badge added overnight, and will be answered every 30 seconds going forward.

### 4.4 The sync fan-out — one source of truth, three downstream sinks

```
PRIMARY  ── git push ──►  GitHub  ── auto ──►  Vercel (ops-console)
                               ├── manual ──►  TEO  (ssh + git pull + gateway restart)
                               └── script ──►  Supabase (pnpm supabase db push, only on migrations)
```

Rules I now hold:
- **GitHub is the hub.** Every machine reads from it; no machine writes to another directly.
- **TEO does NOT auto-sync.** Code changes only reach TEO when someone SSHes in and `git pull`s. Until then, TEO's Project Agent is reading a stale copy.
- **Supabase migrations don't auto-apply.** Schema changes are deliberate, explicit, logged.
- **`.env.local` never propagates.** Each machine has its own env file.

### 4.5 Five ways to reach TEO — the "I'm not stuck" promise

When any one interaction path fails, four more remain:
1. UI liveness badge + slash commands (normal).
2. Hit the ops-console proxy via curl (if the UI is broken).
3. Hit TEO's gateway directly via curl (if ops-console is broken).
4. Parsec into TEO's desktop (if the gateway is broken).
5. SSH into TEO (if everything else is broken).

This is recorded in `docs/OPERATOR-GUIDE.md` §5 and §6 so the operator can bookmark/print it.

### 4.6 What went into the new `docs/OPERATOR-GUIDE.md`

One self-contained doc, structured so the operator can skim to the section they need:
- §1 three-machine summary table
- §2 where keys live + how they're loaded + verification command
- §3 what runs on TEO (verified health response included)
- §4 how work flows (the fan-out diagram above)
- §5 five independent ways to interact with TEO
- §6 "I'm stranded" playbook (5 scenarios)
- §7 daily smoke test (8 steps)
- §8/§9 before-sleep / on-return hygiene
- §10 the five files kept open in one's head
- appendix: exact env-var reference per machine

This is the doc I want the operator to read if they've been away for a week, or if they're onboarding a future collaborator, or if they just want to sanity-check what's real.

### 4.7 What this session did NOT change

- No code behavior changed.
- No keys moved.
- No Vercel config touched (operator already removed the keys).
- No TEO config touched (it's been running fine).

Everything delivered was explanation + the durable doc. The one structural change (OPERATOR-GUIDE.md) is pure documentation — safe to commit, safe to push.

### 4.8 Honest meta-note

The operator asked for "triple check all your work." I did: (a) typechecked all three services (clean), (b) verified TEO with a live HTTP call (up 18.8h), (c) confirmed `.env.local` has the expected var names set without printing values, (d) re-read `wallet-manager.ts` to make sure my description matches the code. The only thing I did NOT do is run `pnpm dev` and click through the UI — that's the operator's call, because the UI smoke test is theirs to own, not mine.

---

## Version

| Field | Value |
|---|---|
| LEARNING-NOTES version | 1.3.0 |
| Created | 2026-04-20 |
| Last appended | 2026-04-20 (Entry 4 — keys, TEO, sync fan-out, OPERATOR-GUIDE) |
| Author | I.o. + Claude Opus 4.7 (via Cursor) |
| Depends on | CURSOR-AGENT.md, HANDOFF.md, HEADLESS-IDENTITY.md, docs/architecture/deployment-architecture.md, docs/TEO-COMMAND-MAP.md, docs/OPERATOR-GUIDE.md |

---

## Entry 5 — 2026-04-28 (security + throughput + persistence)

### What we learned
- Public-key fallbacks (`NEXT_PUBLIC_*_KEY`) are not an acceptable long-term compatibility layer for gateway auth. They drift into browser-visible territory and increase blast radius.
- Even with auth and signatures in place, replay windows remain a practical exploit vector until duplicate delivery detection exists.
- Interval-based async polling in SSE can silently overrun upstream rate limits; sequential scheduling is safer and more predictable under latency spikes.

### What we changed
- Required auth for `GET /api/rules`.
- Removed public gateway-key fallback in server resolver.
- Added replay mitigation for GitHub and Helius webhooks.
- Serialized chart stream tick execution to prevent overlapping fetches.
- Added watchdog script for app/tunnel/url self-heal checks.

### Why this matters
- Tightens key custody boundaries.
- Reduces chance of unauthorized strategy exposure.
- Preserves throughput under real-world jitter and upstream slowness.
- Improves autonomous recovery posture when the stack degrades.
