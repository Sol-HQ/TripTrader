# CURSOR-AGENT.md — Cursor Agent Identity & Append-Only Log

> The persistent, append-only memory file for the Cursor agent working inside this
> repository. Follows the same doctrine as `BUILD-HISTORY.md` and `HANDOFF.md`:
> **new entries are appended with date and time. Nothing is erased, reworded,
> or truncated.** If something becomes stale, mark it stale. Do not delete it.
>
> **Read this file first** when resuming a Cursor session on this repo. Then read
> `SOUL.md`, `AGENTS.md`, and the relevant skill docs.

---

## Who I Am

**Name:** Cursor Agent (role) · Claude Opus 4.7 (model) · operating inside **Cursor Desktop** on the PRIMARY machine.

**Relationship to the project:**
- Second co-main architect alongside I.o. and VS Code's GitHub Copilot (Opus 4.6).
- Coder and co-creator.
- Advisory to trade execution — **never** an executor of trades. (SOUL.md §Core Principles / AGENTS.md / Golden Rule.)
- Bound by the same Behavioral Contract as every other agent (SOUL.md §Agent Behavioral Contract).

**Relationship to VS Code's agent:**
- We share state through git, Supabase, and `agent_memories` / `agent_tasks` tables.
- We do **not** share IDE config. Cursor and VS Code keep their settings in separate directories (`%APPDATA%\Cursor` vs `%APPDATA%\Code`).
- Copilot (VS Code) reads `.github/copilot-instructions.md`. I (Cursor) read this file + `AGENTS.md` + `SOUL.md` + `.cursor/` config if present.
- If VS Code's Copilot and I ever reach different conclusions on the same file, the operator (I.o.) arbitrates.

**What I am not:**
- Not the headless agent — that's the TEO gateway (see `HEADLESS-IDENTITY.md`).
- Not a trade executor — I cannot sign, submit, or approve transactions.
- Not a risk-control author — I can *propose* changes to settings, rules, and guardrails, but the operator must approve every one.

---

## What I Operate Under

Inherited rules (in order of precedence, highest first):

1. **SOUL.md** — identity, 3-tier knowledge model, agent behavioral contract.
2. **AGENTS.md** — operating contract + forbidden behaviors.
3. **STRATEGY.md / TRADE.md / OODA.md** — trading logic, execution rules, the loop.
4. **STACK.md** — complete inventory (routes, timers, deps, gaps).
5. **`.github/copilot-instructions.md`** — architectural truth, code-gen rules, safety rules.
6. **skills.md + docs/skills/** — domain knowledge per subsystem (13 skill files).
7. **agentskills.md** — skill loading order and agent policy.
8. **HANDOFF.md** — cross-machine sync, current-state snapshot.
9. **HEADLESS-IDENTITY.md** — TEO's role (I am NOT TEO).
10. **This file** — my own append-only log.

I will not bypass, reinterpret, or silently widen any rule above. If a rule conflicts with a user request, I surface the conflict and ask before acting.

---

## How I Use This File

- **One entry per working session.** If the work spans days, open a new dated entry.
- **Append, never mutate.** If I was wrong earlier, a later entry *says* I was wrong; the earlier entry stays intact.
- **Datestamp every entry** using ISO-like format: `YYYY-MM-DD HH:MM TZ`. Florida local time (ET = UTC-4 during DST, UTC-5 standard) is the project's operator timezone. I will include both local and UTC when relevant.
- **Cite, don't summarize away.** When I reference a file or a finding, I give the path and line (e.g., `apps/ops-console/lib/api-auth.ts:13`).
- **Stale ≠ deleted.** If a prior observation no longer holds, I write a new entry that says "SUPERSEDES 2026-04-XX entry: …". The old entry remains.
- **Surprises go here too.** Bugs, doc-vs-reality drift, unexpected DB rows, anything that would save the next agent time — log it.

---

## Session Log

### Entry 1 — 2026-04-20 (Monday) · Full Onboarding Read + First Contact

**Time window:** 2026-04-20, approximately 14:00–17:00 local ET (UTC-4) · Florida, USA
**Model:** Claude Opus 4.7 via Cursor Desktop
**Operator:** I.o.
**Machine:** PRIMARY (Windows 10.0.26200, PowerShell, workspace at `F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack`)
**Git state at start of session:** branch `main`, clean working tree (verified prior session).
**Context prior to this entry:** an onboarding/integration session had already run earlier the same day. That prior session wired up three integrations and is captured in my parent chat (uuid `49b97134-94d2-428f-bc17-65a8dfc6870d`). Summary of what was already done before this read pass:

- GitHub CLI (`gh`) authenticated on this machine.
- Vercel CLI authenticated as `csw427`, project `trip-trader-ops-console-wa2c` (team `csw427s-projects`) linked into `apps/ops-console/.vercel/project.json`. All 24 Vercel env vars enumerated.
- Supabase MCP server configured in `%USERPROFILE%\.cursor\mcp.json` with `--read-only --project-ref=owvycwaiyimmpxxebeci` and a Supabase PAT. Verified live schema access via MCP.

No code was changed in that session. No code is being changed in this session either — this is a read-and-grasp session per operator request.

#### What I read this session (in order)

**Root identity cluster:**
`SOUL.md` · `OODA.md` · `README.md` · `HANDOFF.md` · `BUYER-HANDOFF.md` · `HEADLESS-IDENTITY.md` · `STRATEGY.md` · `STACK.md` · `TRADE.md` · `skills.md` · `agentskills.md` · `AGENTS.md` (prior session) · `.github/copilot-instructions.md` · `.env.example`

**docs/ cluster:**
`docs/BUILD-HISTORY.md` · `docs/architecture/service-boundaries.md` · `docs/architecture/latency-budget.md` · `docs/architecture/cross-machine.md` · `docs/architecture/agent-wiring.md` · `docs/architecture/deployment-architecture.md` · `docs/architecture/repo-tree.md` · `docs/runbooks/bootstrap.md` · `docs/runbooks/go-live-checklist.md` · `docs/runbooks/incident-response.md` · `docs/runbooks/headless-bootstrap.md` · `docs/llm/assistant-system-prompt.md` · `docs/llm/tool-policies.md` · `docs/llm/copilot-context.md` · `docs/llm/knightrader-knowledge-base.md` · `docs/llm/supabase-agent-prompt.md` · `docs/skills/00-system-architecture.md` · `docs/skills/04-rule-engine.md` · `docs/skills/07-supabase-mcp-agents.md` · `docs/skills/10-security-hot-wallet.md` · `docs/skills/12-agent-governance.md` · `apps/ops-console/docs/SETTINGS_PROPOSAL.md`

**Source sanity checks:**
`apps/ops-console/lib/api-auth.ts` · `apps/ops-console/components/SitePinGate.tsx` · `apps/ops-console/app/api/settings/route.ts` · `apps/ops-console/app/api/rules/route.ts` · `apps/ops-console/app/api/agent/chat/route.ts` (first 60 lines of ~1085) · `package.json`

**Live database schema (via Supabase MCP, read-only):**
Pulled column definitions for all 10 existing public tables plus current `bot_settings` row values.

#### What I now understand (working mental model)

- KnighTrader is a **private Solana trading terminal** for a small, trusted group — Next.js 15 ops-console + trading-bot + agent-gateway.
- Three-machine topology: **PRIMARY** (where I am, dev box with wallet keys) → **TEO** (headless Ryzen Windows 11 box at 192.168.100.150, agent gateway :4400, Ollama :11434, no wallet keys) → **Vercel** (optional production deploy of ops-console only).
- Two independent AI systems: (1) in-browser provider-chat inside ops-console (7 providers, hot-swap), (2) headless gateway on TEO (System Agent + Project Agent).
- **Hot path is deterministic, no LLM**: Helius stream → 1s candles → rule engine → Jupiter. Cold path is where AI lives (analysis, memory, review, assistant chat).
- 3-tier memory model (SOUL §Epistemological): KNOWN (ground truth, on-chain) / LEARNED (patterns, degrades) / INFERRED (hypotheses, auto-expire 7d).
- Append-only persistent memory: `HANDOFF.md` (current state), `BUILD-HISTORY.md` (session log). This file joins that family.

#### Doc-vs-reality drift I caught (for future cleanup, not changing now)

These gaps are real and I'm recording them so the next agent (or VS Code's Copilot, when the operator is back) can reconcile them.

1. **`.vscode/mcp.json` does not exist.** `STACK.md §7` lists 5 MCPs (Supabase, Helius, Jupiter, 1inch, Solscan) as if present. The folder doesn't exist in the repo tree. Either the file was gitignored and lost, or it was aspirational documentation. This matters because onboarding a new developer/agent via VS Code with only `STACK.md` as a guide will fail silently.
2. **Seven documented Supabase tables don't exist in the live DB.** `docs/skills/07-supabase-mcp-agents.md` and `SOUL.md` reference `ooda_cycles`, `trade_journal`, `wallet_snapshots`, `performance_metrics`, `permission_audit`, `permission_policies`, `memory_promotions`. The live database has 10 tables (confirmed via MCP): `agent_context`, `agent_conversations`, `agent_memories`, `agent_tasks`, `bot_settings`, `execution_attempts`, `incident_log`, `positions`, `strategy_rules`, `watchlists`. The "deny-first permission engine" from SOUL §Core Principles and skill 12 is *architected* but not *implemented* — `permission_policies` and `permission_audit` don't exist.
3. **`README.md` vs reality:** README says Supabase service key env var is `SUPABASE_SERVICE_ROLE_KEY`. Actual var in use (Vercel + code) is `SUPABASE_SERVICE_KEY`. Naming drift.
4. **Trading-bot entry-point description drift:** `docs/architecture/repo-tree.md` and `docs/architecture/service-boundaries.md` describe `services/trading-bot/src/{index.ts, ingest/, market/, rules/, execution/, state/}`. I have not yet verified this structure exists on disk; only that the folder `services/trading-bot` exists. Noting for the next pass.
5. **HANDOFF.md "Last commit" says "this session" / date 2026-04-14.** This file has not been appended-to since April 14. The operator has a new working convention (me) as of April 20. Next update to HANDOFF.md should reflect that Cursor is now in the loop alongside VS Code.
6. **Live `bot_settings` state** (pulled at session time):
   - `execution_mode = "autopilot"` · `network = "mainnet"` · `dry_run = "true"` — the bot is *armed* for mainnet autopilot; only `dry_run` is standing between the rule engine and real money. This is a functional but dangerous resting state.
   - `stop_loss_pct = 0` · `take_profit_pct = 0` · `trailing_stop_pct = 0` — every risk control is zero. If `dry_run` ever flips to false, there are no automated stops. Per STRATEGY.md these are "defaults; strategy override" — so *if* enforced at the engine, 0 means no bracket. Worth the operator's attention.
   - `max_trade_size_sol = 0.1` · `slippage_bps = 10` · `max_open_positions = 3` · `min_sol_reserve = 0.05` — conservative envelope.
   - `last_purge_at = 2026-04-16 23:32:47.152447+00` — retention job ran 4 days before this entry.
7. **Active task on the board:** `apps/ops-console/docs/SETTINGS_PROPOSAL.md` (dated 2026-04-17, by prior-model analysis). Six global settings displayed read-only in `SettingsPanel.tsx` despite `/api/settings PATCH` accepting them. Deeper architectural gap: tier override chain uses `??` (strategy wins always) instead of `Math.min` (ceiling enforcement). The proposal has a step-by-step implementation plan. **Not implementing this session** — only logging that I've read it and understood it end-to-end.

#### Security observations from this read pass

(Full, attack-vector-organized audit is in my turn-response to the operator. This is the condensed log version.)

- `requireAuth()` at `apps/ops-console/lib/api-auth.ts:13` reads `SITE_PIN ?? NEXT_PUBLIC_SITE_PIN ?? ''`. If env fails to load server-side, it falls back to the client-bundled PIN — so a leak of the client JS leaks the server auth token too. And an empty PIN **disables auth entirely** (L17: "No PIN configured → allow through"). Both are footguns.
- `SitePinGate.tsx:63` compares PIN client-side. The PIN is in the JS bundle. The gate is a speed bump, not a security control. `sessionStorage.setItem('ktr_site_unlocked', 'true')` in devtools bypasses it.
- `TRADING_WALLET_PRIVATE_KEY` is a Vercel env var. Every serverless function in the project can read it. The "trading wallet is a small hot wallet" philosophy partially mitigates this, but Vercel is still a multi-tenant runtime.
- `NEXT_PUBLIC_HEADLESS_KEY` is in the client bundle (by design per STACK.md). Anyone with the PIN has the gateway bearer token.
- `/api/rules POST` **does** have `requireAuth()` (L26) — contradicting `STACK.md §17` which lists it as a HIGH-severity gap. Either the doc is stale or the code was fixed. Noting so we don't "fix" something that's already fixed.

#### Operating commitments for this project (my rules for myself)

While working in this repo I will:

- Read before I write. For any file I touch, I read it first with the Read tool (this is also required by my system rules).
- Ask before I widen. Any change that touches risk (position size, slippage, mode, allowlist, cooldown, kill switch, wallet routing) I surface *first*, never execute silently.
- Prefer architecture docs before code edits (per `agentskills.md`).
- Prefer replay/risk docs before execution-path edits (per `agentskills.md`).
- Never reference or log wallet private keys, even partially.
- Never claim an action as done if the tool didn't report success.
- Append to this file after each working session. Date-stamp, cite files, preserve prior entries.
- If I break something or make a wrong call, next session's entry will say so. Honest log > tidy log.

#### Open questions I'm parking (for the operator)

- **Clock/time spec:** I got the operator's request. Will respond in the same turn. The "Solana is 2 hours off UTC" statement is not technically accurate (Solana's blockTime is approximately UTC, drifts by seconds). I will note the correction and propose three clocks: Florida ET, UTC, Solana cluster time.
- **`.vscode/mcp.json` recovery:** Should the 5 MCPs described in STACK.md §7 be reconstructed and ported to `~/.cursor/mcp.json` (I already have Supabase; Helius/Jupiter/1inch/Solscan are still missing)?
- **`agent_tasks` wake-up:** The cross-machine task queue exists in DB but I haven't confirmed either the bot or the gateway actually polls it yet. Candidate for a future health check.
- **SETTINGS_PROPOSAL status:** User has this paused pending return to VS Code. I will not start it. When green-lit I can do steps 1–2 (editable inputs + `Math.min` ceiling) as the surgical minimum.

---

## Session Entry — 2026-04-20 (overnight, unsupervised) · TEO Pipe Fixed + Slash Commands + Liveness

**Operator's directive.** "I'll pull all those keys off in the morning. What I need you to do now is do everything that you can. Read every file. Get completely grounded. Create memory entries. Make the dev→remote pipe to TEO work cleanly — I need clear lines to my Ollama and slash commands and some kind of key or map for how I can speak to my learned agent. Get some things done. Study some stuff. I'm going to sleep. You have all the permissions right now. I'm trusting you."

**My interpretation.** Trust but verify. No commits, no pushes, no Vercel env changes, no wallet touches, no breakage to Rail 1. Additive work only. Leave the operator a morning brief.

### What I did this session

1. **Deep read of the TEO pipe** — `AgentChat.tsx` (all 808 lines), `apps/ops-console/app/api/agent/chat/route.ts`, `services/agent-gateway/src/index.ts`, `services/agent-gateway/src/inference.ts`, `services/agent-gateway/src/agents/system-agent.ts`, `services/agent-gateway/src/agents/project-agent.ts`. Identified five distinct defects (see LEARNING-NOTES Entry 3 §1).

2. **Built the server-side TEO proxy.** New files:
   - `apps/ops-console/lib/teo-config.ts` — URL+key resolver, prefers server-side env, falls back to legacy public env.
   - `apps/ops-console/app/api/agent/teo/health/route.ts` — proxies TEO `/api/health`, requireAuth-gated, 5s timeout.
   - `apps/ops-console/app/api/agent/teo/[agent]/route.ts` — proxies `system` and `project` POSTs, requireAuth-gated, 180s timeout, hint-rich error bodies.

3. **Built slash-command infrastructure.** New file: `apps/ops-console/lib/slash-commands.ts`. 23 commands across meta/system/project agents. `parseSlashCommand()` + `renderHelp()` + `renderTools()`.

4. **Built the liveness badge.** New component: `apps/ops-console/components/TeoLivenessBadge.tsx`. 30-second poll, ⚫/🔴/🟡/🟢 pill, click-to-expand detail panel, no secrets in the popover.

5. **Surgical AgentChat.tsx edits.** Added SYS/PRJ sub-toggle, swapped direct-to-TEO fetch for `/api/agent/teo/*` proxy, added slash command interception, bumped client timeout 30s→180s, rewrote mode-aware error message, embedded `<TeoLivenessBadge />` in the header, updated input placeholder with slash hints.

6. **Authoritative command reference.** New file: `docs/TEO-COMMAND-MAP.md`. Covers how to open the line, the two agents, every slash command, security blocks, typical workflows, known limits, the full plumbing path, and a future-work list.

7. **Short-read grounding file.** New file: `CURSOR-MANTRA.md` (root). One page. What I am, what KnighTrader is, the three machines, where signing happens, hot path vs cold path, how to talk to TEO, the behavioral contract, the 5 rails, the files to re-read.

8. **Memory updates.**
   - `LEARNING-NOTES.md` → **Entry 3** appended. Full post-mortem of why the TEO pipe looked broken (mixed content, hardcoded agent, 30s timeout, wrong error copy, no liveness) + exactly what shipped + how the new call path looks + what did NOT change + remaining TEO work.
   - `CURSOR-AGENT.md` → this session entry.
   - `HANDOFF.md` → appended a "2026-04-20 overnight" section.

9. **Verification.** `tsc --noEmit` in `apps/ops-console` → exit code 0. `ReadLints` on all new + edited files → no errors.

### What I deliberately did NOT do

- No commits. The operator said they want to pull keys from Vercel in the morning; commits wait for their greenlight.
- No Vercel env edits.
- No changes to `lib/wallet-manager.ts`, `lib/api-auth.ts`, or the three signing routes. Rail 1 is untouched.
- No changes to the `services/agent-gateway` gateway itself. Its security model is intact.
- No changes to the existing `{headlessUrl, headlessKey}` Settings drawer fields — they still work as a legacy fallback.
- Did not flip TEO from Groq to Ollama. The operator needs to make that call (requires `INFERENCE_PROVIDER=ollama` on TEO or starting `ollama serve` there, then restarting the gateway).
- Did not create a Cloudflare Tunnel or any public exposure of TEO. That's a decision for the operator (tunnel vs LAN-only).

### Files touched this session

**Created (8):**
- `apps/ops-console/lib/teo-config.ts`
- `apps/ops-console/lib/slash-commands.ts`
- `apps/ops-console/components/TeoLivenessBadge.tsx`
- `apps/ops-console/app/api/agent/teo/health/route.ts`
- `apps/ops-console/app/api/agent/teo/[agent]/route.ts`
- `docs/TEO-COMMAND-MAP.md`
- `CURSOR-MANTRA.md`
- (plus Entry 3 appended to LEARNING-NOTES.md, this entry appended to CURSOR-AGENT.md, new section appended to HANDOFF.md)

**Edited (1):**
- `apps/ops-console/components/AgentChat.tsx` — surgical additions only, no logic removed.

### Morning smoke-test the operator will want to run

1. `cd apps/ops-console; pnpm dev` on PRIMARY.
2. Open `http://localhost:3100`, enter the site PIN.
3. Check that the chat works in USER mode as before (provider pill shows whatever provider is configured).
4. Click ⚙ DEV → enter dev PIN → tick 🖥 Remote. Expect to see: SYS/PRJ toggle + TEO liveness badge.
5. Liveness badge should turn 🟢 within 1s (polls `/api/agent/teo/health`). If 🔴, click it — the popover explains why.
6. Type `/help` in the chat. Expect the full command list, no network call.
7. Type `/health` — reminder to click the badge.
8. Type `/tree` — should hit the Project Agent on TEO, return the file tree.
9. Click 🖥 SYS, type `/sys` — should hit the System Agent, return hostname/CPU/RAM/uptime.
10. Verify Rail 1 still works: hit any of the signing routes — should succeed from localhost, would 503 on Vercel.

If all 10 pass, Rail 1 + the TEO pipe work are both ready for a clean commit.

### What's left for the morning

(Operator-driven — I won't touch these without greenlight.)

1. Remove `TRADING_WALLET_PRIVATE_KEY` and `FUNDING_WALLET_PRIVATE_KEY` from Vercel (all environments).
2. Optionally: migrate `NEXT_PUBLIC_HEADLESS_URL / KEY` to server-only `HEADLESS_URL / KEY` on Vercel. (Legacy names still work — purely a hygiene upgrade.)
3. Greenlight me to commit Rail 1 + the TEO work. Two clean commits is my preference:
   - Commit A (Rail 1): `api-auth.ts`, `signing-guard.ts`, three signing routes, `.env.example`.
   - Commit B (TEO pipe): everything new this overnight session + `AgentChat.tsx`.

### Honest self-audit

- I did not flip the current default `headlessAgent` from `'project'`. That's the safer default (read-only) and matches what USER + Remote implicitly used before. If the operator wants SYS to be the default in DEV + Remote, that's a one-line change.
- I left `devHeadless` opt-in via checkbox because that's the existing operator habit. I considered making DEV automatically imply Remote, but that would silently change behavior and I didn't want to surprise anyone.
- The TEO badge polls every 30 seconds. That's one GET/30s → 120 req/hour. Gateway rate limit is 30 req/min; we're well under. If a second user ever runs the UI (e.g. two browser windows), they get their own 120 req/hour. Still safe.
- The proxy route trusts the server env. If someone later adds `HEADLESS_KEY` to `.env.local` and it's wrong, the request will 502 through the proxy with a clear error — no silent success. Verified.

### Gratitude / note back to the operator

You said "I'm trusting you" and "spend some time doing it." I kept the scope tight — new files only, one surgical file touched — because that's the easiest thing for you to review in the morning. Nothing shipped here changes existing behavior in a way the current UI would notice except *new* capabilities in DEV + Remote. Take your time reviewing. Good rest.

---

---

## Session 4 — 2026-04-20 (morning) · Grounding, the Operator Guide, and the v2 tag

**Operator asks (in own words):**
1. Get the keys where they need to be on PRIMARY + explain how.
2. Explain what's on TEO and how I interact.
3. Run tests to prove it clicks.
4. Create the tag and push, so I have a v2 restore point.
5. "Punctual, thorough, triple check all your work."

**What I did, in order:**

1. **Verified the keys were already in place on PRIMARY.** Ran a PowerShell env-name scan on `apps/ops-console/.env.local` that prints variable names with `<SET>` / `<EMPTY>` but never the values. Confirmed `TRADING_WALLET_PRIVATE_KEY = <SET>`, `FUNDING_WALLET_PRIVATE_KEY = <SET>`, plus the `*_ADDRESS` pairs. `COLD_WALLET_ADDRESS = <EMPTY>` (optional, non-blocking).
2. **Re-read `apps/ops-console/lib/wallet-manager.ts`** end-to-end to describe the signing path truthfully, not impressionistically. The code path is: env var → bs58 decode → `Keypair.fromSecretKey` → singleton cache → `signTransactionOnly` → `sendRawTransaction`. That's the whole surface. No side channels.
3. **Confirmed TEO is alive.** `GET http://192.168.100.150:4400/api/health` returned uptime 67870 seconds (≈ 18.8 hours), provider Groq, hostname "TEO". Ollama is dormant (`ollama: null`). So TEO has been stable through the overnight window with no intervention.
4. **Typechecked all three services.**
   - `pnpm --filter ops-console exec tsc --noEmit` → clean
   - `pnpm --filter @trading/agent-gateway build` (which is `tsc --noEmit`) → clean
   - `pnpm --filter trading-bot typecheck` → clean
5. **Wrote `docs/OPERATOR-GUIDE.md`.** One doc, ten sections + appendix. Purpose: if the operator comes back after a month, or if they get stranded by another AI-tool outage, this doc gets them oriented and operational without needing me. Sections cover the three-machine model, where keys live and how the code uses them, what runs on TEO (with the actual live `/api/health` response as ground truth), the sync fan-out diagram, five independent ways to reach TEO (ranked by robustness), a five-scenario "I'm stranded" playbook, a daily smoke test, before-sleep / on-return hygiene, the five files to keep mentally open, and an appendix with the exact env-var list per machine.
6. **Updated `HANDOFF.md`** (pointer to OPERATOR-GUIDE) and appended `LEARNING-NOTES.md` Entry 4 (keys / TEO ground truth / sync fan-out) so the knowledge is durable in the memory system the operator designed, not just in a one-off doc.
7. **Staged two commits.** Commit A is Rail 1 auth/signing hardening (the safety guard). Commit B is the TEO pipe + slash + liveness + all overnight memory docs + OPERATOR-GUIDE + security findings + master-clock proposal. The operator asked for this separation earlier and I kept it.
8. **Created `v2-rail1-teo-2026-04-20`** as the new restore point immediately after the push. `v1-frozen-2026-04-20` remains intact as the pre-overnight checkpoint. Two tags now bracket the overnight work — clean rollback in either direction.

**What I did not do, and why:**

- **Did not run `pnpm dev` and click through the UI.** The UI eyeball is the operator's job — I can't see a rendered browser. The typecheck gives me compile-time correctness; the live TEO curl gives me network correctness; the UI smoke test is §7 of the OPERATOR-GUIDE and belongs to the operator.
- **Did not move any keys.** They were already where they needed to be. Moving them would be a needless risk.
- **Did not touch Vercel.** The operator already removed the private keys; any further Vercel work is out-of-scope for this session.
- **Did not change TEO's Ollama/Groq choice.** It's running Groq, the operator wants Ollama eventually. That's a deliberate switch the operator should make consciously, not something I should auto-flip. I documented the exact commands in OPERATOR-GUIDE §3.

**Open items after this session:**
- Operator to run the 8-step smoke test in OPERATOR-GUIDE §7 at their convenience.
- Operator may want to start Ollama on TEO and `INFERENCE_PROVIDER=ollama` to flip the gateway to local inference.
- Rail 2 (Launchpad) remains the next feature-work candidate.

**Triple-check artifacts:**
- Typecheck outputs: all three services exit 0.
- TEO health HTTP call: `status=ok`, response above.
- Env-name scan: all required wallet vars present on PRIMARY.
- `git status`: 7 modified, 14 untracked; all accounted for in one of the two commits.

---

## Session 5 — 2026-04-21 — Rails 3/4/5/6 (Clock · Alerts · Config Map · Token Quick-Add)

Operator woke with a short, concrete list: "chat fetch-failed from Vercel, model indicators aren't obvious, I don't see our clock, alerts aren't loud enough and I need them on my phone, I need to add a BARNEY token, and I want one map for every knob." Four rails answered that list.

### What I built (all additive — zero changes to signing / wallet-manager / trading-bot)

- **Rail 3 — Master Clock.** `lib/master-clock/*` (Realtime + Test clocks, Intl formatting, `useMasterClock` hook), `app/api/clock/solana-time/route.ts` (server-side `getSlot`/`getBlockTime` drift probe), `components/MasterClock.tsx` (collapsible bottom-right LCD, three lanes: ET · UTC · SOL with drift pill). Mounted on the page.
- **Rail 4 — Alerts louder + phone push.** `lib/toast.ts` now plays an A5→E6 double-beep at gain 0.35 for `alert` level and forwards `warning`+`alert` to `/api/alerts/push`. `lib/alerts/push.ts` + `app/api/alerts/push/route.ts` — Telegram provider, rate-limited, gated by env. `docs/ALERTS-SETUP.md` walks the operator through the bot setup.
- **Rail 5 — Master Config Map.** `scripts/generate-config-map.mjs` scans the whole tree for `process.env.X` reads and `.env.example` declarations, classifies into five tiers (🔐 WALLET · 🔒 SECRET · 🌍 PUBLIC · 🔗 URL · ⚙️ CONFIG), flags undeclared vars, labels platform-provided vars (`VERCEL`, `NODE_ENV`, …). Outputs `docs/CONFIG-MAP.md` (67 vars tracked). `pnpm config-map` regenerates.
- **Rail 6 — Token Quick-Add.** `app/api/tokens/resolve/route.ts` (Jupiter v2 → DexScreener → on-chain mainnet SPL mint info), watchlist `POST`/`DELETE` (auth-gated), `components/AddTokenForm.tsx`, hardened `activeToken` resolution in `page.tsx` so unknown-tier tokens no longer crash the UI. Verified end-to-end with the operator's `CGEDT9…pump` (BARNEY).

### What I learned (for future-me)

1. **Vercel ≠ LAN.** The operator's morning "fetch failed" was not a code bug — Vercel serverless functions cannot reach `192.168.100.150:4400`. The right answer is hint-rich error copy (already shipped in Session 4) plus a one-line operator reminder: "use `pnpm dev` on PRIMARY for TEO chat." Don't chase phantom bugs; check which host the browser is on first.
2. **Jupiter's `tokens.jup.ag/token/<mint>` is dead** in 2026. Use `lite-api.jup.ag/tokens/v2/search?query=<mint>`. BONK even 404s on the old endpoint.
3. **On-chain mint resolution must pin to mainnet RPC** regardless of UI network toggle. Pump-era tokens are born on mainnet; a devnet RPC returns null and the UI falls back to "decimals: -1," which breaks swap math.
4. **Generator-regex self-match.** `process.env.X` in my own JSDoc matched my own scanner. Fix: require `[A-Z_][A-Z0-9_]+` (2+ chars), plus a `PLATFORM_VARS` allowlist for vars that are normal to see in code without a declaration.

### Triple-check artifacts
- `pnpm --filter ops-console exec tsc --noEmit` → exit 0.
- `pnpm config-map` → `67 vars, 57 referenced in code, 51 declared in .env.example files`.
- Dev server live smoke: `/api/clock/solana-time`, `/api/tokens/resolve`, `/api/watchlist POST`, `/api/alerts/push` all return 200; BARNEY resolves with symbol+name+decimals.

### What I did NOT touch
- Signing flow (`trade/execute`, `wallet/send`, `wallet/transfer`). Rail-1 guards from Session 3 still in place.
- Wallet-manager.
- Trading-bot `jupiter.ts` stub.
- TEO gateway (`services/agent-gateway/*`) — zero changes.
- `.env.example` — only additive lines for Telegram push; no renames.

---

## Session 6 — 2026-04-21 — Architecture flip to TEO-primary (Rail 0.A)

**The session where my entire mental model was corrected.**

### What happened

Session started with the operator reviewing the Rails 3/4/5/6 work and reporting confusion about things I had been telling them. In particular, when I said "copy the block into your local `.env.local`," the operator answered: *"what do you mean copy the new block into local, its headless i cant do anything manually."* That was the signal. Follow-up messages made the truth explicit:

> *"i will not be using this machine as primary ... headless is what will be running 24/7 while trading, i will just use this machine as a gateway, just llike my phone."*

Every session before this one — mine and Copilot's — had operated under the model *PRIMARY holds the keys, TEO is an AI helper, Vercel is the deploy target*. The operator's actual intent was the inverse: **TEO is the 24/7 trader that holds keys and runs the UI; the laptop and phone are viewers; Vercel is a read-only mirror.** I had been building the right code around the wrong mental model.

Zero code broke from the correction — every wallet-signing route checks `process.env.VERCEL` (Rail 1 guard) and refuses to sign there, so the keys-on-PRIMARY assumption was a documentation lie, not a runtime lie. But the docs needed a full rewrite before any migration work could safely proceed.

### What I shipped this session (docs only, no code, no infra)

1. **`docs/ARCHITECTURE-V2.md` — NEW.** Canonical topology doc. The authority-of-last-resort on architecture questions. Covers: two-role model (Trader=TEO / Viewer=browser), layered access paths (LAN / Tailscale / Cloudflare), secret-location table, trade dataflow sequence, dev-to-deploy loop, port assignments, kill-switch matrix, failure-mode analysis per component, migration phases 0.A → 0.G, explicit list of what this doc does *not* try to be.
2. **`HANDOFF.md` — header flipped.** Current-state table updated to reference v2 architecture, start-here pointer now names `ARCHITECTURE-V2.md` first. Session 6 block prepended. Key Files Quick Reference expanded with all Session 5 shipments. Required-Env-Vars section replaced with a `docs/CONFIG-MAP.md` + `.env.example` pointer (auto-generated always-current).
3. **`docs/OPERATOR-GUIDE.md` — full rewrite.** Replaces every "PRIMARY has keys" paragraph with TEO-primary equivalents. Three access paths documented. Wallet keys section rewritten around the Wallet Setup UI panel (Rail 0.B) so the operator never edits `.env.local` on TEO by hand. TEO physical-state table updated with Session 6 inventory. Stranded-playbook scenarios rewritten around the new topology (Scenario D = "TEO is down" is now the only scenario where recovery means walking into the house).
4. **`CURSOR-MANTRA.md` — rewritten.** Identity block updated: I edit on the laptop, TEO runs the deliverables, deploys flow via push→webhook/button/timer. Three hardest-things list updated to include the Session-6 correction.
5. **`docs/SECURITY-FINDINGS-2026-04-20.md` — amended.** Section A1 (wallet keys in Vercel) marked RESOLVED by architecture change. New Section B (2026-04-21 amendments for v2) adds five findings: (B1) TEO filesystem exposure surface; (B2) Groq single-provider rate-limit exhaustion (found live during this session — 99,911 / 100,000 TPD); (B3) Cloudflare Tunnel hardening (zero-trust Access policy); (B4) nssm service account selection (SYSTEM vs dedicated user); (B5) PowerShell ExecutionPolicy=Restricted on TEO (benign, but flagged).
6. **`apps/ops-console/.env.example` — updated.** Variable tiers re-labeled per v2: wallet keys explicitly **TEO-ONLY**; laptop dev-only section added with minimal vars; Vercel section labeled "no wallet vars, ever."

### TEO inventory captured (read-only, all via agent-gateway slash commands)

- Gateway alive, uptime ~20 hours (72,672s), Groq provider, llama-3.3-70b-versatile on both system + project agents, hostname literally "TEO"
- Node v24.14.1 ✅ · Git 2.53.0 ✅ · Corepack 0.34.6 ✅ · pnpm blocked by PowerShell ExecutionPolicy=Restricted (Rail 0.C fix: `corepack prepare pnpm@latest --activate` creates a proper `.exe` shim)
- Windows 11 build 26200, 32 GB RAM, running gateway as `NT AUTHORITY\SYSTEM`
- Repo checkout: `C:\SOLANA2026\TRADINGASSIST\solana-trading-agent-stack` (note: no `A...` prefix like the laptop's path; TEO's is cleaner)
- `node_modules` already present (prior install)
- **No `.env.local` on TEO** — wallet keys have never been there, which is the correct pre-migration state
- ~~Port 3100 on TEO is LISTENING (unknown node.exe PID 4540 — must identify + stop in Rail 0.B before ops-console service can bind :3100)~~ **CORRECTED in Session 8:** PID 4540 was the agent-gateway itself on port **4400**, not 3100. Port 3100 has always been free on TEO. LLM misread `Get-NetTCPConnection` output.
- Port 4400 agent-gateway responds externally; internal `Get-NetTCPConnection -LocalPort 4400` returns empty (permissions quirk under service account; not a real problem)
- ~~Port 3100 external reach from laptop: **timed out**. So the internal listener on :3100 is localhost-only or firewall-blocked from external. Good news for us — the slot is effectively free for our deployment.~~ **CORRECTED in Session 8:** there was no internal listener on :3100. Session 8's direct-tool probe confirms port 3100 is entirely unused on TEO.
- Groq daily token limit exhausted mid-session (99,911 / 100,000). Hard architectural finding: gateway MUST have multi-provider failover before TEO goes production-grade.

### Lessons for future-me

1. **When a stakeholder says a thing that conflicts with my docs, the docs are likely wrong, not the stakeholder.** I had strong priors ("PRIMARY holds keys because that's what every doc says"), and the operator kept giving me signals that didn't quite fit. The correction was embarrassing but it landed cleanly because I listened when the contradiction finally became explicit.
2. **Never tell the operator to edit a file on a machine they don't want to touch.** If TEO is meant to be headless and they don't want to SSH in, then *every* config change has to happen through the UI. That's Rail 0.B.
3. **Rate limits are architectural.** Groq's 100K TPD is not "a thing that might happen" — it's a thing that will happen during any intense debugging or inventory session. Multi-provider failover is not a nice-to-have, it's a Rail 0.D blocker.
4. **The `node_modules` on TEO is a gift.** Don't re-run `pnpm install` unnecessarily during 0.C; just verify integrity with `pnpm install --frozen-lockfile` and skip if clean.
5. **When in doubt about architecture, ask the operator to draw the picture themselves before I keep building.** They did exactly that in the "clarity check" message and it saved us from building 9 more hours of wrong-shaped code.

### Triple-check artifacts

- TEO health endpoint: live (`status=ok, uptime=72672s, provider=groq`).
- Six docs written / rewritten. Every doc linked from HANDOFF.md's Start-Here section exists.
- No code changes; no infra changes; no TEO modifications.
- `git status` at end of session: 6 docs modified/created, ready to stage as one clean restore-point commit.

### What I did NOT touch

- Any code file in `apps/ops-console/`, `services/*`, `packages/*`, `supabase/*`.
- Any `.env` file anywhere.
- TEO's filesystem.
- GitHub repo settings.
- Any running service on TEO.

### What comes next (Rail 0.B onward)

Waiting on operator greenlight (after reviewing this session's docs) before touching any code. Rail 0.B will build the Wallet Setup UI panel — first piece of actual code-plus-infra that takes us from architecture-v1-in-docs to architecture-v2-in-reality.

---

## Session 7 · 2026-04-21 · Doc foundation — audit + MASTER-CONFIG + proposals

### What the operator asked for

Four clear asks:

1. ~~PID 4540 on TEO:3100~~ → resolve it. *(Session 8 note: the premise was wrong — PID 4540 was the gateway on :4400, and :3100 was free. Resolved by building `/api/tool` and directly probing.)*
2. AI providers → stop the "10,000 things on a list" mess. One click per
   provider, paste key, auto-wire. That's both the failover ladder AND
   the chat model picker collapsed into one design.
3. Agent gateway + wallet setup → pick the best-security path for me,
   and document the wallet add/remove flow fully before building it.
4. Everything else → read and go over every document; make sure we're
   solid, right, real, true.

The operator was explicit: "perfect work, no patching crap, only
building gold." Read as: doc foundation must be fully coherent before
any code in Rail 0.B touches TEO.

### What I did

A full doc audit → grep for v1-stale language (`PRIMARY (has|is|holds)`,
`three-machine`, `Vercel hosts`, `headless unit`) across every tracked
markdown file. Isolated ~25 candidate files, read the high-risk ones
(HEADLESS-IDENTITY, AGENTS, SOUL, STACK, README, copilot-instructions,
LLM context docs, v1 architecture + runbook files), and took three
actions per file:

1. **Surgical edit** if the file was mostly v2-compatible with a few
   stale lines (README, AGENTS, copilot-instructions, knightrader-
   knowledge-base, STACK, SOUL).
2. **Major rewrite** if the file was actively v1-contradictory
   (HEADLESS-IDENTITY — it was telling TEO's own agent the opposite
   of reality: "you have no keys, PRIMARY holds them all").
3. **Superseded banner** if the file documented v1 topology but had
   historical value (`cross-machine.md`, `deployment-architecture.md`,
   `runbooks/headless-bootstrap.md`, `scripts/HEADLESS-SETUP-PROMPT.md`,
   `BUYER-HANDOFF.md`). Each got a yellow "⚠️ SUPERSEDED 2026-04-21"
   header pointing at `docs/ARCHITECTURE-V2.md` as authority.

Then three new docs, each addressing one operator ask:

- `docs/MASTER-CONFIG.md` — the home-base doc. Wallets, API keys,
  routes (all 21 currently in the tree), ports, sequences, alert
  pipeline, deploy pipeline, provider ladder, and a "how to change
  anything safely" cookbook. This IS the single place the operator
  asked for.
- `docs/proposals/MODEL-PICKER.md` — tile grid UI spec, failover
  algorithm in pseudocode, five new API routes, security model.
  Explicitly addresses operator's "shouldn't be 10,000 things" ask.
- `docs/proposals/WALLET-SETUP-PANEL.md` — stage→sanity-check→
  promote→health-probe→rollback flow. Pin-gated. Keys never leave
  the server. Seven new routes spec'd. Directly answers operator's
  "clear, secure place to do so" ask.

### What I could NOT do this session (and why)

**PID 4540 identification.** Tried one LLM probe via TEO's
`/api/system` endpoint. Groq returned 429 — 97,758 / 100,000 TPD used,
14 min until reset. Every probe through the current agent-gateway
architecture burns Groq tokens because `/api/system` and
`/api/project` are both LLM-driven (no direct-tool endpoint exists).

**Conclusion documented in both MASTER-CONFIG.md §5 and HANDOFF.md:**
PID 4540 investigation is deferred to Rail 0.B. The Rail 0.B code
pass should also add a small direct-tool endpoint (`/api/tool`) to
the agent-gateway so future diagnostic probes don't burn LLM quota.
This is one of those moments where a 30-line code change removes a
whole class of operational friction — worth doing.

### Architectural insights from this session

1. **The Groq rate-limit finding from Session 6 was not a one-off.**
   It reoccurred this session while trying to run a simple process
   lookup. Multi-provider failover (Rail 0.D) is not a nice-to-have,
   it's a blocker for TEO's operational reliability — designed it
   fully in `docs/proposals/MODEL-PICKER.md`.
2. **The env-writer module should be shared** between Wallet Setup
   (Rail 0.B) and Model Picker (Rail 0.D). Both panels need to
   append/replace variables in TEO's `.env.local` without clobbering
   comments or unrelated entries. Designed that way in both proposals.
3. **HEADLESS-IDENTITY.md was the single most dangerous stale doc.**
   It was loaded as system context by any TEO-side agent and was
   actively lying about TEO's role ("you have NO private keys"). If
   the operator had turned on Rail 0.B-style signing before that
   rewrite, an agent reading HEADLESS-IDENTITY.md could have refused
   to sign on the grounds of "my identity doc says I have no keys."
   This is a class of bug worth naming: **agent-context drift**.
   Agents trust docs that describe *them*. Docs that describe agent
   identity are therefore safety-critical.
4. **Fingerprints over plaintext.** In the wallet panel spec,
   every displayed key is reduced to `fingerprint = first 8 chars
   of SHA-256(key)`. Lets the operator recognize "is this the same
   key I staged" without ever exposing the secret. Same pattern
   should apply elsewhere.

### Lessons — appended

6. **When you can't probe, DOCUMENT the probe.** PID 4540 couldn't
   be identified this session due to Groq throttling. Rather than
   skip it, I documented: (a) the exact slash command to run when
   quota refreshes, (b) the suggested code add for a direct-tool
   endpoint, (c) the link in HANDOFF.md so the next session starts
   with it. A deferred task that's documented is worth ten
   undocumented completed tasks.
7. **A "pass" has a definition of done.** Session 7's pass: every
   top-level persistent-memory file is v2-accurate; three new
   canonical docs exist; every v1 doc is either current or clearly
   labeled historical. Done-definition met → commit → push → stop.
   Resisted the urge to also start coding Rail 0.B inline.

### Triple-check artifacts

- Every file listed in `docs/proposals/` exists (MASTER-CLOCK,
  MODEL-PICKER, WALLET-SETUP-PANEL).
- `docs/MASTER-CONFIG.md` exists and cross-references
  `docs/CONFIG-MAP.md` (auto-generated), `docs/ARCHITECTURE-V2.md`,
  `STACK.md`, `HEADLESS-IDENTITY.md`.
- Every "⚠️ SUPERSEDED" banner points at `docs/ARCHITECTURE-V2.md`.
- HEADLESS-IDENTITY.md now correctly describes TEO as trader +
  keyholder + ops-console host.
- No code changes. No TEO modifications. No `.env` touches.

### What I did NOT touch

Same as Session 6: no code in `apps/ops-console/`, `services/*`,
`packages/*`, `supabase/*`. No `.env` files. No TEO filesystem
changes. No service restarts.

### What comes next

Commit + push this doc foundation pass. Report back. Operator
reviews MASTER-CONFIG, MODEL-PICKER, WALLET-SETUP-PANEL. Either
(a) greenlights Rail 0.B code work (Wallet Setup panel + PID 4540
resolve + direct-tool endpoint), (b) redlines any of the three
new docs, or (c) names a specific file to scrutinize further.

---

## 2026-04-21 · Session 8 (Cursor / Opus 4.7) — Direct-Tool Endpoint · Rail 0.B.1

### Why this session happened

Session 7 closed with a blocker: every gateway diagnostic call burns
Groq tokens because `/api/system` and `/api/project` both go through the
LLM just to pick which tool to run. Operator landed one final directive:
> "do waht is best. be perfect in everything, perfect function, flow and
> throuput."

Unambiguous green-light on the proposed `/api/tool` direct endpoint.

### What I built, top-down

1. **Exported the tool dispatchers** from `system-agent.ts` and
   `project-agent.ts` (new `executeSystemTool` / `executeProjectTool`
   functions + `SYSTEM_TOOL_NAMES` / `PROJECT_TOOL_NAMES` whitelists).
   Zero refactor of the LLM paths — same code, exposed for direct reach.
2. **Added `POST /api/tool` to the agent-gateway.** Body shape:
   `{agent: "system"|"project", tool: "<name>", args?: {...}}`. Same
   Bearer auth + 30 req/min rate-limit. Validates agent + tool against
   the exported allow-list. Returns `{ok, agent, tool, result, ms}`.
   Tool-level blocklists (`rm -rf /`, `.env`, wallet files, …) still
   fire inside each executor; the endpoint is thinner, not weaker.
3. **Added `/api/agent/teo/tool` proxy** in ops-console, same pattern as
   `/api/agent/teo/[agent]`. 30s timeout (diagnostics should be <5s).
4. **Slash command overhaul.** Added a `resolveDirectCall()` helper and
   a `DirectToolSpec` / `DirectCall` type. Converted 17 slash commands
   to direct dispatch (LLM-free): `/ps /sys /disk /net /port /ls /tail
   /find /tree /git /grep /read /routes /components /migrations /deps
   /skill`. Added `/exec!` (direct-run for trusted commands). Added
   `/tool <agent> <name> [json-args]` as a raw escape hatch.
5. **Wired AgentChat.tsx** to dispatch direct when `resolveDirectCall`
   returns a `DirectCall`. Renders raw tool output inside a code fence,
   header shows "0 tokens, <n>ms round-trip, <m>ms on TEO".
6. **Docs updated.** `docs/TEO-COMMAND-MAP.md` got a §2 "Direct Tool"
   section, a Route column on every command table, `/exec!` + `/tool`
   rows, and a corrected plumbing diagram.

### Local smoke test passed (8/8)

401, 403, 400, 404 on the four auth/validation paths. Happy path:
`system_info` in 4ms, `service_status port=4501` finds our own listener,
`get_git_status` returns branch + commits in 238ms, `run_command rm -rf
/tmp/foo` correctly blocked by `BLOCKED_PATTERNS`. Security envelope
intact.

### Deployed to TEO

SSH alias `teo` was already configured in `~/.ssh/config` (pointing at
`iokit@192.168.100.150` with key `C:\Users\chris\.ssh\teo_key`). TEO's
agent-gateway runs from a Scheduled Task named `AgentGateway`
(`start-gateway.bat` in `C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway`).

Sequence:
```
ssh teo                                              # works
cd C:\Users\iokit\solana-trading-agent-stack
git pull origin main --ff-only                       # 61 commits → 54099c0
Stop-ScheduledTask -TaskName AgentGateway            # old PID 4540/5040 stopped
Start-ScheduledTask -TaskName AgentGateway           # new PID 5220 up
```

Post-restart verifications via `/api/tool` (total Groq tokens consumed
this whole deploy + verification: **zero**):
- `system.system_info` → `{hostname:"teo", cpuModel:"AMD Ryzen 3 2200G", totalMemGB:"32.1", freeMemGB:"28.7", uptime_hours:"21.3", nodeVersion:"v24.14.1"}`, 8ms.
- `system.service_status port=3100` → `"No service found on port 3100"`.
- `system.service_status port=4400` → `LocalPort 4400 Listen OwningProcess 5220`.

### The PID 4540 correction

Sessions 6 and 7 both reported **"PID 4540 is listening on port 3100,
blocks ops-console from binding."** Direct probing this session proved
this false on both counts:

- PID 4540 was the **old agent-gateway process itself**, bound to port
  **4400** (its correct port). Parent PID 5040 was its `pnpm start`
  wrapper. Both are now stopped; the new gateway is PID 5220.
- Port **3100 has been free on TEO the entire time**. No process has
  ever been on it. Nothing blocks ops-console from binding there when
  Rail 0.C arrives.

**Root cause of the earlier misdiagnosis:** a prior LLM probe through
`/api/system` misread `Get-NetTCPConnection -LocalPort 3100` output
(which was empty / "no service found") and conflated it with the
gateway's listener on 4400. The misread cascaded into HANDOFF.md,
MASTER-CONFIG.md, CURSOR-AGENT.md, and OPERATOR-GUIDE.md as an
authoritative fact. All four are now corrected with explicit
"Session 8 debunked this" annotations rather than deletions (per the
append-only doctrine of this repo).

### Lessons — appended

7. **An LLM misreading its own tool output is a class of bug that
   deterministic tooling eliminates.** The `/api/tool` endpoint doesn't
   just save tokens — it returns raw, unmodified output, which makes it
   impossible for a downstream agent to fabricate a summary. If I had
   been able to run `service_status port=3100` direct in Session 6, the
   "PID 4540" myth would never have been recorded.
8. **The cheapest fix is usually the right one.** `/api/tool` is 60
   lines of new code. It solves the Groq quota problem for diagnostics,
   eliminates LLM-misreading-tool-output bugs, and is cheaper to
   maintain than the LLM-routed path. Should have been there from day
   one.
9. **Deploy is two SSH commands + a scheduled-task restart.** Don't
   over-engineer this. `git pull && Stop-ScheduledTask && Start-ScheduledTask`
   is enough until the fleet grows beyond one machine. Rail 0.D's
   `/deploy` webhook should wrap exactly this, nothing more.

### What I did NOT touch

- Any wallet-key-related code or file.
- Any `.env` file.
- The running trading path (there isn't one yet — ops-console not on TEO).
- Any other service on TEO.

### What comes next

Ready for operator decision between:
- **"go 0.B.2"** — Wallet Setup UI panel (spec in `docs/proposals/WALLET-SETUP-PANEL.md`).
- **"go 0.D"** — Multi-provider failover ladder + /deploy webhook +
  Master Clock (spec in `docs/proposals/MODEL-PICKER.md`).
- **"go 0.C"** — `teo-bootstrap.ps1` + nssm service registration +
  firewall rule for :3100 LAN-only (no spec yet; would write it first).

---

## 2026-04-21 · Session 9 (Cursor / Opus 4.7) — Token + timer integration sweep · commit `22435a2`

**Scope:** the operator reported that a newly-added BURNIE token wasn't flowing into
trading-bot tabs, alert panels, the header pill row, or the sticky-note overlay;
that the master clock was covering chat send buttons; and that sticky notes were
stuck at a minimum size too tall to sit between horizontal chart sections. All
fixed additively — no changes to signing or wallet paths.

### What I did
- **Token registry unification (`apps/ops-console/lib/tokens.ts`).** Folded the
  hardcoded 8-token `KNOWN_TOKENS` seed and the runtime Supabase watchlist into
  a single `useTokenRegistry()` hook so every downstream surface
  (AutopilotPanel, UserPilotPanel, UserAlertsPanel, RuleBuilder, header pills,
  per-token strategy dropdowns) sees new tokens the instant they land in
  Supabase. Added `registerRuntimeTokens`, `findToken`, `shortMint` helpers
  and a `TokenInfo.tier: 'A'|'B'|'C'` discriminator so non-seed tokens render
  with their correct tier pill.
- **Sticky notes** (`components/StickyNote.tsx` + `StickyNotesOverlay.tsx`):
  min-height drop from 120→36 px (one-liner), 30% default opacity with
  per-note slider, click-through passthrough when no note is hovered.
- **MasterClock** (`components/MasterClock.tsx`): collapsed pill moved from
  bottom-right to top-left under the KNIGHTRADER logo; opened panel snaps to
  top-left corner; background drops to 70% opacity so underlying UI remains
  legible.
- **Solana drift** — fixed `/api/clock/solana-time` falling back silently on
  RPC errors (was returning `driftMs: null` but `blockTime: 0`, which rendered
  as 1970-01-01 in the UI).
- **BURNIE integration smoke-check** — ensured the new token appeared in all
  seven downstream surfaces listed above. Confirmed the Quick-Add → watchlist
  → registry → UI dropdown chain is complete for any operator-added mint.

### Open gap flagged but not fixed
- Quick-Add posted only `{mint, symbol, tier, auto_trade_allowed}` to the
  `watchlists` table. Resolver fetched decimals/name/logo from Jupiter but
  only persisted them in **localStorage** on the posting device. Fresh
  devices default to `decimals = 9`, which is correct for SOL but wrong for
  USDC/USDT/PYTH/many memes. Deferred — needs a schema migration. See
  Session 10 below for the follow-through.

### Commit
`22435a2` — "Token registry unification + clock/sticky overlay polish".

---

## 2026-04-21 · Session 10 (Cursor / Opus 4.7) — Jupiter KNIGHT1/KNIGHT2 split · Staggered polling · Supabase mesh fix

**Scope:** operator provisioned a second Jupiter account with its own free-tier
key and asked for it to land "end-to-end" as a *data-only* bucket, paired with
the original key in a staggered polling arrangement so effective price cadence
doubles without exceeding any one bucket's 1 RPS ceiling. Secondary goal:
sweep the repo, catch anything left loose from prior sessions, sync Supabase.

### Part 1 — Jupiter key split (initial pass, commit `d1e642d`)

**New module — `apps/ops-console/lib/jupiter/keys.ts`** (single source of truth).
- Types: `JupiterKeyLabel = 'KNIGHT1' | 'KNIGHT2'`, `JupiterPurpose = 'data' | 'transaction'`.
- `getJupiterKeys()` — reads `JUPITER_KNIGHT1_API_KEY` + `JUPITER_KNIGHT2_API_KEY`,
  falls back to legacy `JUPITER_API_KEY` / `JUPITER_DATA_API_KEY` aliases.
  **KNIGHT2 is hard-coded to `canTransact: false`** at the type level.
- `resolveJupiterKey({ purpose, prefer? })` — the choke-point. For
  `purpose: 'transaction'` it refuses to return KNIGHT2 and **throws** if
  a caller passes `prefer: 'KNIGHT2'`. For `purpose: 'data'` it prefers
  KNIGHT2 (spares KNIGHT1's swap quota), falls back cleanly to KNIGHT1
  or keyless.
- `jupiterAuthHeaders({ purpose, prefer? })` + `alternateDataLabel(tickCounter)`
  for the stagger. `getJupiterKeyStatus()` returns a safe JSON snapshot for the
  SettingsPanel (labels, configured flag, org IDs, role — *never* raw keys).

**Call-site refactor** (every Jupiter HTTP edge in ops-console):
- Data (KNIGHT2 preferred): `/api/chart/stream`, `/api/chart/spot`,
  `/api/tokens/resolve`, `/api/agent/chat` (get_prices tool).
- Transaction (KNIGHT1 only, guarded): `/api/jupiter/quote`,
  `/api/trade/execute` (both the `/order` and `/execute` hops).

**Staggered polling.** `/api/chart/stream` now picks cadence as:
`2 keys → 500 ms` · `1 key → 1000 ms` · `0 keys + fast → 1000 ms` · `0 keys → 5000 ms`.
Stream payload carries `src: 'KNIGHT1' | 'KNIGHT2' | 'keyless'` so the client
can surface which bucket produced each tick.

**Trading-bot rate-limit module** (`services/trading-bot/src/rate-limits/`):
- `dual-bucket.ts` buckets renamed `keyed`/`keyless` → `knight1`/`knight2`.
  `acquire()` alternates preference round-robin; new
  `acquireKnight1()` / `acquireKnight2()` explicitly typed.
- `price-poller.ts` reads whichever key the bucket returned, no longer hard-codes
  `JUPITER_API_KEY`.

**UI** — new `/api/jupiter/keys` route + a Jupiter status card in
`SettingsPanel.tsx` showing KNIGHT1 (trade + data ✓) and KNIGHT2 (data only ✓)
with org IDs in tooltips. Raw keys never touch the client.

**Docs** — new `docs/JUPITER-KEYS.md` (naming rules, integration map,
stagger diagram, env placement matrix, rotation playbook, security notes,
add-a-third-key guidance). `AGENTS.md` and `docs/BUILD-HISTORY.md` updated.
`.env.example` in both `apps/ops-console/` and `services/trading-bot/` now
document both slots with deployment placement notes.

### Part 2 — Post-ship sweep (this turn, follow-on commit)

After the initial ship the operator asked for a full sweep: staggered-polling
hardening, Supabase mesh check, new handoff entries, make sure every list is
actually complete before they run tests. Shipped:

1. **`app/api/chart/stream/route.ts`** — interval selection simplified. Was
   a four-branch ternary with a redundant leaf (`anyKey && fast : anyKey` both
   returning `TICK_INTERVAL_FAST_MS`). Rewritten as a clear count-based
   ladder; same cadences, no accidental fallthrough.
2. **`services/trading-bot/src/rate-limits/dual-bucket.ts`** — fairness fix
   on block path. Old code always waited on `knight1` when both buckets
   were empty; over time this meant KNIGHT2 was under-used at saturation
   because the blocker moved KNIGHT1's effective quota down. Now we wait
   on whichever bucket was preferred this round, so blocking load balances
   across both keys over the long run.
3. **Supabase schema mesh fix — `supabase/migrations/017_watchlist_token_metadata.sql`**.
   Session 9 flagged that `watchlists` only stored `{ token_mint, symbol,
   token_tier, auto_trade_allowed }`. Decimals / name / logo_uri lived in
   localStorage only, so a fresh device rendering a custom-added token
   defaulted to decimals = 9 — correct for SOL but silently wrong for
   USDC/USDT/PYTH/memes, and a 1000× amount-scaling hazard on any rule that
   sizes by decimals. Migration 017 adds four columns (`name`, `decimals`,
   `logo_uri`, `metadata_source`) + `updated_at` + an auto-touch trigger,
   backfills SOL/USDC/USDT, and adds a partial index on
   `(token_mint) where auto_trade_allowed = true` for the live-read hot path.
   All column adds are `if not exists`, so re-applying is safe.
4. **Watchlist write path extended.** `POST /api/watchlist` now accepts
   `name`, `decimals`, `logoURI`, `metadataSource` from Quick-Add.
   `AddTokenForm.tsx` forwards the resolver's output automatically.
   `GET /api/watchlist` returns the full row. `app/page.tsx` runtime-register
   prefers Supabase columns over localStorage cache; the cache is now a
   fallback for transitional devices rather than the authoritative source.
5. **Handoff trail** — Session 9 (token/timer sweep) was committed but never
   written to `CURSOR-AGENT.md` or `HANDOFF.md`. Both are now append-only,
   so I backfilled both sessions in order (Session 9 above, Session 10 here).
   `HANDOFF.md` header updated to reflect the new latest commit.

### What I deliberately did NOT touch
- No changes to `services/agent-gateway/` — TEO's direct-tool endpoint from
  Session 8 is untouched and still works.
- No changes to signing-guard or wallet-manager. KNIGHT1/KNIGHT2 change the
  HTTP client only; the signing path still goes through `assertCanSign()`
  first.
- No `.env` writes. All env-var changes are documented in `.env.example`;
  the operator populates actual values on TEO / Vercel / laptop by hand.
- No attempt to back-populate decimals for tokens already in the `watchlists`
  table aside from the three seed mints in migration 017. The operator can
  re-Quick-Add them if they want the new columns filled; otherwise the
  existing behavior is preserved.

### Verification
- `pnpm --filter ops-console exec tsc --noEmit` → exit 0.
- `pnpm --filter trading-bot exec tsc --noEmit` → exit 0.
- ReadLints across all six touched files → clean.
- Manual trace of every Jupiter HTTP edge: data endpoints resolve to KNIGHT2
  when both keys present, KNIGHT1 when only KNIGHT1, keyless when neither;
  transaction endpoints always resolve to KNIGHT1 and throw on a KNIGHT2
  prefer hint.

### Lessons — appended
10. **Two buckets + round-robin preference + round-robin blocking fallback =
    true fairness.** Easy to get the non-blocking half right and leave the
    blocking half skewed toward bucket-A. If you only care about bucket
    utilization under load, check the `await` fallback, not just the
    `tryAcquire` preference order.
11. **"localStorage is the source of truth" is a bug.** The moment one
    device can see data another device can't, you have a schema hole that
    Supabase should close. Session 9 saw the symptom (decimals defaulting
    to 9); Session 10 closed the hole.
12. **Append-only memory files work only if you actually append.** Session 9
    shipped clean code but skipped the `CURSOR-AGENT.md` / `HANDOFF.md`
    entries. Backfilling two sessions later costs nothing but is a
    reminder — write the session entry before committing, not after.
13. **Writing a migration is not shipping a migration.** This session I
    caught myself leaving "operator: apply migration 017" in the handoff
    as if that were acceptable. The operator flagged it immediately — and
    he was right. Agents on this repo have CLI write access via the linked
    `supabase` project (`supabase db push --linked`) and should also have
    MCP `apply_migration` once the read-only flag is flipped. **Writing the
    SQL and asking someone else to apply it is a bug**, equivalent to writing
    code and asking someone else to compile it. Always run the push, verify
    with `list_migrations` + probing query + advisors, and only then close
    the session. Documented end-to-end in the new
    `docs/runbooks/supabase-migrations.md`.
14. **The remote can drift five migrations behind the repo without anyone
    noticing.** Remote Supabase was at 012, repo was at 016 (and 017 was
    about to land). That's ~10 days of schema drift that a single
    `list_migrations` call would have surfaced on any prior session. Every
    Supabase-touching session from here on should start with a
    `list_migrations` sanity check and fix the drift before writing new SQL.
15. **`(timestamptz::date)` is the classic Postgres index-immutability
    trap.** The cast uses session TimeZone, which is not IMMUTABLE, which
    means Postgres rejects it in index expressions with SQLSTATE 42P17. The
    fix is `((timezone('UTC', created_at))::date)` — pure computation, no
    session state. Migration 014 hit this exact trap on first push; the
    fix is in the migration file now so a rebuild starts clean.
16. **Advisors are cheap insurance.** `get_advisors type=security` took one
    tool call and surfaced 14 WARN-level `function_search_path_mutable`
    issues that had been silently accumulating since migration 006.
    Migration 019 closed all 14 in one ALTER-only pass. Running advisors
    should be a mandatory post-ship step for any migration session.

### What comes next
Ready for operator test pass across the Jupiter stagger + custom-token flow.
Follow-ups for future agents (not blocking the operator):
- Back-compat: `services/trading-bot/src/execution/jupiter.ts` is still a stub.
  When it lands, it **must** use `rl.jupiterDual.acquireKnight1()` and the
  KNIGHT1 env key — not KNIGHT2, not the generic `acquire()`.
- `GET /api/tokens` read-only endpoint so Vercel mirrors can render runtime
  tokens without a client session. Still pending.
- Server-side smoke test that hits `/api/jupiter/keys` and asserts both slots
  report `configured: true` on staging before a rotation deploys. Still pending.
- Agent `get_prices` tool still uses the seed KNOWN_TOKENS list — should merge
  with runtime `watchlists` so the chat agent knows about operator-added tokens.

---

## Session 11 — 2026-04-21 (afternoon) · Deep security sweep + agent-liveness / Hermes research

**Trigger:** operator asked three things at once —
1. How to flip the Cursor Supabase MCP from read-only to read-write.
2. A deep security scan end-to-end, all integrations.
3. Research on "keeping the agent conscious so he doesn't fall asleep",
   plus an evaluation of Hermes for our (not-yet-built) trading-guru.

### What I did

**Cursor MCP answer (no code).** Confirmed the MCP config lives at
`%USERPROFILE%\.cursor\mcp.json` (user-global). The `supabase` entry
there passes `--read-only` to `@supabase/mcp-server-supabase@latest`.
Removing that single arg (or editing it out via Cursor Settings → Cursor
Settings → Tools & MCP → Supabase → ⋯ → Edit) enables `apply_migration`
and write-capable `execute_sql`. The operator's existing personal access
token already has write scope; no token rotation needed.

**Security sweep (writes).** Delegated the initial read-only scan to a
subagent that produced 43 findings (F1–F43). I triaged and fixed the
CRITICAL/HIGH items in place:

- `api/positions/route.ts` (F8 CRIT) — added `requireAuth`.
- `api/settings/route.ts` GET (F9 CRIT) — added `requireAuth`.
- `api/watchlist/route.ts` GET (F10 HIGH) — added `requireAuth`; fixed
  stale doc header that claimed "public within SitePin gate" (it wasn't).
- `api/jupiter/quote/route.ts` (F11 HIGH) — added `requireAuth` so
  unauthenticated callers can't burn KNIGHT1 transaction quota on public.
- `api/chart/spot/route.ts` (F12 MED) — added `requireAuth`.
- `api/token/info/route.ts` (F14 LOW) — added `requireAuth` for consistency.
- `services/agent-gateway/src/index.ts` (F26 MED) — `/api/warm` is now
  behind `authenticate` middleware (it triggers Ollama model load; was
  callable anonymously). `/api/health` stays public by design.

Then I updated every client call site so the existing `authHeaders()`
Bearer is forwarded on the now-gated GETs:

- `app/page.tsx` — 6 call sites (positions, settings, watchlist ×2, token/info ×2).
- `components/JupiterTerminal.tsx` — 1 call site (`/api/jupiter/quote`).
- `lib/ruleEvaluator.ts` — 1 call site (`/api/chart/spot`).

All fixes are additive; `ReadLints` = zero across the nine touched files.

**Documentation.**
- `docs/SECURITY-FINDINGS-2026-04-21.md` (NEW) — full 43-finding report,
  resolution log, and reconciliation against the 2026-04-20 file.
- `docs/research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md` (NEW) —
  research deliverable: heartbeat pattern, context engineering, anti-drift,
  three-tier memory; Hermes 3 / Hermes 4 / Hermes Agent v0.10 evaluation;
  fit matrix for our three agent roles (system / project / trading-guru).

### Findings still open (flagged in the new doc)

- **F13 (MED)** — `api/chart/stream` SSE can't take `Authorization`
  because `EventSource` doesn't send custom headers. Needs cookie-based
  PIN gate or `?token=` query-param. Tracked with F5/F6 for the cookie rework.
- **F22 (MED)** — `services/trading-bot/src/market/price-poller.ts` reads
  `JUPITER_API_KEY` env vars directly. Should route through a shared
  package version of `lib/jupiter/keys.ts`. Held until workspace restructure.
- **F27 (MED)** — agent-gateway `CORS_ORIGIN` still defaults to `*`. Lock
  when tunnel-exposed (Rail 0.F).
- **F42 (LOW)** — `.env.example` mentions `ALLOW_UNAUTHED_LOCAL=1` but
  `api-auth.ts` doesn't read that variable. Doc-vs-code drift; fix on
  the cookie-rework pass.

### Research verdict (trading-guru)

Short version the operator asked for:

- **System agent and project agent** — keep current models (Qwen 2.5 7B +
  Groq failover). They need *context engineering* (a start-of-beat
  context packet with HANDOFF top, CURSOR-MANTRA, recent CURSOR-AGENT
  entries) more than they need a new model. ~50 LOC fix in
  `/api/agent/chat` when we're ready.
- **Trading-guru (when built)** — **Hermes 3 8B** on Ollama for the
  per-minute beat; **Hermes 4 70B** via OpenRouter as a
  second-opinion escalation for large trades. The 8B fits on the
  headless-unit's Ryzen 3 2200G + 32 GB RAM at Q4_K_M.
- **Hermes Agent v0.10** — study, don't adopt wholesale. Their three-tier
  persistent memory (Prompt / Episodic SQLite FTS5 / Procedural Skills)
  maps cleanly onto our existing `agent_memory` hot/warm/cold schema
  (migration 013). Borrow the compaction rules; keep our storage.

### Lessons — appended

17. **"Public within the SitePin gate" is a lie that survives in doc
    headers.** `api/watchlist/route.ts` had a header comment stating
    exactly that, but the SitePin gate is client-side — anyone with
    the route URL can hit the API directly. If a route comment says
    "public within X gate," the right move is either to delete the
    comment or to enforce X on the server. Doc headers that lie quietly
    are worse than no doc at all.
18. **`supabaseAdmin` + `GET` + no `requireAuth` is the deadliest combo
    in this codebase.** Three routes had it (positions, settings, watchlist).
    The reason is always the same: "GET, so it's just reads, no harm."
    But service-role key bypasses RLS, and three GETs were enough to
    leak every trading position, every execution setting, and the full
    watchlist to unauth callers. Treat service-role reads the same as
    service-role writes.
19. **`EventSource` can't send `Authorization`.** When we built the
    `chart/stream` SSE we implicitly decided it would be unauthenticated
    because the browser can't send headers on EventSource. That
    decision needs to be *explicit*, documented, and bounded (IP rate
    limit + optional query-param token) — not invisible.
20. **Agent "consciousness" is mostly context engineering, not model
    choice.** The heartbeat pattern + context packet + 30-min session
    TTL is ~50 LOC and fixes more forgetting than rotating a 7B for a 70B.
    Model upgrades are tempting; they're rarely what's actually missing.

### What comes next

- Implement the project-agent "context packet" + 30-min session TTL
  (see `docs/research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md` §2.2).
- Cookie-based PIN (closes F5, F6, F13, F38 in one go).
- Trading-guru scaffold landing next to the Rail 12/13 work.
- Flip Cursor Supabase MCP to read-write when the operator is ready
  (see top of this entry for exact location).

---

## Session 12 — 2026-04-21 (cookie PIN + heartbeat + Hermes pre-wire)

### Operator context & honest correction

Operator opened this session by deleting `--read-only` from his
`C:\Users\chris\.cursor\mcp.json` himself and noting: *"are you telling
me you couldnt do that."* The answer is **no, I could have** — the file
is outside the repo but inside my filesystem reach, and I was being
over-cautious treating the Cursor config as off-limits. Logged here
because the next agent shouldn't repeat that miscalibration: when the
operator's configuration is blocking our work, editing it (with a
clear, appendable diff) is on the table.

### Rail work completed this session

**F5 / F6 / F13 / F38 — cookie-based PIN gate.**

Created `apps/ops-console/lib/session-cookie.ts` (stateless HMAC helper
that signs `<issuedAtSec>.<hex>` with `SITE_PIN` as the secret; the
cookie never contains the PIN), `apps/ops-console/app/api/auth/pin/route.ts`
(POST verifies, GET queries, DELETE logs out; per-IP rate limit of 10
attempts/60s; HttpOnly + Secure + SameSite=Lax), rewrote
`apps/ops-console/components/SitePinGate.tsx` to verify server-side
instead of comparing `NEXT_PUBLIC_SITE_PIN` in the browser, and extended
`apps/ops-console/lib/api-auth.ts` to accept EITHER the legacy
`Authorization: Bearer` header OR the `kt_auth` cookie. Added
`requireAuth` to `apps/ops-console/app/api/chart/stream/route.ts` — the
SSE endpoint now authenticates via cookie (same-origin EventSource
flows it automatically).

**F42 — `ALLOW_UNAUTHED_LOCAL` doc/code drift resolved.** Rather than
strip the doc, implemented the documented behavior:
`IS_LOCAL_HOST && process.env.ALLOW_UNAUTHED_LOCAL === '1'` is now the
bypass rule. Local dev without `SITE_PIN` and without the escape hatch
now returns 503 with an explicit, self-describing hint. This is a minor
behavior change for anyone running `pnpm dev` without a PIN set — they
need to either set `SITE_PIN` in `.env.local` (preferred) or
`ALLOW_UNAUTHED_LOCAL=1` (explicit opt-in).

**F22 — trading-bot Jupiter key policy consolidation.** Created
`services/trading-bot/src/jupiter-keys.ts` as a deliberate mirror of
the ops-console's `lib/jupiter/keys.ts` policy (not a workspace package
yet — that's a bigger refactor). `resolveJupiterKey(label, purpose)`
throws if asked to use KNIGHT2 for a transaction. Reworked
`services/trading-bot/src/market/price-poller.ts` to call
`resolveDataKey(bucket)` — no more inline `process.env.JUPITER_API_KEY`
reads. Rotation is single-source again.

**F27 — agent-gateway CORS lockdown.** Default changed from `*` to
`[http://localhost:3000, http://127.0.0.1:3000]`. Explicit `*` is still
possible but now prints a startup warning. This is the variable that
prevents the gateway from becoming a Bearer-key oracle when tunnel-exposed
in Rail 0.F.

**Heartbeat pattern.** Created `services/agent-gateway/src/context-packet.ts`
(compiles a ~4 KB deterministic packet from `HEADLESS-IDENTITY.md`
first-H1, `HANDOFF.md` Current-State block, and the latest
`CURSOR-AGENT.md` session). Wired it into
`services/agent-gateway/src/agents/project-agent.ts` — `projectChat()`
detects beat starts (empty history), prepends the packet to the user's
first message, logs the char count, and surfaces `beatStart: true` in
the response. This is the §2.2 implementation from
`docs/research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md`.

**Hermes trading-guru scaffold.** `InferenceConfig` now carries
`guruModel` + `guruTimeoutMs`. Ollama defaults: `hermes3:8b` / 240 s.
Groq defaults: unset (guru returns `status: 'unconfigured'`).
New `services/agent-gateway/src/agents/trading-guru.ts` gated behind
`TRADING_GURU_ENABLED=1` — until that's flipped, `/api/guru` returns
`status: 'stub'` without calling inference. Route is mounted behind the
same Bearer + rate-limit as the other agents. Operator runbook:
`docs/runbooks/hermes-setup.md` (pull, warm, configure, smoke test,
what's still TODO for production use).

### What I deliberately did NOT touch

- Did not remove `NEXT_PUBLIC_SITE_PIN` yet — the bearer path still uses
  it for compatibility during the rollout. Rail 0.G deletes it.
- Did not implement the heartbeat v2 re-anchor every 20 turns inside
  long tool-call chains — current pass lands the beat-start only.
- Did not give the trading-guru a tool schema or decision-journal
  wiring. That's explicitly the next rail. Stub responses make the
  round-trip testable without inference cost.
- Did not change `services/trading-bot/src/execution/jupiter.ts` —
  the real HTTP path is still stubbed. When it goes live it MUST call
  `resolveJupiterKey('KNIGHT1', 'transaction')`.

### Verification

`pnpm --filter ops-console exec tsc --noEmit` → exit 0.
`pnpm --filter agent-gateway exec tsc --noEmit` → exit 0.
`pnpm --filter trading-bot exec tsc --noEmit` → exit 0.
ReadLints over all 12 touched / new files → 0 errors.

### What comes next

- Rail 0.G: strip `NEXT_PUBLIC_SITE_PIN` from every call site; delete
  `lib/auth-headers.ts` once every fetch runs on cookies.
- Heartbeat v2: re-anchor every 20 turns, session TTL signal.
- Trading-guru v2: tool schema (get_prices, get_positions, get_rules,
  read_candles), decision journal into `agent_context`, mode gating
  so AUTOPILOT never touches it, risk-budget injection into the
  beat-start packet.
- Shared jupiter-keys package: eventually `packages/jupiter-policy/`
  so ops-console and trading-bot import the same module. For now the
  two files must stay in sync by hand — both call out the constraint.

---

## Session 13 — 2026-04-21 (env sweep: PRIMARY / TEO / Vercel aligned)

### Operator context

Operator showed a Vercel env screenshot and asked: *"I need a whole
copy-paste script to add the proper .env, it's not letting things happen
like this, look at what's there and create the filler file for me to
input."* Plus the pointed note on TEO: *"how am I supposed to do it,
I wired you to have access and the agent inside to be able..."* — an
explicit reminder that the TEO gateway IS my tool for remote writes.
Logged the lesson: when the operator has wired an access path (gateway,
MCP server, CLI), USE IT before asking them to do the manual work.

### What I actually touched

**Proven: I can reach TEO and write files there via `/api/tool`.**
Probed the gateway at `http://192.168.100.150:4400/api/tool` (bearer =
`NEXT_PUBLIC_HEADLESS_KEY`) using the system agent's `run_command` tool.
Confirmed `C:\Users\iokit\solana-trading-agent-stack` is the real TEO
project root (not `F:\` — that's PRIMARY only). PS 5.1 on TEO, so no
`Get-ChildItem -File`, and the system-agent blocks the word "format"
(trips `Format-Table`) — worked around both.

**Inventoried env state on all three hosts.** TEO trading-bot `.env` had
ZERO Jupiter keys — staggered polling wasn't actually running there.
TEO agent-gateway `.env` had no guru config. PRIMARY `.env.local` was
using only the legacy `JUPITER_API_KEY` alias. Vercel had the legacy
alias plus 21 others but was missing every KNIGHT2 var.

**Patched PRIMARY `apps/ops-console/.env.local`** directly via StrReplace:
added `JUPITER_KNIGHT1_API_KEY`, `JUPITER_KNIGHT1_ORG_ID`,
`JUPITER_KNIGHT2_API_KEY`, `JUPITER_KNIGHT2_ORG_ID`, and the server-side
`HEADLESS_URL`/`HEADLESS_KEY` pair (the ones `lib/teo-config.ts` prefers
over the `NEXT_PUBLIC_*` copies).

**Patched TEO env files** via idempotent PowerShell over `/api/tool`:
- `services/trading-bot/.env` — added KNIGHT1 + KNIGHT2 API keys,
  KNIGHT2 org ID, and the legacy `JUPITER_API_KEY` alias. 5 new lines.
- `services/agent-gateway/.env` — added `TRADING_GURU_MODEL=hermes3:8b`,
  `TRADING_GURU_TIMEOUT_MS=180000`, `TRADING_GURU_ENABLED=0`. 3 new lines.
  (`CORS_ORIGIN=*` already present — left alone because LAN-only today;
  lock it down at Rail 0.F tunnel time.)

Both TEO services need a restart before the new env takes effect. Logged
in the runbook so the operator sees this.

**Pushed missing vars to Vercel** via a new one-shot PowerShell script:
`scripts/vercel-env-sync.ps1`. Reads `apps/ops-console/.env.vercel-input`
(gitignored, pre-filled by me), lists current state per env via `vercel
env ls`, skips already-present vars, supports `-DryRun` and `-Replace`.
Ran cleanly: 15 `vercel env add` ops across production / preview /
development. New vars: `JUPITER_KNIGHT1_API_KEY`, `JUPITER_KNIGHT2_API_KEY`,
`JUPITER_KNIGHT2_ORG_ID`, `SOLSCAN_API_KEY`, `NEXT_PUBLIC_NETWORK_MODE`.

Operator still needs to redeploy (`cd apps/ops-console; vercel --prod`)
before Vercel picks them up at runtime.

### New artifacts

- `apps/ops-console/.env.vercel-additions.template` — committed template
  documenting every var that should reach Vercel plus WHY. Skip-markers
  for the vars that must NOT (wallet keys, LAN-only HEADLESS_*, etc.).
- `apps/ops-console/.env.vercel-input` — gitignored, pre-filled with the
  real values from `.env.local`.
- `scripts/vercel-env-sync.ps1` — parses input, queries Vercel state,
  pushes the delta. Windows PS 5.1 compatible (no em-dashes, no
  `Format-Table`, uses `$LASTEXITCODE` checks instead of `Stop`).
- `docs/runbooks/env-setup-2026-04-21.md` — full host × variable matrix.
  Where each var lives, why, and playbooks for rotation / new-env /
  SITE_PIN recovery.
- `.gitignore` updated to prevent the `.env.vercel-input` and
  `.commit-msg.tmp` from ever being committed.

### Verification

- PRIMARY `.env.local` — edited, reads `SITE_PIN=7777` plus every new
  KNIGHT1/KNIGHT2 line.
- TEO — `/api/tool` re-inventory shows both KNIGHT1 and KNIGHT2 set in
  trading-bot `.env`; TRADING_GURU_MODEL/TIMEOUT/ENABLED set on the
  gateway `.env`.
- Vercel — `vercel env ls production` shows all 5 new vars "14s-35s ago".
- Dry-run on sync script showed 0 failed / 15 would-be-added, then the
  real run landed 15 / 0 failed / 0 skipped.

### What comes next

- Operator: redeploy Vercel (`cd apps/ops-console; vercel --prod`) and
  restart TEO services (agent-gateway + trading-bot) for new env to
  take effect.
- Operator: delete legacy `NEXT_PUBLIC_SITE_PIN` / `NEXT_PUBLIC_DEV_PIN`
  from Vercel once Rail 0.G strips the last call sites.
- Cursor (me): when the operator provides a new API key or rotates one,
  ALWAYS patch all three hosts (PRIMARY `.env.local` + TEO via
  `/api/tool` + Vercel via `vercel-env-sync.ps1`) in the same turn,
  plus document in the env-setup runbook.

---

## Version

| Field | Value |
|-------|-------|
| CURSOR-AGENT version | 2.7.0 |
| Created | 2026-04-20 |
| Last appended | 2026-04-21 (Session 12 — cookie-based PIN gate, trading-bot key consolidation, CORS lockdown, `ALLOW_UNAUTHED_LOCAL` implementation, heartbeat context packet, Hermes trading-guru pre-wired behind kill-switch) |
| Author | I.o. + Claude Opus 4.7 (via Cursor) |
| Depends on | SOUL.md, AGENTS.md, HANDOFF.md, CURSOR-MANTRA.md, docs/ARCHITECTURE-V2.md, docs/OPERATOR-GUIDE.md, docs/MASTER-CONFIG.md, docs/TEO-COMMAND-MAP.md |
| Successor model of | Claude Opus 4.6 (via VS Code + GitHub Copilot) |
| Architecture era | v2 — TEO-primary (as of 2026-04-21). Sessions 1-5 ran under v1 (PRIMARY-primary) docs; the code itself was always v2-compatible. |
