# HANDOFF — Current State + Session Log

> **This file is the single source of truth for "what's happening right now."**
> `git pull` to stay synced. Any agent (Cursor, Copilot, future) reads this first.

---

## 2026-04-23 — Append: Single-URL consolidation + mobile polish

**Do not remove prior sections above/below.** Appended for session continuity.

| Item | Detail |
|------|--------|
| **DNS** | Consolidated to **`knightrader.space`** (apex) + `www.knightrader.space` only. Both = Cloudflare-proxied CNAME → tunnel `694d24c9-3426-48fe-aba8-033b351e3cef.cfargotunnel.com` → Optimus `127.0.0.1:3100`. **Removed:** `ops.knightrader.space` from DNS *and* tunnel ingress; deleted 6 stale Vercel A records. Final verify: apex/www HTTP 200, ops correctly 530. |
| **Vercel** | Deployment kept as backstage mirror. **No DNS, no wallet keys.** Apex/www now resolve through Cloudflare → Optimus, not Vercel. |
| **CF creds** | Persisted to `apps/ops-console/.env.local` (gitignored — line 6 of `.gitignore`): `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_TUNNEL_ID`. ⚠ Rotate token in next key-rotation pass. |
| **Mobile fix** | `MasterClock.tsx` got stable `kt-master-clock`/`--collapsed`/`--expanded` className hooks. `globals.css` end-of-file: `@media (max-width: 600px)` relocates clock to bottom-right pill (was overlapping wrapped header brand), `touch-action: pan-y` on chart-wrapper iframe so vertical pan reaches the page, finger-friendly scrollbars on `pointer: coarse`. |
| **Build/deploy** | `pnpm --filter ops-console build` → green; `KnighTrader-OpsConsole` task restarted; `https://knightrader.space/` → HTTP 200 verified. |
| **Memory** | Repo memory `dns-and-env-state-2026-04-23.md` written + updated with cloudflared service fix + ops-console headlessness gap. |
| **Vercel** | **Fixed and green** (deploy `370vxocni`, 43s). Auto-build had been failing with `"The Deployment was blocked because there was no git user associated with the commit."` — Optimus's git identity was `iokit@TEO` which isn't linked to the Vercel (Hobby) account. Set `git config user.name csw427` / `user.email christopher8315@gmail.com` on Optimus repo and pushed an empty re-trigger commit (`e9d63ac`). Build now succeeds. **Vercel mirror is non-critical** (no DNS, no wallet keys); `knightrader.space` continues to serve from Optimus via Cloudflare tunnel. |
| **Tunnel outage + workaround** | Public URL went 530 mid-session: `KnighTrader-Cloudflared` scheduled task launches `cmd /c start-cloudflared.cmd`, but the cloudflared process gets killed with exit `0xC000013A` (STATUS_CONTROL_C_EXIT) ~17s after start (log: `Initiating graceful shutdown due to signal terminated`), even after registering all 4 edge connections. **Workaround in place:** cloudflared now running detached via `Start-Process … -WindowStyle Hidden -RedirectStandardOutput C:\Users\iokit\cloudflared-detached.log` (PID will not survive reboot). `https://knightrader.space/` → 200 verified. **Permanent fix TODO:** install cloudflared as a Windows service (`cloudflared service install`) or rewrite the scheduled task to launch detached instead of through `cmd /c`. Same risk pattern likely applies to `KnighTrader-OpsConsole`. |
| **Cloudflared = real Windows service (PERMANENT FIX)** | Reboot occurred. Found `cloudflared` Windows service was already installed but configured with `--token` mode (binPath: `cloudflared.exe tunnel run --token …`) — token mode reads ingress from the Cloudflare Zero Trust dashboard, which for this tunnel is **empty** (all routing lives in local `config.yml`). Result: service was Running but returning 503. Fixed via elevated `sc.exe config Cloudflared binPath= '"C:\Program Files (x86)\cloudflared\cloudflared.exe" --config "C:\Users\iokit\.cloudflared\config.yml" tunnel run teo-ops-console'`, then Restart-Service. Single PID, `https://knightrader.space/` → 200. Disabled `KnighTrader-Cloudflared` scheduled task to prevent double-launch. **Cloudflared now survives reboot with no sign-in required.** |
| **Ops-console NOT headless yet** | After the reboot, `KnighTrader-OpsConsole` did NOT auto-start because its trigger is **AtLogOn** for `TEO\iokit` with **LogonType: Interactive** — it requires someone to sign into the Windows desktop. Reboot → no sign-in → ops-console dead → public URL 503. Started it manually this session; HTTP 200 restored. **Next step (operator decision):** (a) set iokit password + change task to "Run whether user is logged on or not" + AtStartup trigger, (b) enable Windows auto-logon, or (c) convert ops-console to a real Windows service via NSSM. Until one of these lands, every reboot requires a desktop sign-in. |
| **Ops-console + Gateway = TRUE HEADLESS (FIXED)** | Both `KnighTrader-OpsConsole` and `KnighTrader-Gateway` reconfigured via elevated `Set-ScheduledTask`: **Trigger=AtStartup, LogonType=Password, User=TEO\iokit, password stored in LSA**. Verified end-to-end: killed all node procs, triggered both tasks, ops-console (`:3100`) and gateway (`:4400/api/health`) both came back to HTTP 200, public URL `https://knightrader.space/` → 200. **Reboot now requires zero sign-in** — cloudflared (Windows service) + ops-console + gateway all start automatically. NB: `LastTaskResult=0x1` for the gateway batch is cosmetic (launcher exits 1 on stdin-pipe close, but the underlying tsx node process stays running — proven by `4400/api/health` returning 200). |
| **⚠ Security cleanup todo** | (1) Rotate `iokit` Microsoft account password — it appeared in chat scrollback. After resetting via `Settings → Accounts → Sign-in options`, re-run `Set-ScheduledTask -User TEO\iokit -Password <new>` for both tasks. (2) Rotate `CLOUDFLARE_API_TOKEN` (already flagged above). |
| **Env files locked in (2026-04-24)** | Canonical envs live in `C:\SOLANA2026\TRADINGASSIST\solana-trading-agent-stack\` (ops-console runs from here). Mirrored byte-for-byte to `C:\Users\iokit\solana-trading-agent-stack\` (where the gateway task launches from) for: `apps/ops-console/.env.local`, `services/agent-gateway/.env`, `services/trading-bot/.env`. SHA256 hashes verified MATCH on all three. Backups saved as `*.bak-20260424-001742`. Operator decision deferred: rotate all keys at a later date once stack is stable. |

---

## 2026-04-22T (local time not in git) — Append: Optimus transition + domain handoff

**Do not remove prior sections above/below.** This block is **appended** for session continuity.

| Item | Detail |
|------|--------|
| **Handoff doc** | [`docs/Optimist-Transition.md`](docs/Optimist-Transition.md) — chat digest, `knightrader.space`, Cloudflare NS (bill/lorna), Vercel registrar change, zone Active, next: tunnel `ops.knightrader.space` → `http://127.0.0.1:3100`, Vercel `TRADING_HOST_API_BASE` / `TEO_OPS_CONSOLE_URL` + `SITE_PIN`, checklist. Optional **verbatim** Cursor export pasted into that file. |
| **Sync** | **GitHub:** `main` after push of this handoff. **Supabase:** no new migration from this session; re-run `supabase db push` only if new files appear under `supabase/migrations/` on pull. **Optimus:** `git pull origin main` then follow `docs/TEO-CURSOR-LIVE-FOLDER.md`. |
| **Why** | Stop re-explaining the same Cloudflare/Optimus steps in chat; single repo-backed source of truth. |

---

## Current State

| Field | Value |
|-------|-------|
| **Last commit** | Run `git log -1 origin/main` on any clone. **Handoff content** landed with `225667f` (*docs: Optimist-Transition handoff log…*). |
| **Date** | 2026-04-22 (handoff); prior 2026-04-21 |
| **Naming** | **OptimusKnight = TEO** (192.168.100.150) — dedicated headless autobot: agent-gateway, trading-bot, Ollama. This laptop = PRIMARY — dev “workhorse / wizard”; **only here** holds the canonical git working tree and syncs to GitHub. |
| **Agent discipline** | After every material commit, **`git push origin main` same turn** so GitHub/Vercel are not hours stale. Do not end a session on “operator should push.” **Future (Rail 0+):** operator says e.g. “restart Optimus” in **UI dev / systems agent** chat → headless **confirms, executes, reports** (no silent handoff). |
| **Branch** | `main` |
| **Build** | TS clean (ops-console + trading-bot `tsc --noEmit` = exit 0) |
| **Architecture** | **v2 — TEO is the trader, everything else is a viewer.** See [`docs/ARCHITECTURE-V2.md`](docs/ARCHITECTURE-V2.md) |
| **Migration status** | Phase 0.A complete · 0.B.1 complete (direct-tool endpoint) · 0.B.2 pending (Wallet Setup UI) · Rail 14 (Dual-Jupiter stagger) ✓ shipped |
| **Supabase schema** | Migrations 001–006, 008–019 **all applied** via `supabase db push --linked` this session. Remote remote is in sync with the repo. Advisors: 14 `function_search_path_mutable` WARNs closed by 019; 16 `rls_enabled_no_policy` INFOs remain (expected — service-role-only tables by design). |
| **Cursor active** | Yes — Opus 4.7, second co-architect |
| **VS Code/Copilot active** | Dormant (account throttled — see SESSION history) |

## Start Here — Read in this order

If you've been away more than a day, read these, in this order, before anything else:

1. **[`docs/ARCHITECTURE-V2.md`](docs/ARCHITECTURE-V2.md)** — canonical architecture. Where keys live, what machine does what, how git/deploys move, what breaks if X dies.
2. **[`docs/END-TO-END-TRADING-AND-WALLETS.md`](docs/END-TO-END-TRADING-AND-WALLETS.md)** — **before loading SOL:** wallets, strategy rules + User Pilot, `trade/execute` path, TEO vs Vercel, diagrams, first test checklist.
3. **[`docs/OPERATOR-GUIDE.md`](docs/OPERATOR-GUIDE.md)** — how the operator (I.o.) actually drives the stack day-to-day: where to click, how to recover, what to ignore.
4. **This file, below** — what just shipped and what's pending.

For quick agent re-grounding, also skim **[`CURSOR-MANTRA.md`](CURSOR-MANTRA.md)** (one page).

**North star (UI ↔ Optimus).** The ops-console is the **handset**: one trusted human (you) at the front door, PIN- and key-gated. **OptimusKnight (TEO)** is the **always-on back office** — agents, execution-side processes, 24/7 service. The goal is to **call in from anywhere** (LAN, tunnel, phone) and have the same authority chain as this IDE: **dev chat = operator tools** (diagnostics, restart, project/system agents); **user-facing surfaces = trading and project context**; **general “dial out” Q&A** (e.g. Grok) stays a **clean, simple line** — pick up, connect, no confusion with signing or hot-path trading. Bespoke server actions (restart, allow-listed commands) will live behind **confirmations and audit**, not silent handoff to a manual SSH session.

---

## What Just Shipped — 2026-04-21 Session 13 (Cursor / Opus 4.7)

### Context

Operator showed a Vercel env screenshot and asked for "a whole copy-paste
script to add the proper .env" plus a sharp reminder that the TEO gateway
is my tool for remote writes, not a reason to punt manual work to the
operator. Fixed both halves.

### Three hosts, one sweep

**PRIMARY `apps/ops-console/.env.local`** — direct StrReplace:
- `JUPITER_KNIGHT1_API_KEY` + `JUPITER_KNIGHT1_ORG_ID` (explicit; was
  implicit via `JUPITER_API_KEY` alias).
- `JUPITER_KNIGHT2_API_KEY` = `jup_210d...6115` (your second Jupiter
  org) + `JUPITER_KNIGHT2_ORG_ID=gqki2aoRRAwxc8Fs9F5kule24MKA3aIh`.
- Server-side `HEADLESS_URL` + `HEADLESS_KEY` (the pair `lib/teo-config.ts`
  prefers over the `NEXT_PUBLIC_*` copies; removes the browser-readable
  bearer reliance for server-proxied `/api/agent/teo/*` routes).

**TEO — patched remotely through the gateway** at
`http://192.168.100.150:4400/api/tool` (system agent's `run_command`
tool, bearer = `NEXT_PUBLIC_HEADLESS_KEY`). Proved the operator's point
that I have the access: no excuses next time.
- `services/trading-bot/.env` — ZERO Jupiter keys before this session.
  Now has KNIGHT1 + KNIGHT2 API keys + KNIGHT2 org ID + legacy
  `JUPITER_API_KEY` alias. Staggered polling will actually alternate
  keys after next bot restart.
- `services/agent-gateway/.env` — added `TRADING_GURU_MODEL=hermes3:8b`,
  `TRADING_GURU_TIMEOUT_MS=180000`, `TRADING_GURU_ENABLED=0`. Guru stays
  stubbed until operator flips ENABLED=1 and pulls the model via
  `docs/runbooks/hermes-setup.md`.

**Vercel — pushed 15 `vercel env add` ops across production / preview /
development** via a new one-shot script:
- New vars: `JUPITER_KNIGHT1_API_KEY`, `JUPITER_KNIGHT2_API_KEY`,
  `JUPITER_KNIGHT2_ORG_ID`, `SOLSCAN_API_KEY`, `NEXT_PUBLIC_NETWORK_MODE`.
- Existing vars left alone (script skips duplicates unless `-Replace`).
- Script: `scripts/vercel-env-sync.ps1` (Windows PS 5.1-safe, `-DryRun`
  supported).
- Committed template: `apps/ops-console/.env.vercel-additions.template`
  — documents every var that should reach Vercel, and every var that
  MUST NOT (wallet keys, LAN-only `HEADLESS_*`, legacy `NEXT_PUBLIC_SITE_PIN`).
- Operator-filled file: `apps/ops-console/.env.vercel-input` — gitignored,
  pre-populated with real values from `.env.local` this turn.

### New files

- `scripts/vercel-env-sync.ps1` — parses input file, queries Vercel state,
  pushes the delta. `-DryRun` and `-Replace` flags.
- `apps/ops-console/.env.vercel-additions.template` — committed,
  no secrets. The "filler file for me to input" the operator asked for.
- `apps/ops-console/.env.vercel-input` — gitignored, ready to run.
- `docs/runbooks/env-setup-2026-04-21.md` — full host × variable matrix
  with rotation / new-env / SITE_PIN-recovery playbooks. Now the
  canonical place to check "where does X live?"

### `.gitignore` hygiene

Added `scripts/.vercel-env-input.env`, `apps/ops-console/.env.vercel-input`,
and `.commit-msg.tmp` to the ignore list so real secrets never land in git.

### Operator action items

1. **Vercel redeploy** to surface the new env at runtime:
   `cd apps/ops-console; vercel --prod`
2. **Restart TEO services** so the new Jupiter keys + guru env take effect:
   - agent-gateway on :4400 (run `pnpm --filter agent-gateway dev` via
     the existing nssm service or the startup script)
   - trading-bot (when you start it — currently dormant)
3. **Sanity-check** Settings → Infrastructure on PRIMARY shows both
   KNIGHT1 and KNIGHT2 as `configured ✓`. Same on Vercel after redeploy.

---

## What Just Shipped — 2026-04-21 Session 12 (Cursor / Opus 4.7)

### Auth rework — cookie-based PIN gate (closes F5 + F6 + F13 + F38)

- **`apps/ops-console/lib/session-cookie.ts`** — new. Stateless HMAC
  session token helper. Signs `"<issuedAtSec>.<hmac(SITE_PIN, ...)>"` so
  the cookie never carries the PIN itself. 24h TTL, 60s clock skew.
- **`apps/ops-console/app/api/auth/pin/route.ts`** — new.
  `POST` verifies the PIN server-side (`timingSafeEqual`, rate-limited
  10/min per IP), sets HttpOnly/Secure/SameSite=Lax `kt_auth` cookie.
  `GET` returns `{ authenticated, configured }` for the gate's mount-time
  check. `DELETE` clears the cookie (logout / idle-timeout relock).
- **`apps/ops-console/lib/api-auth.ts`** — `requireAuth()` now accepts
  EITHER `Authorization: Bearer <SITE_PIN>` (legacy) OR the `kt_auth`
  cookie. Same-origin EventSource/SSE authenticates via the cookie
  (closes F13 — `/api/chart/stream` auth-gated this session).
- **`apps/ops-console/components/SitePinGate.tsx`** — no longer reads
  `NEXT_PUBLIC_SITE_PIN`. Verifies via `POST /api/auth/pin`, mounts
  against `GET /api/auth/pin`, logs out via `DELETE /api/auth/pin`.
- **`apps/ops-console/app/api/chart/stream/route.ts`** — `requireAuth`
  added. Same-origin cookies flow through EventSource automatically;
  nothing changes in `page.tsx` where the stream is opened.

### F42 — `ALLOW_UNAUTHED_LOCAL` code/doc drift resolved

- `lib/api-auth.ts` now reads the env var as documented. **Behavior
  change for local dev**: running `pnpm dev` without `SITE_PIN`
  and without `ALLOW_UNAUTHED_LOCAL=1` now 503s API calls with an
  explicit hint. Add one or the other to your `.env.local`.
- `apps/ops-console/.env.example` updated — `NEXT_PUBLIC_SITE_PIN`
  marked legacy / leave-blank, `ALLOW_UNAUTHED_LOCAL` block clarified.

### F22 — trading-bot Jupiter key policy consolidation

- **`services/trading-bot/src/jupiter-keys.ts`** — new. Mirror of the
  ops-console's `lib/jupiter/keys.ts` policy. `resolveDataKey(bucket)`
  replaces the inline `process.env.JUPITER_API_KEY` read.
  `resolveJupiterKey(label, 'transaction')` throws on KNIGHT2 — the
  non-negotiable guard travels with the policy.
- **`services/trading-bot/src/market/price-poller.ts`** — now calls
  `resolveDataKey(bucket)`. No more inline env reads. Rotation is
  single-source again.

### F27 — agent-gateway CORS lockdown

- **`services/agent-gateway/src/index.ts`** — `CORS_ORIGIN` default
  changed from `*` to `[http://localhost:3000, http://127.0.0.1:3000]`.
  Operator overrides via env: comma-separated list, or `*` with a loud
  startup warning. When we tunnel-expose in Rail 0.F, this is the
  variable that stops the gateway from being a Bearer-key oracle.
- **`services/agent-gateway/.env.example`** updated with the policy
  and examples.

### Heartbeat pattern — beat-start context packet (Project Agent)

- **`services/agent-gateway/src/context-packet.ts`** — new.
  Compiles a compact (~4 KB) packet from `HEADLESS-IDENTITY.md`,
  `HANDOFF.md` (Current State block), and the latest `CURSOR-AGENT.md`
  session entry. Fail-open: if a file is missing we still return what
  we have.
- **`services/agent-gateway/src/agents/project-agent.ts`** —
  `projectChat()` detects beat starts (empty history), prepends the
  packet to the first user message, logs the character count, and
  surfaces `beatStart: true` in the response. This is the full
  implementation of the liveness research doc's §2.2.

### Hermes trading-guru — scaffold pre-wired (unborn agent)

- **`services/agent-gateway/src/inference.ts`** — `InferenceConfig`
  now carries `guruModel` + `guruTimeoutMs`. Ollama default:
  `hermes3:8b` / 240 s. Groq default: unset (guru route returns
  'unconfigured' when Groq is the active provider).
- **`services/agent-gateway/src/agents/trading-guru.ts`** — new.
  Structured response shape:
  `{ status: 'stub' | 'unconfigured' | 'live', content, model, beatStart }`.
  Gated behind `TRADING_GURU_ENABLED=1` kill-switch — a typo in
  `TRADING_GURU_MODEL` cannot accidentally burn inference on malformed
  prompts. Shares the beat-start context packet with the project agent.
- **`services/agent-gateway/src/index.ts`** — `POST /api/guru` mounted
  behind the same Bearer + 30/min rate limit. `/api/health` now reports
  guru model + enabled + status. Startup banner lists the new route.
- **`services/agent-gateway/.env.example`** — `TRADING_GURU_MODEL` /
  `TRADING_GURU_TIMEOUT_MS` / `TRADING_GURU_ENABLED` added with
  operator guidance.
- **`docs/runbooks/hermes-setup.md`** — new. Pull the model, warm it,
  configure the gateway, smoke-test, and the "what's still TODO
  before production use" checklist (tool schema, decision journal,
  mode separation, risk budget injection).

### Operator action items from this session

1. **Restart Cursor** so the Supabase MCP picks up the `--read-only`
   removal. Then future migrations can go via MCP `apply_migration`
   instead of CLI `supabase db push`.
2. **Local dev**: set `SITE_PIN=<your PIN>` in
   `apps/ops-console/.env.local`. If you're mid-migration and just
   want the old auto-bypass back for 24h, set
   `ALLOW_UNAUTHED_LOCAL=1` — but prefer the PIN.
3. **TEO / Vercel**: nothing required — `SITE_PIN` is already set in
   those environments. The cookie + bearer paths both work; the UI
   will automatically use the cookie on next reload.
4. **Hermes guru**: follow `docs/runbooks/hermes-setup.md` when you're
   ready to take the guru live. Until then `/api/guru` returns
   `status: 'stub'` safely.

### Still open after this session

- **F22 remaining edge** — when `services/trading-bot/src/execution/jupiter.ts`
  starts issuing real HTTP calls (Phase 3+), it must use
  `resolveJupiterKey('KNIGHT1', 'transaction')`. Currently stubbed.
- **Rail 0.G cleanup** — remove `NEXT_PUBLIC_SITE_PIN` from all call
  sites and from the `.env.example`, delete `lib/auth-headers.ts`
  once every fetch is cookie-only.
- **Heartbeat v2** — add re-anchor every 20 turns inside long tool-call
  chains; wire a 30-min session TTL signal.
- **Trading-guru v2** — tool schema, decision journal into
  `agent_context`, mode gating (OBSERVE only, never AUTOPILOT), risk
  budget injection into the beat-start packet.


## What Just Shipped — 2026-04-21 Session 11 (Cursor / Opus 4.7) — Security sweep + agent-liveness / Hermes research

**Scope:** operator asked for a deep end-to-end security scan, a short answer
on how to flip the Cursor Supabase MCP from read-only to read-write, and a
research pass on "keeping the agent conscious" plus an evaluation of Hermes
for the yet-to-be-built trading-guru. This session closed the
CRITICAL/HIGH/MEDIUM items surfaced by the scan and shipped two new docs.

### Code changes (all additive, zero lint errors)

- **`/api/positions`** (CRIT F8) — was calling `supabaseAdmin` with no
  auth, leaking every trading position. Fixed with `requireAuth(req)`.
- **`/api/settings` GET** (CRIT F9) — was leaking `bot_settings`
  (execution mode, risk params, dry-run flag) to anonymous callers.
  Fixed.
- **`/api/watchlist` GET** (HIGH F10) — same `supabaseAdmin` pattern,
  doc header lied ("public within SitePin gate"). Fixed; header corrected.
- **`/api/jupiter/quote`** (HIGH F11) — anonymous callers could burn
  KNIGHT1 (transaction) quota on every request. Gated.
- **`/api/chart/spot`** (MED F12) — anonymous KNIGHT2 data-quota burn. Gated.
- **`/api/token/info`** (LOW F14) — consistency fix; gated.
- **Agent-gateway `/api/warm`** (MED F26) — moved behind the existing
  `authenticate` middleware (was anonymous, triggered Ollama model load).
  `/api/health` stays public by design.

Client call sites updated in the same commit so the existing
`authHeaders()` Bearer is forwarded:
- `app/page.tsx` (6 fetches), `components/JupiterTerminal.tsx` (1),
  `lib/ruleEvaluator.ts` (1).

### New docs

- **`docs/SECURITY-FINDINGS-2026-04-21.md`** — full 43-finding scan
  report, resolution log, reconciliation against the 2026-04-20 file.
  Clearly flags what's still open (`chart/stream` SSE auth, trading-bot
  key-env drift, CORS `*`, `ALLOW_UNAUTHED_LOCAL` doc/code drift).
- **`docs/research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md`** —
  heartbeat pattern, context packets, anti-drift, three-tier memory;
  Hermes 3 (local 8B) / Hermes 4 (70B via OpenRouter) / Hermes Agent
  v0.10 evaluation; fit matrix for system / project / trading-guru.

### How to flip the Cursor Supabase MCP from read-only to read-write

1. Open Cursor → **Settings** → **Cursor Settings** → **Tools & MCP**.
2. Find the `supabase` server row.
3. Click **⋯ (three dots)** → **Edit** (or edit
   `%USERPROFILE%\.cursor\mcp.json` directly).
4. Remove the single arg `"--read-only"` from the `args` array. Keep the
   `--project-ref` and `--access-token` args.
5. Save; disable and re-enable the server or restart Cursor.
6. The PAT already has write scope; `apply_migration` and writeable
   `execute_sql` now work from tools.

### Known follow-ups (not blocking today's testing)

- Cookie-based PIN gate (closes F5, F6, F13, F38 together).
- Context-packet refresher for project agent (~50 LOC; spec in the
  research doc).
- Trading-bot key-env centralization (F22).
- CORS lock when gateway is tunnel-exposed (F27).

---

## What Just Shipped — 2026-04-21 Session 10 (Cursor / Opus 4.7) — Jupiter KNIGHT1/KNIGHT2 split + Supabase mesh fix · Rail 14

**Scope:** operator provisioned a second Jupiter free-tier account (`KNIGHT2`)
and asked for it to land "end-to-end" as a **data-only** bucket, paired with
the original key (`KNIGHT1`) in a staggered polling arrangement so effective
price cadence doubles without exceeding either account's 1 RPS ceiling.
Secondary goal: sweep everything left loose from Session 9 and sync
Supabase so Quick-Add isn't leaking schema into localStorage.

### Jupiter key split — new canonical module
- **`apps/ops-console/lib/jupiter/keys.ts` (NEW)** — single source of truth.
  Reads `JUPITER_KNIGHT1_API_KEY` / `JUPITER_KNIGHT2_API_KEY` (with legacy
  aliases `JUPITER_API_KEY` / `JUPITER_DATA_API_KEY`). Exposes
  `resolveJupiterKey({ purpose, prefer? })`: for `purpose: 'transaction'` it
  **throws** on any `prefer: 'KNIGHT2'` and always returns KNIGHT1; for
  `purpose: 'data'` it prefers KNIGHT2 and falls back to KNIGHT1 or keyless.
  `jupiterAuthHeaders()` + `alternateDataLabel(tickCounter)` support the stagger.
  `getJupiterKeyStatus()` returns a safe snapshot for the UI — org IDs and
  a `configured` flag, never the raw key.
- **Data edges (KNIGHT2 preferred):** `/api/chart/stream`, `/api/chart/spot`,
  `/api/tokens/resolve`, `/api/agent/chat`'s `get_prices` tool.
- **Transaction edges (KNIGHT1 only, guarded):** `/api/jupiter/quote`,
  `/api/trade/execute` (both the Jupiter `/order` and `/execute` hops).

### Staggered polling — cadence table
```
2 keys configured → 500 ms   (alternated; each key ≈ 1 RPS)
1 key             → 1000 ms  (safely inside a single 1 RPS bucket)
0 keys + fast     → 1000 ms  (keyless burst)
0 keys            → 5000 ms  (keyless conservative default)
```
Stream payload now carries `src: 'KNIGHT1' | 'KNIGHT2' | 'keyless'` so the
client can surface which bucket produced each tick.

### Trading-bot rate limiter
- `services/trading-bot/src/rate-limits/dual-bucket.ts` — buckets renamed
  `keyed`/`keyless` → `knight1`/`knight2`. `acquire()` alternates preference
  round-robin. **Fairness fix this turn:** the blocking fallback now waits
  on whichever bucket was preferred *this round*, not always KNIGHT1.
  Without it, KNIGHT2 was under-used at saturation. Exposes
  `acquireKnight1()` (transactions) and `acquireKnight2()` (data-only).
- `price-poller.ts` — reads whichever key the bucket returned; no longer
  hard-codes `JUPITER_API_KEY`.

### UI — key status card
- **`apps/ops-console/app/api/jupiter/keys/route.ts` (NEW)** — `requireAuth`-gated
  endpoint returning `getJupiterKeyStatus()`.
- **`SettingsPanel.tsx`** — Jupiter card under Infrastructure showing KNIGHT1
  ("trade + data ✓") and KNIGHT2 ("data only ✓") with color-coded state and
  org IDs in tooltips. Raw keys never reach the client.

### Supabase schema mesh fix — migration 017
Session 9 shipped clean code but left a hole: `watchlists` stored only
`{ token_mint, symbol, token_tier, auto_trade_allowed }`. Decimals / name /
logo_uri lived in **localStorage only**, so a fresh device rendering a
custom-added token defaulted to `decimals = 9`. Correct for SOL; wrong for
USDC/USDT/PYTH/most memes. Any rule that sizes by decimals would have
silently 1000×'d or 1/1000×'d amounts on those devices.

- **`supabase/migrations/017_watchlist_token_metadata.sql` (NEW)** — adds
  four metadata columns + `updated_at` + a `before update` touch trigger.
  Backfills SOL/USDC/USDT with correct decimals. Adds a partial index on
  `(token_mint) where auto_trade_allowed = true` for the live-read hot path.
  All column adds are `if not exists`; re-applying is safe.
- **`POST /api/watchlist`** — accepts `name`, `decimals`, `logoURI`,
  `metadataSource`. Validates decimals 0–18. Old payload shape still works.
- **`GET /api/watchlist`** — returns the full new row.
- **`AddTokenForm.tsx`** — forwards resolver output (the Jupiter/
  DexScreener/on-chain cascade) straight into the Supabase insert.
- **`app/page.tsx`** — runtime token registration now prefers Supabase
  columns; `readCachedMeta` cache is a fallback for transitional devices,
  not the authoritative source. `activeToken` resolver uses the same ladder.

### Docs + memory sync
- **`docs/JUPITER-KEYS.md` (NEW)** — naming rules, integration map, stagger
  diagram, env placement matrix (TEO / Vercel / Laptop), rotation playbook,
  security notes, "add a third key" guide.
- **`apps/ops-console/.env.example`** — KNIGHT1/KNIGHT2 section expanded
  with role + placement notes.
- **`services/trading-bot/.env.example`** — minimal KNIGHT1/KNIGHT2 entries.
- **`AGENTS.md`** — added `docs/JUPITER-KEYS.md` to Key architecture docs.
- **`docs/BUILD-HISTORY.md`** — Session 5 entry extended with the full
  KNIGHT1/KNIGHT2 narrative + follow-up list.
- **`CURSOR-AGENT.md`** — Sessions 9 and 10 appended (Session 9 was shipped
  but never written to the log; backfilled this turn).
- **This file** — header updated, Session 10 block added.

### Pending rails — updated
- **Rail 14 (Dual-Jupiter staggered polling)** ✓ — **shipped this session.**
- Rail 0.B.2 (Wallet Setup UI) — still pending.
- Rail 0.C/D/E/F/G — unchanged from Session 8.
- Rail 8 (Alerts setup UI) — unchanged.
- Rail 9 (Mode consolidation) — unchanged.
- Rail 12 (12-slot token grid) — unchanged.
- Rail 13 (Sequencer confirm/check) — unchanged.

### Supabase sync — done end-to-end this session
Operator correction mid-session: "All the Supabase SQLs need to be done
by you… that's in the flow." Right — the MCP was in read-only mode so
`apply_migration` failed, but the linked CLI has write access. Pivoted
to `supabase db push --linked` and closed the full backlog:

- Remote was only at migration 012. 013–016 had been in the repo since
  2026-04-16 but were never applied. 017 was authored earlier this
  session and also unapplied.
- Applied 013 → 019 in order. 014 failed first attempt on a non-IMMUTABLE
  index expression (`(created_at::date)`); fixed in-place to
  `((timezone('UTC', created_at))::date)`, retried, green.
- Added **018** (backfill `decimals` for JUP + BURNIE — Jupiter-verified
  values — plus a generic seed-symbol ladder for SOL/WSOL/USDC/USDT/JUP/
  PYTH/BONK/WIF/JTO/RAY, idempotent on re-apply).
- Added **019** (pin `search_path = public, pg_temp` on all 14 public-schema
  functions, closing every `function_search_path_mutable` WARN advisor).
- Advisors rerun: zero WARN, 16 INFO left (all `rls_enabled_no_policy` on
  service-role-only tables — expected).

**New doc: [`docs/runbooks/supabase-migrations.md`](docs/runbooks/supabase-migrations.md)**
codifies the "agent applies migrations itself" rule so no future session
drops back into "please apply 017" mode. Also specifies what the TEO dev
agent needs to expose (`project.apply_migration` on the direct-tool
endpoint) to give the operator the same flow from the UI chat.

### Operator to-do before running tests
1. Populate `JUPITER_KNIGHT1_API_KEY` and `JUPITER_KNIGHT2_API_KEY` on TEO's
   `.env.local` and on Vercel (SSE stream reads them). Laptop only needs
   them for local dev against the hot path.
2. Open Settings → Infrastructure and confirm both KNIGHT1 and KNIGHT2
   render as "configured ✓" with their org IDs visible on hover.
3. Test: add a new token via Quick-Add, refresh the page on a different
   browser profile (fresh localStorage), confirm the token renders with
   the correct decimals instead of defaulting to 9.
4. (Optional, for trust) the operator can flip the Cursor Supabase MCP
   from read-only to read-write so future agents can use `apply_migration`
   directly instead of shelling out to the CLI. Either path works — the
   CLI path was proven this session.

### What I deliberately did NOT touch
- `services/agent-gateway/` — TEO's direct-tool endpoint from Session 8 is
  untouched.
- Signing-guard and wallet-manager. `assertCanSign()` fires before any
  KNIGHT1 transaction call.
- `.env` files — all changes documented in `.env.example`; actual values
  live on TEO / Vercel / Laptop by hand.
- Historical `watchlists` rows beyond the three seed mints backfilled in
  migration 017. Operator can re-Quick-Add any token to populate the new
  columns, otherwise existing behavior is preserved.

---

## What Just Shipped — 2026-04-21 Session 9 (Cursor / Opus 4.7) — Token + timer integration sweep · commit `22435a2`

Backfilled entry — Session 9 shipped clean code but skipped the HANDOFF
write. Summarized here for continuity.

**Scope:** operator's newly-added BURNIE token wasn't flowing into
trading-bot tabs, alert panels, header pills, or the sticky overlay.
Master clock was covering chat send buttons. Sticky notes couldn't be
resized thin enough to sit between horizontal chart sections.

**Shipped:**
- **Token registry unification** — `apps/ops-console/lib/tokens.ts` merged the
  hardcoded 8-token seed with the runtime Supabase watchlist into a single
  `useTokenRegistry()` hook. Every downstream surface (AutopilotPanel,
  UserPilotPanel, UserAlertsPanel, RuleBuilder, header pills, strategy
  dropdowns) now sees new tokens the instant they land in Supabase.
  Added `registerRuntimeTokens`, `findToken`, `shortMint` helpers and
  a `TokenInfo.tier: 'A'|'B'|'C'` discriminator.
- **StickyNote + StickyNotesOverlay** — min-height 120→36 px (one-liner fits
  between chart sections), default 30% opacity with per-note slider,
  click-through when not hovered.
- **MasterClock** — collapsed pill moved from bottom-right to top-left
  under the KNIGHTRADER logo; opened panel snaps to top-left; 70% opacity
  background.
- **Solana drift** — fixed `/api/clock/solana-time` returning `blockTime: 0`
  on RPC errors (UI rendered 1970-01-01).

**Flagged but not fixed in Session 9 (closed in Session 10 above):**
Quick-Add posted only `{mint, symbol, tier, auto_trade_allowed}` to the
`watchlists` table. Decimals/name/logo lived in localStorage only →
fresh devices defaulted to decimals = 9 for custom tokens.

Commit: `22435a2`.

---

## What Just Shipped — 2026-04-21 Session 8 (Cursor / Opus 4.7) — Direct-tool endpoint · Rail 0.B.1

**Scope:** close the LLM-quota loop once and for all. Every diagnostic call on the
agent-gateway today burns Groq tokens because the only endpoints are LLM-driven.
Session 7 ran straight into this: one probe of TEO → 429 Rate limit reached
→ 14-minute freeze. Fixed this session by adding a parallel `/api/tool` endpoint
that skips the LLM entirely for pre-decided tool calls.

### Code landed — commit `54099c0`

**Gateway (`services/agent-gateway/`)**
- `src/agents/system-agent.ts` — exports `executeSystemTool(name, args)` and
  `SYSTEM_TOOL_NAMES` whitelist. Same dispatcher the LLM uses internally.
- `src/agents/project-agent.ts` — same pattern for `executeProjectTool` +
  `PROJECT_TOOL_NAMES`.
- `src/index.ts` — new `POST /api/tool`. Body: `{agent, tool, args}`. Auths
  via Bearer (same key as `/api/system`). 30 req/min rate limit. Validates
  agent in `{system, project}` and tool in exported allow-list. Returns
  `{ok, agent, tool, result, ms}`. Logs every invocation. Tool-level
  blocklists (`rm -rf /`, `.env`, `.pem`, `wallet*.json`, …) still apply —
  the endpoint is thinner, not weaker.

**Ops-console (`apps/ops-console/`)**
- `app/api/agent/teo/tool/route.ts` — server-side proxy. Same shape as
  `[agent]/route.ts`, 30s timeout (diagnostics should be <5s).
- `lib/slash-commands.ts` — new `DirectCall` + `DirectToolSpec` types,
  new `resolveDirectCall()` helper. **16 slash commands converted to
  direct dispatch** (zero LLM tokens): `/ps /sys /disk /net /port /ls
  /tail /find /tree /git /grep /read /routes /components /migrations
  /deps /skill`. Added `/exec!` for LLM-free command execution. Added
  `/tool <agent> <name> [json]` power-user escape hatch.
- `components/AgentChat.tsx` — when `resolveDirectCall()` returns a
  DirectCall, post to `/api/agent/teo/tool` instead of the LLM route.
  Renders raw tool output in a fenced code block with a "0 tokens,
  <n>ms round-trip, <m>ms on TEO" header.

**Docs**
- `docs/TEO-COMMAND-MAP.md` — added §2 "Direct Tool" endpoint section,
  added Route column (direct / LLM) to every command table, added
  `/exec!` and `/tool` rows, corrected old v1 "TEO is advisory" phrasing,
  updated plumbing diagram to show the new path.

### Local smoke test (gateway on :4501 during dev)

| # | Case | Result |
|---|---|---|
| 1 | No `Authorization` header | HTTP 401 ✅ |
| 2 | Wrong bearer key | HTTP 403 ✅ |
| 3 | Unknown agent | HTTP 400 ✅ |
| 4 | Unknown tool | HTTP 404 ✅ |
| 5 | `system.system_info` | 4ms, correct hostname/CPU/RAM ✅ |
| 6 | `system.service_status port=4501` | finds our own listener ✅ |
| 7 | `project.get_git_status` | 238ms, branch + commit log ✅ |
| 8 | `system.run_command "rm -rf /tmp/foo"` | blocked by `BLOCKED_PATTERNS` ✅ |

### Deployed to TEO + verified live

```
ssh teo                                              # SSH alias already in ~/.ssh/config
cd C:\Users\iokit\solana-trading-agent-stack         # TEO's canonical gateway clone
git pull origin main --ff-only                       # 61 commits fast-forwarded → 54099c0
Stop-ScheduledTask -TaskName AgentGateway            # kill old PID 4540/5040 (the OLD gateway)
Start-ScheduledTask -TaskName AgentGateway           # fresh PID 5220 (NEW code with /api/tool)
```

Post-restart TEO verifications (all via `/api/tool`, **zero Groq tokens spent**):
- `/api/health` → `{status:"ok", uptime:18s, provider:groq, model:llama-3.1-8b-instant}`
- `system.system_info` → 8ms, `{hostname:"teo", cpuModel:"AMD Ryzen 3 2200G", totalMemGB:"32.1", freeMemGB:"28.7", uptime_hours:"21.3", nodeVersion:"v24.14.1"}`
- `system.service_status port=3100` → **"No service found on port 3100"**
- `system.service_status port=4400` → `LocalPort 4400 Listen OwningProcess 5220`

### The PID 4540 narrative — corrected

Sessions 6 and 7 both carried forward the claim **"PID 4540 is listening on
port 3100, blocks ops-console from binding."** Verified direct today: **that
claim was wrong on both counts.**

- PID 4540 was the **agent-gateway itself**, bound to port **4400** (its
  correct port) — not 3100. It was the tsx-loaded Node child of the parent
  `pnpm start` process (PID 5040) running `services/agent-gateway/src/index.ts`.
- Port **3100 has been free all along** on TEO. Nothing blocks ops-console
  from binding when Rail 0.C gets there.
- Both old PIDs 4540 + 5040 are now gone. The newly restarted gateway is PID
  **5220**, identical workload, different (newer) code.

Root cause of the misdiagnosis: the prior LLM-driven probe through
`/api/system` misread `Get-NetTCPConnection -LocalPort 3100` output. The
cost of that misread was a whole session-worth of Groq tokens chasing a
non-issue. The new `/api/tool` endpoint makes this class of mistake
impossible — raw `service_status` output is returned verbatim, no LLM
interpretation layer.

### What this unblocks

- Rail 0.B.2 (Wallet Setup UI) — can proceed without the port 3100 phantom.
- Rail 0.C (teo-bootstrap + nssm + firewall) — port 3100 is clean slate;
  no old process to kill first.
- Every future diagnostic — use `/api/tool` (or the `/ps`, `/port`, `/net`
  etc. slashes in the chat). One hundred direct probes ≈ 0 Groq tokens.
- Daily Groq TPD can be reserved for actual reasoning work.

### Pending under Rail 0.B (renamed 0.B.2)
- **Wallet Setup UI** panel on TEO's ops-console (PIN-gated, stage-then-
  promote, atomic `.env.local` rename, service restart with rollback —
  full spec in `docs/proposals/WALLET-SETUP-PANEL.md`).
- **Provider Picker UI** / failover ladder — `docs/proposals/MODEL-PICKER.md`.

### Still valid from Session 7
- Groq daily cap remains a single-provider dependency. MODEL-PICKER.md
  design is unchanged; the /api/tool shift dramatically *reduces* the
  pressure but doesn't eliminate the ladder. Still scheduled for Rail 0.D.

---

## What Just Shipped — 2026-04-21 Session 7 (Cursor / Opus 4.7) — Doc foundation · Rail 0.A.2

**Scope:** doc-only again — the operator asked for a full doc audit and three new
authoritative documents (MASTER-CONFIG, MODEL-PICKER proposal, WALLET-SETUP-PANEL
proposal) before any code touches TEO. "No patching crap, only building gold."

### New docs

- **[`docs/MASTER-CONFIG.md`](docs/MASTER-CONFIG.md)** — NEW, the operator's home-base
  reference. One place to find: where every secret lives (TEO vs Laptop vs Vercel);
  wallet-key inventory with env-var names; API-key inventory grouped by provider;
  complete route map (all 21 API endpoints currently in the tree); port map;
  sequences for signal→decision→trade, chart→rule→UI, page load, wallet refresh,
  token add; alert pipeline; deploy pipeline; AI provider ladder; "how to change
  anything safely" cookbook.
- **[`docs/proposals/MODEL-PICKER.md`](docs/proposals/MODEL-PICKER.md)** — NEW. Design for the
  one-click-per-provider UI: tile grid (Groq · GitHub · OpenAI · Anthropic · xAI ·
  Perplexity · Ollama), inline API-key entry, paste-and-save, automatic failover
  ladder driven by the agent-gateway, server-side env writer shared with Rail 0.B.
  Five new routes defined, failover algorithm specified, security model spelled out.
- **[`docs/proposals/WALLET-SETUP-PANEL.md`](docs/proposals/WALLET-SETUP-PANEL.md)** — NEW. End-to-end
  spec for the PIN-gated wallet panel (Rail 0.B): stage-then-promote rotation flow
  with balance sanity check, atomic `.env.local` rename + rollback, graceful nssm
  restart with 15s health-check window, audit trail to `agent_context`, no key
  export, fingerprinted preview (not plaintext) in the UI.

### Docs refreshed

- **[`HEADLESS-IDENTITY.md`](HEADLESS-IDENTITY.md)** — **major rewrite** (was the single
  most dangerous stale doc — it told TEO's own agent "you have no keys, PRIMARY
  holds them all"). Flipped to v2: TEO is the trader, holds keys, runs ops-console
  on :3100. v1 file replaced in full; reference list updated.
- **[`README.md`](README.md)** — v2 architecture note added; env-var table retagged
  with `[TEO]`/`[LAPTOP]`/`[VERCEL]`; "Ollama-first" design rule replaced with
  "Groq primary · multi-provider failover (Rail 0.D)".
- **[`AGENTS.md`](AGENTS.md)** — v2 banner added at top; wallet architecture section
  re-grounded (keys on TEO only · added/rotated via Wallet Setup UI); security
  model section updated to reference `assertCanSign()` and findings doc.
- **[`.github/copilot-instructions.md`](.github/copilot-instructions.md)** — "Vercel hosts
  the operator console" removed; v2 topology summary added at top of "Architectural
  truth" block.
- **[`docs/llm/copilot-context.md`](docs/llm/copilot-context.md)** — reading-order expanded
  (ARCHITECTURE-V2, SOUL, CURSOR-MANTRA, HEADLESS-IDENTITY, HANDOFF).
- **[`docs/llm/knightrader-knowledge-base.md`](docs/llm/knightrader-knowledge-base.md)** —
  v2 architecture prelude added to the file every LLM loads as system context, so
  Groq/Ollama/GitHub answers stop drifting back to v1 language.
- **[`STACK.md`](STACK.md)** — kept intact as depth reference; added header note
  pointing at MASTER-CONFIG.md as the canonical current-state single-source-of-truth
  and flagging Session-5-and-later routes not yet reflected in the inventory tables.
- **[`SOUL.md`](SOUL.md)** — no content changes (architecture-agnostic by design);
  added explicit pointer to ARCHITECTURE-V2.md for topology.

### Docs explicitly marked SUPERSEDED (preserved for history)

- `docs/architecture/cross-machine.md` — v1 two-machine diagram
- `docs/architecture/deployment-architecture.md` — v1 three-machine topology
- `docs/runbooks/headless-bootstrap.md` — v1 TEO-as-helper bootstrap (kept for generic install steps)
- `scripts/HEADLESS-SETUP-PROMPT.md` — v1 pointer file
- `BUYER-HANDOFF.md` — v1 hypothetical sale document

Each now carries a yellow-banner header pointing at `docs/ARCHITECTURE-V2.md`
as the authority when in conflict.

### Known open items (rolled into Rail 0.B)

- ~~**PID 4540 on TEO:3100**~~ — **RESOLVED Session 8.** See above. The
  "PID 4540 on port 3100" framing was wrong; PID 4540 was the gateway
  itself on port 4400. Port 3100 has always been free.
- **Groq daily cap** exposes a single-provider dependency. Multi-provider
  failover ladder is fully designed in `docs/proposals/MODEL-PICKER.md`; ships
  under Rail 0.D. Session 8 `/api/tool` reduces burn rate dramatically for
  diagnostics, but production reasoning load will still hit this.

---

## What Just Shipped — 2026-04-21 Session 6 (Cursor / Opus 4.7) — Architecture flip · Rail 0.A

**Operator correction of a fundamental misunderstanding.** For every prior session,
Cursor (and Copilot before it) operated under the mental model *"PRIMARY holds the
keys, TEO is an AI helper, Vercel is the deploy target."* The operator clarified
the real intent: **TEO is the 24/7 trader that holds the keys and runs the UI.
This laptop is a dev workstation and a browser-based thin client, just like the
phone. Vercel is a read-only mirror.** Entire architecture inverted.

This session was doc-only. No code changes, no infra changes. The purpose was to
capture the corrected architecture before any migration work touches TEO.

### New / rewritten docs
- **[`docs/ARCHITECTURE-V2.md`](docs/ARCHITECTURE-V2.md)** — **NEW, authoritative.** Canonical topology (TEO as trader; laptop+phone+Vercel as viewers), port assignments, secret-location table, trade dataflow sequence, dev/deploy flow, kill-switch matrix, failure-mode analysis, migration phases. Supersedes every prior architecture doc.
- **[`HANDOFF.md`](HANDOFF.md)** (this file) — header flipped; v2 architecture linked; Session 6 added.
- **[`docs/OPERATOR-GUIDE.md`](docs/OPERATOR-GUIDE.md)** — full rewrite. All "keys on PRIMARY" text replaced; three-machine table becomes two-role table (Trader=TEO vs Viewer=browser); wallet-key section rewritten for UI-driven setup (Phase 0.B); TEO bootstrap section added; Tailscale + Cloudflare + `/agent` access paths documented.
- **[`CURSOR-MANTRA.md`](CURSOR-MANTRA.md)** — identity block rewritten to v2.
- **[`CURSOR-AGENT.md`](CURSOR-AGENT.md)** — Session 6 entry appended. Lessons: the misunderstanding itself; Groq TPD rate-limit found during TEO inventory; TEO port 3100 was *believed* to have a listener (PID 4540) — this was later proven wrong in Session 8. Port 3100 has always been free.
- **[`docs/SECURITY-FINDINGS-2026-04-20.md`](docs/SECURITY-FINDINGS-2026-04-20.md)** — Section A1 (wallet keys in Vercel) marked RESOLVED by architecture change, with a new Section B documenting v2-specific findings (TEO filesystem exposure, Groq single-provider rate-limit, Cloudflare Tunnel hardening, nssm service account selection, PowerShell ExecutionPolicy Restricted on TEO).
- **[`apps/ops-console/.env.example`](apps/ops-console/.env.example)** — comments updated: wallet keys labeled **TEO-ONLY**; laptop section added with the minimal vars for dev; Vercel section marked "no wallet vars, ever".

### TEO deep inventory captured (read-only, via agent-gateway slash commands)
- Node v24.14.1 ✅
- Git 2.53.0 ✅
- pnpm blocked by PowerShell ExecutionPolicy=Restricted → Rail 0.C will install via `corepack prepare pnpm@latest --activate` (creates .exe shim, bypasses policy cleanly)
- Repo checkout on TEO: `C:\SOLANA2026\TRADINGASSIST\solana-trading-agent-stack` (note: no `Asolana-…` prefix — cleaner than PRIMARY's path)
- `node_modules` already installed once
- **No `.env.local` on TEO** — wallet keys have never been there (correct pre-migration state)
- ~~Port 3100 LISTENING with unknown `node.exe` PID 4540~~ — **NOT TRUE**, debunked Session 8 via direct `/api/tool` probe: port 3100 is free, PID 4540 was the gateway itself on 4400. Original session was misled by an LLM misread of `Get-NetTCPConnection` output.
- Port 4400 agent-gateway responds externally and internally (confirmed Session 8: `Get-NetTCPConnection -LocalPort 4400` returns the listening owner directly when run via SSH as iokit; the "nothing under service account" was a local shell-context quirk).
- No existing Windows service for ops-console — clean slate for `nssm install knighttrader-ops`
- **Groq free tier exhausted mid-inventory** (99,911 of 100,000 tokens/day used) — captured as a blocking finding; Rail 0.D must land multi-provider failover (Groq → Anthropic → OpenAI → Ollama) before TEO can be called production-grade

### Pending — Rail 0 phases B through G (code/infra work)
- **0.B** — Wallet Setup UI panel (ops-console `/settings/wallet-setup`, PIN-gated, rate-limited, writes `.env.local` on TEO, triggers service restart)
- **0.C** — `scripts/teo-bootstrap.ps1` + `nssm` service registration + firewall rule for :3100 (LAN-only)
- **0.D** — `/deploy` slash command + `/api/deploy` webhook + Master Clock 20-min timer + multi-provider AI failover in `services/agent-gateway/`
- **0.E** — Tailscale install on TEO (via slash `/run`) + operator installs on laptop & phone
- **0.F** — Cloudflare Tunnel `cloudflared` on TEO + Cloudflare Access policy
- **0.G** — `/agent` minimal chat route on ops-console + Vercel read-only banner + signing-guard audit log

### Rails 7+ unchanged but wait for Rail 0 migration
- Blockhash HUD · Alerts setup panel · Mode consolidation · Chat model picker cleanup · Clock Timer+Alarms · 12-slot token grid · Sequencer confirm pattern · Dual-Jupiter staggered polling. All queued, all land cleanly on top of v2.

---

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
| **Canonical architecture (read first)** | `docs/ARCHITECTURE-V2.md` |
| **Operator day-to-day guide** | `docs/OPERATOR-GUIDE.md` |
| **Security audit + findings** | `docs/SECURITY-FINDINGS-2026-04-20.md` |
| **Env variable map (auto-generated)** | `docs/CONFIG-MAP.md` (regenerate: `pnpm config-map`) |
| Agent Gateway server | `services/agent-gateway/src/index.ts` |
| System Agent (OS tools) | `services/agent-gateway/src/agents/system-agent.ts` |
| Project Agent (code tools) | `services/agent-gateway/src/agents/project-agent.ts` |
| Chat API (all providers) | `apps/ops-console/app/api/agent/chat/route.ts` |
| Chat UI + provider settings | `apps/ops-console/components/AgentChat.tsx` |
| PIN gate component | `apps/ops-console/components/SitePinGate.tsx` |
| TEO proxy routes | `apps/ops-console/app/api/agent/teo/` |
| TEO config resolver | `apps/ops-console/lib/teo-config.ts` |
| Slash commands | `apps/ops-console/lib/slash-commands.ts` + `docs/TEO-COMMAND-MAP.md` |
| Master Clock | `apps/ops-console/lib/master-clock/` + `components/MasterClock.tsx` |
| Wallet manager (keypair singleton) | `apps/ops-console/lib/wallet-manager.ts` |
| Signing guard (refuses on Vercel) | `apps/ops-console/lib/signing-guard.ts` |
| Auth gate (requireAuth) | `apps/ops-console/lib/api-auth.ts` |
| Trade signing routes | `apps/ops-console/app/api/{trade/execute, wallet/send, wallet/transfer}` |
| Rule engine | `apps/ops-console/lib/ruleEvaluator.ts` |
| Alerts setup (Telegram push) | `docs/ALERTS-SETUP.md` |

## Required Env Vars

See **[`docs/CONFIG-MAP.md`](docs/CONFIG-MAP.md)** for the auto-generated, always-current list of every environment variable the codebase reads. Regenerate any time:

```powershell
pnpm config-map
```

See **[`apps/ops-console/.env.example`](apps/ops-console/.env.example)** for the tier-labeled template with comments explaining what each machine (TEO vs laptop vs Vercel) actually needs.

**Summary of what goes where** (authoritative table in `docs/ARCHITECTURE-V2.md` §8):

| Variable class | TEO `.env.local` | Laptop `.env.local` (dev only, optional) | Vercel mirror |
|---|---|---|---|
| `*_PRIVATE_KEY` (wallet) | ✅ **Only here** | ❌ | ❌ |
| `SITE_PIN` / `NEXT_PUBLIC_SITE_PIN` | ✅ | ❌ | ✅ (for PIN gate) |
| `HELIUS_*_RPC_URL` | ✅ | ✅ (for local dev) | ✅ (URLs only) |
| `SUPABASE_*` | ✅ | ✅ | ✅ |
| `GROQ_API_KEY` + failover providers | ✅ | ❌ | ❌ |
| `AGENT_GATEWAY_KEY` | ✅ | ❌ | ❌ |
| `NEXT_PUBLIC_HEADLESS_URL` + `_KEY` | ❌ (self — not needed) | ✅ (to proxy at TEO from local dev) | ❌ (cross-network unreachable) |
| `TELEGRAM_*` | ✅ | ❌ | ❌ |

## TEO runtime checklist (after Rail 0.C completes)

Once the bootstrap runs, daily TEO hygiene is automated. Here's what an operator or agent can run manually if needed:

```powershell
# Health probe (no auth needed)
curl http://192.168.100.150:4400/api/health          # agent-gateway
curl http://192.168.100.150:3100/api/health          # ops-console  (after Rail 0.C)

# Deploy a new commit (three paths — pick any)
#   UI:   AgentChat → "/deploy"
#   Cmd:  curl -X POST http://192.168.100.150:4400/api/deploy -H "Authorization: Bearer $KEY"
#   Auto: push to main → GitHub webhook → 20-min clock timer catches anything missed

# Stop/start services on TEO (via slash command from AgentChat)
/service status
/service stop knighttrader-ops
/service start knighttrader-ops
/gateway restart

# Verify keys are in place without revealing values
/run '(Get-Content apps/ops-console/.env.local) | Where-Object { $_ -match "^(TRADING|FUNDING)_WALLET" } | ForEach-Object { ($_ -split "=")[0] + " = <SET>" }'
```

## For any agent (Cursor / Copilot / future) reading this

You are working on **KnighTrader** — a private Solana trading terminal owned by **I.o.**

Read these, in this order, before proposing any edit:

1. `docs/ARCHITECTURE-V2.md` — where things run, where keys live
2. `AGENTS.md` — behavioral rules (no silent risk widening, no auto-execute, append-only memory)
3. `CURSOR-MANTRA.md` — one-page re-grounding
4. `docs/OPERATOR-GUIDE.md` — how the operator actually drives the stack
5. This file's **Current State** and **What Just Shipped** sections

**Hard rules** (repeated from `AGENTS.md` because they matter most):
- **Wallet keys only live on TEO.** Never PRIMARY, never Vercel, never logs, never commits.
- **All wallet transfers are locked to internal wallets.** Never add an external-address send path.
- **Signing only happens on TEO.** The `signing-guard.ts` returns 503 if `process.env.VERCEL` is set. Do not weaken this.
- **The repo owner is the only user.** PIN gates protect everything.
- **Append, don't overwrite.** Memory files (HANDOFF.md, CURSOR-AGENT.md, LEARNING-NOTES.md, BUILD-HISTORY.md) are date-stamped append-only.

## How to update this file

After making significant changes:

1. Update the **Current State** table (last commit, date, build status).
2. Add a new **"What Just Shipped — YYYY-MM-DD Session N"** block at the top of the session log.
3. If architecture changed at the machine-topology level, also update `docs/ARCHITECTURE-V2.md`.
4. `git commit -am "docs: update HANDOFF for session N"` → `git push origin main`.
5. TEO will pull on the next deploy trigger (manual / webhook / timer).

---

## 2026-04-28 16:28 PT — Full audit + hardening append

This append records the full-scope stabilization pass requested by operator.

### Code hardening completed
- `apps/ops-console/app/api/rules/route.ts`: `GET` now requires auth.
- `apps/ops-console/lib/teo-config.ts`: removed public key fallback (`NEXT_PUBLIC_HEADLESS_KEY`); server-only key path.
- `apps/ops-console/app/api/github/webhook/route.ts`: replay guard using delivery-id TTL cache.
- `apps/ops-console/app/api/webhook/helius/route.ts`: replay guard using payload hash TTL cache.
- `apps/ops-console/app/api/chart/stream/route.ts`: sequential scheduler to prevent overlapping fetch fan-out.
- `apps/ops-console/components/AgentChat.tsx`: removed public gateway-key usage/storage.
- `scripts/tunnel-watchdog.ps1`: added self-heal watchdog script.

### Runtime status during pass
- Primary/public URLs returned HTTP 200.
- Cloudflared service and tunnel connector healthy.
- App listener on local `3100` healthy.

### Continue from other machine
1. `git pull --ff-only origin main`
2. `powershell -ExecutionPolicy Bypass -File scripts/uptime-check.ps1`
3. If unhealthy: `powershell -ExecutionPolicy Bypass -File scripts/tunnel-watchdog.ps1`

---

## 2026-04-28 18:05 PT — Reboot-safe savepoint (ops + instructions)

Operator requested a hard save before reboot. This entry pins the exact current state and restart checklist.

### Saved artifacts
- `scripts/windows-teo-health-audit.ps1` committed and pushed.
- `docs/runbooks/TEO-STABILIZATION-CHECKLIST.md` committed and pushed.
- `scripts/winget-upgrade-teo-tools.ps1` committed and pushed.
- Prior hardening commits already on `origin/main`.

### Current machine signals at save time
- Prompt showed `[ADMIN] [DOWN:3100]` (ops-console not listening yet).
- `cloudflared` service was `Running` and `Automatic`.
- WHEA event pattern still present (`WHEA-Logger` id 17, PCIe corrected errors).
- Device Manager still reports two non-OK devices (`ACPI\\AMDIF030\\0`, `PCI\\VEN_1022&DEV_15E2...`).

### Immediate post-reboot resume sequence (exact order)
1. `cd C:\SOLANA2026\TRADINGASSIST\solana-trading-agent-stack`
2. `git pull --ff-only origin main`
3. `powershell -ExecutionPolicy Bypass -File .\scripts\uptime-check.ps1`
4. `schtasks /Run /TN "KnighTrader-OpsConsole"`
5. `Start-Sleep -Seconds 20`
6. `powershell -ExecutionPolicy Bypass -File .\scripts\uptime-check.ps1`
7. If still down on 3100: `Get-Content C:\Users\iokit\ops-console-service.log -Tail 120`

### Next maintenance block after 3100 is up
1. Run elevated, sequential tool upgrades:
   `powershell -ExecutionPolicy Bypass -File .\scripts\winget-upgrade-teo-tools.ps1 -SkipTeams`
2. Reboot once.
3. Apply HP Support Assistant updates (chipset/audio/system).
4. Re-run:
   `powershell -ExecutionPolicy Bypass -File .\scripts\windows-teo-health-audit.ps1`

---

## 2026-04-30 15:13 PT — Closeout verification + recovery resolved

Model/agent stamp: **Codex 5.3 (Cursor coding agent)**

This append records final deep verification requested by operator, plus resolution of the `3100 DOWN` incident.

### Final status at closeout
- `knightrader.space` -> HTTP 200
- `www.knightrader.space` -> HTTP 200
- Local `127.0.0.1:3100` listening (prompt returned `[UP:3100]`)
- `cloudflared` service running (Automatic)
- Gateway `http://127.0.0.1:4400/api/health` -> 200 with healthy payload

### Root cause of the 3100 outage (confirmed)
- `KnighTrader-OpsConsole` task launched `pnpm.CMD` via Corepack under non-interactive task context.
- Corepack requested interactive confirmation to download pnpm (`Do you want to continue? [Y/n]`), causing startup hang and no listener on `3100`.
- Repeated task runs were stacking stale states in log history, obscuring current run status.

### Corrective action applied
- Updated local launcher file `C:\Users\iokit\start-ops-console.cmd` with:
  - `COREPACK_ENABLE_DOWNLOAD_PROMPT=0`
  - `CI=1`
- Ran controlled recovery sequence:
  1. End task and kill stale node processes.
  2. Rotate log.
  3. Start task cleanly.
  4. Wait and re-check uptime.
- Recovery validated with full green uptime check.

### Deep verification pass (this closeout)
- Runtime checks: PASS (site, local app, cloudflared, gateway)
- Build check: `pnpm --filter ops-console build` PASS
- Dependency check: `pnpm audit --prod` PASS (no known vulnerabilities)
- Security sanity scan (targeted grep):
  - No active runtime dependency on `NEXT_PUBLIC_HEADLESS_KEY` in current server path.
  - Legacy references remain in historical docs (expected for append-only history), including one redacted prior value in historical transition notes.
  - Cloudflare Access secret usage remains server-side in route logic and env guidance.

### Operator next start sequence (stable)
1. `cd C:\SOLANA2026\TRADINGASSIST\solana-trading-agent-stack`
2. `powershell -ExecutionPolicy Bypass -File .\scripts\uptime-check.ps1`
3. If down: run controlled reset sequence (end task -> kill node -> run task -> wait -> recheck)
4. If still down: tail `C:\Users\iokit\ops-console-service.log`

### Note for cross-machine pull
- All repo-side memory and runbook updates are committed and pushed to `origin/main`.
- Local machine startup script fix is outside repo by design (`C:\Users\iokit\start-ops-console.cmd`); keep that file intact on TEO.
