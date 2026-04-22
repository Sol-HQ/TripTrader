# Pilot area vs Autobot, two rule engines, test checklist, simulator, agent (plain English)

**Audience:** I.o. (operator) and any engineer joining cold. This ties together naming, code reality, and the pre-funding checklist in **human sentences**.

---

## 1) Product direction (names you’re using)

| Your name (direction) | What it is in the app **today** | Code / UI |
|-------------------------|----------------------------------|-----------|
| **Pilot / Pilot settings** (not “AI Autopilot”) | A **personal** area: **alarms, watches, notes**, future **profile**, **per-user wallet views** (your multi-wallet story). | Largely **User Pilot** — legacy **price rules** in `page.tsx` state (`rules`), **User Pilot** / **WATCH** / **NOTIFY** modes, toasts, Event log. *Renames and a dedicated “Pilot” tab are product polish — behavior is this track.* |
| **Autobot / Autopilot** | **Strategies, strategy slots, rules, Launchpad, ARM** — the **sequential trading machine**. | **Autopilot** tab: `strategies[]`, **Autopilot** global mode (`autopilot` + `dry_run` / LIVE), `evaluateStrategyRules` → `/api/trade/execute` when a rule actually fires. |

**Important:** The word **“Autopilot”** in the app today means the **trading** autopilot (strategies + execute path), not “AI driving everything.” When docs say **“User Pilot”** they mean the **alerts/legacy rule list**, not a separate marketing name — your **“Pilot settings”** vision maps onto that track plus future settings UI.

---

## 2) “Two rule systems” — what we meant **technically**

There are **two evaluators** in the client hot path (see `app/page.tsx` on each price tick):

| Engine | State | When it runs | Can call `trade/execute`? |
|--------|--------|----------------|----------------------------|
| **Legacy / User Pilot** | `rules` (global list, often tied to **chart token**) | `evaluateRules` when `token_mint ===` streamed mint | **Only if** global mode is `autopilot` and that legacy rule is configured to auto-trade. Often used as **alerts** in `observe` / `alert`. |
| **Strategy / Autobot** | `strategies` (slots, each with `StrategyRule[]`) | `evaluateStrategyRules` when global mode is **`autopilot`**, strategy **armed+enabled**, and `strategy.token_mint ===` **this** tick’s mint | Yes — `fireStrategyRuleTrade` with caps from settings + `execution-limits`. |

**Same `POST /api/trade/execute`** for both, **only on the host that has the wallet key** (TEO in prod). The difference is **which UI and which state** built the “rule” (legacy vs strategy slot), not a different signing binary.

**Your consolidation story:** over time, **move “personal pilot” stuff** (alarms, notes, wallets) into a clear **Pilot** surface; keep **strategies** under **Autobot/Autopilot**. Docs will track that as the UI lands.

---

## 3) What we meant by the “checklist / §6” before you load real SOL (step by step)

This is the **boring safety list**, not a mystery:

1. **Be on the machine that signs** (TEO) for anything **LIVE**, or use **Simulate** on any mirror. Open [`docs/END-TO-END-TRADING-AND-WALLETS.md`](./END-TO-END-TRADING-AND-WALLETS.md) and follow **its §6** literally.
2. **Preflight** (Autopilot → **Safety**): **Run preflight (this host)** is truthful for wherever you opened the app (on Vercel, `preflightOk` is **supposed** to be false). **You do not need a monitor on the headless TEO box:** set **`TEO_OPS_CONSOLE_URL`** on the mirror (or laptop) to the HTTPS (or Tailscale) base URL of **ops-console on TEO** (the Next app on `:3100`, not `:4400`), keep **`SITE_PIN` the same** on both, then use **Run preflight (TEO via URL)** or open **Launchpad** (it auto-merges TEO preflight when the local host is not “GO”). That hits `GET /api/execution/preflight-via-teo`, which server-side fetches TEO’s `GET /api/execution/preflight`.
3. **Start on devnet** (optional but wise): a **tiny** balance, one **manual** server swap, confirm tx lands.
4. **Then** Autopilot **Simulate** (paper): rules fire, quotes log, no SOL sent.
5. **Then** a **very small** LIVE test if you’re comfortable.

**“Walk §6 with devnet and minimal size”** = do steps in that doc in order, **small** amounts, **devnet** first if you want training wheels.

---

## 4) “Safety” alerts and toasts (why they nag)

Common causes (not an exhaustive list):

- **Kill switch** (`trading_halted`) — live execution blocked; Autopilot will log “blocked.”
- **Circuit breaker** tripped (too many live completes in the rolling window).
- **Notification permission** in the browser (a “safety” style prompt from the app).
- **Simulator inventory warnings** (⚠ unlinked / over) — they are **not** the same as the **Safety** tab; they mean “rule 2’s fixed amount doesn’t line up with what rule 1’s math suggests in this *fake* model.”

If you only opened **Simulate** and still see “blocked,” check **Settings / global mode** and **Safety** toggles, not just the sim.

---

## 5) Sequence Simulator — what it is and isn’t

- **Is:** determinist **if price moves like this, who fires when** — like a **step sequencer** (order + gates). No network, no Jupiter.
- **Isn’t:** **not** live BURNIE/SOL quotes, **not** the same number as the **← prev output** on-chain (that size is known only after the prior leg fills in production).

**Fixes in flight:** `prev_output` no longer shows a fake `0.05` as if it were the trade size; start price default is no longer a fake **$100** for memecoins; help text calls out sequencer + “Use live” for chart alignment.

**Still to forge (backlog):** a richer **sequencer strip** (visual rail like a DAW), and optional **Jupiter quote** pass for sim (network call, clearly labeled).

---

## 6) Launchpad / Firing chain — `0.05` and stale text

- **Root cause for chain legs:** `amount_source === 'prev_output'` still had a **placeholder** in `amount_sol` (e.g. `0.05`) for **internal / migration**; some UI read that field. **Launchpad** is updated to use [`formatLaunchpadRuleFullLine`](./END-TO-END-TRADING-AND-WALLETS.md) for honest copy; the **Firing chain** in Strategies view uses `← prev` without printing that placeholder for display — if any line still glues `0.05` on, treat it as a **bug to grep** for `amount_sol` in **swap + prev** branches.

- **“Live every inch”** = chart SSE + your mint set; the **sim** will always be one step **behind** real quotes until we add an explicit **“quote sim”** mode.

---

## 7) Agent + Knight1/2 + Optimus (the “hardwired” story, one paragraph)

- **TEO** runs **ops-console** (`:3100`) and **agent-gateway** (`:4400`).
- **Trades** = always **`/api/trade/execute`** on the **Next** server that has the wallet (Jupiter **KNIGHT1** for transaction surfaces; **KNIGHT2** = data in [`docs/JUPITER-KEYS.md`](./JUPITER-KEYS.md)).
- **Dev chat / “talk to the box”** = Next **`/api/agent/teo/*`** **proxies** to the gateway with **`HEADLESS_URL` + `HEADLESS_KEY`** (`lib/teo-config.ts`) so the **browser** never calls LAN raw from HTTPS/Vercel.
- So: **“hardwired to Optimus”** = the **env points at your TEO**; if you open a host without that env, the proxy has nothing to call.

**Library computer:** same as always — you must be on a URL **served from** the stack that has those keys or that proxy; **Gmail/Access** is the next hardening pass.

---

## 8) Change log (this doc + code)

- **2026-04-22** — This doc; SequenceSimulator: `prev_output` display + inventory skip + default start price; help: sequencer + prev-output truth.
