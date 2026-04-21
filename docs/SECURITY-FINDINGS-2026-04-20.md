# SECURITY-FINDINGS — 2026-04-20

> **Append-only.** New findings get appended in dated sections. Items are
> *resolved* by adding a new dated entry that says "RESOLVED 2026-04-XX:" and
> describes what changed. The original finding stays intact as history.
>
> **Scope of this document.** Real, evidence-backed security findings from a
> read-only audit of KnighTrader on PRIMARY machine (`F:\SOLANA2026\…\
> solana-trading-agent-stack`) on 2026-04-20. The audit looked at: Vercel env
> exposure, ops-console auth surface, agent-gateway auth, MCP supply-chain,
> Supabase RLS posture, prompt injection vectors, runtime data state.
>
> **Constraints driving the recommendations** (per operator, 2026-04-20):
> - **No new paid tiers.** Everything fixable must be free-tier. Cloudflare
>   Tunnel free, Tailscale free, Vercel hobby, Supabase free, Groq free.
> - **No silent risk widening.** Every change touches surface in the codebase
>   gets called out and approved by the operator before execution.
> - **Don't break VS Code.** Don't touch `.github/copilot-instructions.md` or
>   any IDE-config file. New docs follow same append-only convention so both
>   agents (Cursor + Copilot) can consume them as ground truth.
> - **No rushing.** Surgical changes only. Read the file first, make the change
>   small, run typecheck after, commit with a clear message.

---

## Severity Scale

- **CRITICAL** — wallet keys, signing, or money at direct risk; fix today.
- **HIGH** — auth bypass, key exposure on multi-tenant runtime, missing controls
  the docs claim are present; fix this week.
- **MEDIUM** — defense-in-depth gap, footgun-shaped code, easily-flipped
  dangerous defaults; fix this month.
- **LOW** — operational hygiene; fix when convenient.
- **INFO** — observation only, no action required.

---

## Section A — Section A · Confirmed Findings as of 2026-04-20

### A1 · CRITICAL — Wallet private keys present in Vercel env

- **What.** `TRADING_WALLET_PRIVATE_KEY` (and likely `FUNDING_WALLET_PRIVATE_KEY`)
  is configured as a Vercel environment variable on the
  `trip-trader-ops-console-wa2c` project, across one or more of
  Development/Preview/Production scopes.
- **Why it matters.** Vercel is a multi-tenant serverless runtime. Every
  serverless function in the project can read process.env on cold start. This
  violates the documented "wallet keys exist ONLY on the primary machine"
  invariant (`docs/architecture/cross-machine.md` line 80–81;
  `HEADLESS-IDENTITY.md` line 106–109; `deployment-architecture.md` line 107).
- **Evidence.** Vercel env list captured during 2026-04-20 onboarding session.
  Compare with `.env.local` on PRIMARY which legitimately holds the same vars
  (verified by name-only inspection; values not exposed).
- **Blast radius.** Anyone who obtains the value can sign and submit Solana
  transactions from the trading wallet. The mitigation is that the trading
  wallet is intentionally small balance — but "small" still means money.
- **Fix (operator decision required).**
  1. Delete `TRADING_WALLET_PRIVATE_KEY` from Vercel in **all** three scopes.
  2. Delete `FUNDING_WALLET_PRIVATE_KEY` from Vercel in **all** three scopes.
  3. Rotate both wallets on-chain: generate new keypairs, sweep balances from
     old → new wallets. Operator signs the sweep tx from PRIMARY.
  4. Update `.env.local` on PRIMARY with the new private keys.
  5. Leave the public `TRADING_WALLET_ADDRESS` and `FUNDING_WALLET_ADDRESS` in
     Vercel — those are not secrets, the UI uses them to read balances.
- **Verification after fix.** From a Vercel preview build, `process.env`
  inspection should return `undefined` for both private-key vars. (Cannot be
  done from prod without redeploy.)
- **Status.** OPEN — pending operator approval.

### A2 · HIGH — `requireAuth()` falls back to client-bundled PIN

- **What.** `apps/ops-console/lib/api-auth.ts:13` reads
  `SITE_PIN ?? NEXT_PUBLIC_SITE_PIN ?? ''`. If the server-side `SITE_PIN` env
  isn't set, auth silently uses `NEXT_PUBLIC_SITE_PIN`, which is inlined into
  the JavaScript bundle Vercel ships to every browser.
- **Why it matters.** A leak of the client bundle = a leak of the server auth
  token. Defense-in-depth is broken at the boundary by the implementation
  itself. There is no scenario where this fallback is desirable.
- **Evidence.**
  ```
  apps/ops-console/lib/api-auth.ts
   12 │ const SITE_PIN =
   13 │   process.env.SITE_PIN ?? process.env.NEXT_PUBLIC_SITE_PIN ?? '';
  ```
- **Fix.** Drop the `?? process.env.NEXT_PUBLIC_SITE_PIN` clause. If
  `SITE_PIN` is missing in production, fail closed (return 500 from auth) —
  see A3.
- **Status.** OPEN.

### A3 · HIGH — `requireAuth()` disables auth entirely on missing PIN

- **What.** `apps/ops-console/lib/api-auth.ts:17` returns `null` (= auth pass)
  when no PIN is configured.
- **Evidence.**
  ```
  apps/ops-console/lib/api-auth.ts:15-18
   15 │ export function requireAuth(req: Request): NextResponse | null {
   16 │   // No PIN configured → allow through (local dev without PIN)
   17 │   if (!SITE_PIN) return null;
  ```
- **Why it matters.** If env loading fails silently in production (which
  happens — Vercel build vs runtime, region-specific cold starts, env scope
  mismatches), the entire mutation API surface is unauthenticated. This is the
  highest-impact failure mode in the codebase: a single missing env flips the
  entire write surface to public.
- **Fix.** Distinguish dev-mode (allow) from prod-mode (fail closed):
  ```
  if (!SITE_PIN) {
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'auth not configured (SITE_PIN missing)' },
        { status: 500 }
      );
    }
    return null; // local dev convenience
  }
  ```
- **Status.** OPEN.

### A4 · MEDIUM — PIN gate is client-side only (`SitePinGate.tsx`)

- **What.** `apps/ops-console/components/SitePinGate.tsx:63` compares the user's
  typed PIN against `NEXT_PUBLIC_SITE_PIN` *in the browser*, then sets
  `sessionStorage.setItem('ktr_site_unlocked', 'true')`.
- **Evidence.** PIN is in the JS bundle (NEXT_PUBLIC_*). Devtools bypass is
  trivial: `sessionStorage.setItem('ktr_site_unlocked','true')` then reload.
- **Why it matters.** This is currently the *only* gate to access the UI on
  Vercel. It's a speed bump, not a control. Combined with A1 (wallet keys in
  Vercel env), the path is: bypass PIN → access UI → discover what server-side
  endpoints lack auth → call them. The dollar-cost depends on which other
  routes lack auth (see A5).
- **Fix options (in order of operator-effort):**
  1. **Easiest:** enable Vercel's built-in Password Protection on the project
     (Vercel dashboard → Project → Settings → Deployment Protection). Free on
     hobby. Replaces this client-side gate at the edge.
  2. **Better:** add a `/api/auth/login` route that compares submitted PIN
     against server-only `SITE_PIN` (constant-time), then sets an `HttpOnly`
     `Secure` `SameSite=Strict` cookie. SitePinGate calls this endpoint instead
     of comparing client-side. Server-only PIN — cannot be extracted from
     bundle.
  3. **Defense-in-depth:** put the whole app behind Cloudflare Access (free)
     in front of Vercel. Email-based magic link, no PIN at all.
- **Recommendation.** Option 1 today (5 minutes), then option 2 over a calm
  weekend (~3 hours of work).
- **Status.** OPEN.

### A5 · HIGH — Mutation routes other than `/api/settings` and `/api/rules POST`
need auth audit

- **What.** During this read-pass I confirmed `requireAuth()` is wired into
  `/api/settings PATCH` and `/api/rules POST`. I did **not** verify
  `/api/rules PATCH/DELETE`, `/api/agent/chat PUT` (provider hot-swap),
  `/api/wallet/transfer`, or other write endpoints.
- **Why it matters.** `STACK.md §17` (operator's audit notes) flags
  `/api/rules POST` as missing auth — that's stale (it's now wired). But the
  same doc historically listed multiple unauthed mutation routes. Unknown how
  many remain.
- **Evidence.** Only sampled two routes this session. Need a sweep:
  `Grep "export async function (POST|PUT|PATCH|DELETE)"` across
  `apps/ops-console/app/api/**/route.ts`, then verify each calls
  `requireAuth(req)` early.
- **Fix.** Inventory pass + add `requireAuth` to any unprotected mutation
  route. The pattern is established in `/api/settings/route.ts` — copy it.
- **Status.** OPEN — not yet inventoried.

### A6 · MEDIUM — MCP server auto-pulls `@latest` (supply-chain risk)

- **What.** `~/.cursor/mcp.json` runs
  `npx -y @supabase/mcp-server-supabase@latest` on every Cursor start. NPM
  `@latest` resolves to whatever the registry returns at that moment.
- **Why it matters.** Hostile takeover of the package or registry compromise
  → arbitrary code execution inside Cursor's process with read access to your
  Supabase PAT.
- **Mitigation already in place.** The PAT is scoped to a single project
  (`--project-ref=owvycwaiyimmpxxebeci`) and has `--read-only` enforced server-
  side by the MCP. So the blast radius is "read-only access to one project."
- **Fix.** Pin the version. Replace `@latest` with a known-good version (e.g.
  `@0.4.5` — check `npm view @supabase/mcp-server-supabase versions` for
  current). Re-evaluate quarterly.
- **Status.** OPEN.

### A7 · MEDIUM — Supabase PAT in plaintext in `~/.cursor/mcp.json`

- **What.** PAT `sbp_…` is stored as a plain string in the operator's
  `mcp.json`. Anyone with read access to the operator's user folder can read
  it.
- **Mitigation in place.** PAT is read-only and project-scoped (per A6).
  Single-user OS account. Folder is in user profile, not world-readable.
- **Fix path (when GitHub auth comes back).** Rotate the PAT after the
  GitHub/account workflow stabilizes. Consider whether Supabase will offer a
  read-only-token type (currently PATs are account-scoped); if not, this is
  acceptable for a single-operator dev box.
- **Status.** OPEN — accepted risk for now, schedule quarterly rotation.

### A8 · MEDIUM — `agent-gateway` has `CORS_ORIGIN=*` default

- **What.** `services/agent-gateway/src/index.ts:44-47`:
  ```
  app.use(cors({
    origin: process.env.CORS_ORIGIN ?? '*',
    methods: ['GET', 'POST'],
  }));
  ```
- **Why it matters.** Today the gateway only listens on LAN IP
  192.168.100.150 so a wildcard CORS is mostly theoretical. *If* the gateway
  ever gets exposed via a tunnel (recommended in operator paper §6), wildcard
  CORS means any malicious page in the operator's browser can call it (auth
  is still required, but CSRF-ish attacks become easier).
- **Fix.** Set `CORS_ORIGIN` explicitly on TEO's `.env`:
  ```
  CORS_ORIGIN=http://localhost:3100,https://<vercel-prod-domain>
  ```
  Multi-origin requires either a comma-split list in the gateway code, or a
  function-based `origin` callback. Small code change in `index.ts:44-47`.
- **Status.** OPEN.

### A9 · MEDIUM — `agent-gateway` is configured to use Groq cloud, not Ollama

- **What.** `GET /api/health` returned `"provider":"groq", "ollama":null` on
  2026-04-20. The architecture docs treat Ollama as the primary inference
  source on TEO. In reality TEO is reaching out to Groq for every System/
  Project agent request.
- **Why it matters from a *security* lens.** Three things:
  1. TEO now has external network dependency for AI — a sandboxed/airgapped
     mode is no longer available.
  2. Operator's natural-language commands to TEO ("check disk space", "show
     running processes") are sent to Groq's cloud servers as part of the
     prompt context. That's a privacy boundary the docs implicitly say doesn't
     exist.
  3. Loss of Groq quota or a provider outage takes the gateway down.
- **Why it matters from a *correctness* lens.** Doc-vs-reality drift —
  operators reading the docs will form a wrong mental model of where their
  prompts are going.
- **Fix.** This is a design decision, not a defect. Two options:
  1. Update docs to reflect "TEO uses Groq, with Ollama as fallback" — and
     verify the fallback actually exists in `services/agent-gateway/src/inference.ts`.
  2. Re-enable Ollama as primary; accept slower responses for stronger
     locality. (~30 minutes of `.env` edit + restart.)
- **Status.** OPEN — needs operator's call.

### A10 · MEDIUM — `NEXT_PUBLIC_HEADLESS_KEY` is in the client bundle by design

- **What.** The bearer key for the agent-gateway is shipped to every browser
  that loads the ops-console. By design — it's how the UI calls TEO from the
  client. But it means anyone who loads the UI (after PIN gate) can extract
  the key from the bundle and call TEO directly.
- **Why it matters.** Combined with A4 (PIN gate bypass) and A8 (wildcard
  CORS), an attacker who reaches the UI can drive TEO from outside the UI
  context.
- **Fix.** Proxy the gateway calls through the ops-console server (not the
  client). The browser calls `/api/teo/system` (server-side), which uses a
  *server-only* `HEADLESS_KEY` to call TEO. The bundle never sees the key.
  Same pattern as `/api/agent/chat` does today for the cloud providers.
  ~2 hours of refactor in `apps/ops-console/components/AgentChat.tsx`
  + new route `apps/ops-console/app/api/teo/[...path]/route.ts`.
- **Status.** OPEN.

### A11 · HIGH — Live `bot_settings` is a single-flip from real-money trading

- **What.** Verified via Supabase MCP this session:
  ```
  execution_mode = "autopilot"
  network        = "mainnet"
  dry_run        = true
  stop_loss_pct      = 0
  take_profit_pct    = 0
  trailing_stop_pct  = 0
  ```
- **Why it matters.** The bot is *armed* for mainnet autopilot. Only `dry_run`
  is between the rule engine and live execution. And every percentage-based
  risk control is zero — meaning if `dry_run` flips, there are no automatic
  brackets either. Whether the engine treats `0` as "disabled" or "0 % loss
  triggers immediately" is implementation-specific and worth verifying in
  `apps/ops-console/lib/ruleEvaluator.ts` and `services/trading-bot/src/rules/engine.ts`.
- **Fix path (operator decision).**
  1. **Right now (zero code):** flip `execution_mode` to `observe` until the
     audit is finished. Removes the "single flip" risk in one Supabase update.
  2. **Soon:** set sensible non-zero defaults for the three percentages
     (e.g., 5 % stop, 10 % take, 3 % trailing) so a `dry_run` flip can't
     trade unbracketed.
  3. **Eventually:** add a server-side guard that refuses to leave `dry_run`
     when `stop_loss_pct == 0` AND `execution_mode == 'autopilot'`. This is
     the SETTINGS_PROPOSAL.md fix scoped to a single rule.
- **Status.** OPEN — operator should decide whether to flip mode tonight.

### A12 · MEDIUM — Deny-first permission engine is documented but not implemented

- **What.** `SOUL.md §Core Principles` and `docs/skills/12-agent-governance.md`
  describe a `permission_policies` + `permission_audit` system that gates all
  agent tool calls. Live Supabase: neither table exists.
- **Why it matters.** Today, agent tool calls go through whatever code-level
  guards each route author wrote. There is no centralized policy engine. The
  docs imply there is.
- **Fix.** Either (a) build it (multi-day effort, defer until after the wallet
  + auth fixes), or (b) update the docs to say "planned, not implemented." I
  recommend (b) for now to remove the false comfort.
- **Status.** OPEN — documentation correction is a low-effort first step.

### A13 · LOW — `/api/wallet/balances`, `/api/chart/stream` are unauthenticated GETs

- **What.** GET endpoints that expose wallet addresses, balances, and a live
  candle stream are not behind `requireAuth`.
- **Why it matters.** Low-impact (read-only, public-on-chain data anyway), but
  the SSE stream has no rate limit, so it's a cheap DoS vector if the URL
  becomes known.
- **Fix.** Add `requireAuth(req)` to both routes. If you want public balances
  on a portfolio page later, opt-in then. Default: closed.
- **Status.** OPEN.

### A14 · LOW — `/api/webhook/helius` is configured on Helius but no route handler exists

- **What.** Per `STACK.md §17`, Helius is configured to webhook to a route
  the codebase doesn't implement.
- **Why it matters.** Silent 404s. No security impact directly; operational/
  observability gap.
- **Fix.** Either implement the route (validate Helius signature header,
  process event) or unsubscribe in Helius dashboard.
- **Status.** OPEN.

### A15 · LOW — Trading bot has no observable health endpoint

- **What.** `services/trading-bot/src/index.ts` doesn't expose HTTP. There's
  no out-of-band way to ask "is the bot alive and processing trades?" except
  reading logs.
- **Why it matters.** Operator can't tell from the UI whether the bot is
  healthy or hung. Combined with A11 (autopilot armed), this is a "did the
  bot stop processing my stop-loss?" risk.
- **Fix.** Add a small heartbeat: bot writes `bot_heartbeat (last_seen,
  candles_processed_1m, rules_evaluated_1m)` to Supabase every 10 seconds.
  UI reads it and shows red-yellow-green dot. ~1 hour of work, no risk to
  hot path (heartbeat is async fire-and-forget).
- **Status.** OPEN.

### A16 · INFO — Trading bot uses port 39741 as singleton mutex

- **What.** `services/trading-bot/src/index.ts:14-31` binds 39741/TCP on
  127.0.0.1 to prevent duplicate bot instances. Reasonable design.
- **Why it matters.** Just for awareness — if you ever see "EADDRINUSE 39741"
  it means the bot is already running (or a previous crash didn't release).
  Not a vuln.
- **Status.** Documented for future debugging.

### A17 · INFO — Agent-gateway has built-in rate limiting (30 req/min per IP)

- **What.** `services/agent-gateway/src/index.ts:74-89` implements an
  in-memory sliding-window rate limit, 30 req/min per remote IP, applied to
  `/api/system` and `/api/project`.
- **Why it matters.** Good. Already in place. Resets on gateway restart (in-
  memory map). Not a finding, just confirming.
- **Status.** Documented for future security review.

### A18 · INFO — Constant-time auth comparison in agent-gateway

- **What.** `services/agent-gateway/src/index.ts:51-67` uses
  `crypto.timingSafeEqual` for the bearer key check. Correct.
- **Status.** Documented as a positive baseline.

---

## Section B · Recommended Triage Order (operator-friendly)

In the spirit of "stay free, no rushing, fix the foundation first":

| Step | Finding | Effort | Risk of breakage | Free-tier? |
|------|---------|--------|------------------|------------|
| 1 | A11 — Flip `execution_mode` to `observe` in Supabase | 1 minute | none (just stops auto-execution) | yes |
| 2 | A1 — Remove wallet privkeys from Vercel | 5 minutes | none (UI uses public addrs only) | yes |
| 3 | A1 (cont'd) — Rotate both wallets on-chain | 15 minutes | none on prod path | yes (small SOL gas) |
| 4 | A4 — Enable Vercel Password Protection (free hobby feature) | 5 minutes via Vercel dashboard | none | yes |
| 5 | A2 + A3 — Patch `requireAuth()` to fail-closed in prod | ~30 minutes code + typecheck | low (only changes auth-not-configured branch) | yes |
| 6 | A6 — Pin MCP version in `~/.cursor/mcp.json` | 2 minutes | none | yes |
| 7 | A5 — Inventory all mutation routes for `requireAuth` | ~1 hour | none (read-only audit) | yes |
| 8 | A5 — Add `requireAuth` to any unprotected mutation route | ~1 hour | low (auth pattern is established) | yes |
| 9 | A8 — Set explicit `CORS_ORIGIN` on TEO gateway | ~15 minutes | none | yes |
| 10 | A12 — Mark deny-first engine as "planned, not implemented" in docs | 10 minutes | none | yes |
| 11 | A15 — Add bot heartbeat | ~1 hour | none (async fire-and-forget) | yes |
| 12 | A13 — Add auth to `/api/wallet/balances`, `/api/chart/stream` | ~30 minutes | low | yes |
| 13 | A10 — Server-proxy TEO gateway calls (remove `NEXT_PUBLIC_HEADLESS_KEY` from bundle) | ~2 hours | medium (refactor of AgentChat headless mode) | yes |
| 14 | A4 (option 2) — Server-only PIN with HttpOnly cookie | ~3 hours | medium (changes auth flow UX) | yes |
| 15 | A14 — Implement or unsubscribe Helius webhook | ~1 hour | none | yes |

**Steps 1–4 are zero-code and reduce real risk by ~80 %.** Operator can do them
this evening without me touching the codebase.

**Steps 5–11 are surgical code changes** with clear scope. Each gets its own
focused commit, typecheck, and brief.

**Steps 13–14 are larger refactors** to be scheduled deliberately.

Nothing in this list requires a paid tier upgrade.

---

## Section C · Things I Will NOT Do Without Operator Approval

- Touch any wallet-related env or .env file value
- Modify Vercel environment variables of any kind
- Change `bot_settings` table values
- Edit `.github/copilot-instructions.md`, `AGENTS.md`, `SOUL.md` (operator + VS Code Copilot doctrine)
- Push to git remote
- Modify the trading-bot hot path (`services/trading-bot/src/{ingest,market,rules,execution}/`)
- Change Supabase schema or RLS policies
- Add or remove dependencies in any `package.json`

If a fix in this document needs any of the above, I will surface it and ask
before acting.

---

## Section D · Methodology Notes

- All findings cite either a file:line, a Supabase row, or a live HTTP response captured in this session.
- "Confirmed" = I read the relevant code/data this session.
- "Stale per docs" findings (where doc claims one thing, code shows another) are flagged as such.
- Vercel env list comes from a previous session (2026-04-20 morning). Re-confirm before acting on A1.
- TypeScript build state at time of audit: **clean** on all three packages (verified by `tsc --noEmit` 2026-04-20).

---

## Version

| Field | Value |
|---|---|
| Doc version | 1.0.0 |
| Created | 2026-04-20 |
| Author | Claude Opus 4.7 (via Cursor) |
| Operator | I.o. |
| Scope | KnighTrader monorepo as-of commit at HEAD on 2026-04-20 |
| Next review | After steps 1–4 are executed |
