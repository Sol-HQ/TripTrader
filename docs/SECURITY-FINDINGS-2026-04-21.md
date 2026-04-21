# SECURITY-FINDINGS — 2026-04-21

> **Append-only.** Complements [`SECURITY-FINDINGS-2026-04-20.md`](./SECURITY-FINDINGS-2026-04-20.md).
> New findings and resolutions for this date live here; the prior file stays intact as history.
>
> **Scope of this audit.** End-to-end read-only sweep of the repo on
> `f:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack`
> at commit `236240b` (Session 10). Covered: secret exposure, every
> `apps/ops-console/app/api/**/route.ts` route's auth posture, signing
> guardrails, Jupiter KNIGHT1/KNIGHT2 policy compliance, TEO / agent-gateway,
> Supabase service-role boundaries, CORS, rate limits, direct deps, git
> hygiene, PIN gate fail-closed behavior.
>
> **Constraints unchanged from 2026-04-20:** no new paid tiers, no silent
> risk widening, surgical changes only, append-only docs.

---

## Severity Scale (same as prior file)

- **CRITICAL** — wallet/signing/money at direct risk; fix today.
- **HIGH** — auth bypass / admin-client read exposure; fix this week.
- **MEDIUM** — defense-in-depth gap; fix this month.
- **LOW** — operational hygiene; fix when convenient.
- **INFO** — observation only.

---

## Section C — New findings (2026-04-21)

> Numbered F1–F43 as returned by the read-only scanner agent; the lettering
> preserves traceability to the raw scan log. Findings that exactly restate
> something from 2026-04-20 are marked "↔ A<id>" and only summarized.

### C.1 Secret exposure / bundle hygiene

- **F1 (INFO)** — `.gitignore:5-8` covers `.env`, `.env.local`, `.env.*.local`.
  `git ls-files` shows no tracked env files. No action.
- **F2 (LOW)** — `.gitignore` has no `*.pem` / `*.key` / `wallet*.json`
  patterns. Defense-in-depth: add those lines.
- **F3 (INFO)** — `apps/ops-console/lib/supabase-admin.ts:3-6` uses env var
  `SUPABASE_SERVICE_KEY` instead of the Supabase-docs-standard
  `SUPABASE_SERVICE_ROLE_KEY`. Document clearly or migrate the name.
- **F4 (MEDIUM)** — `components/AgentChat.tsx:123-124,906-923`.
  `NEXT_PUBLIC_HEADLESS_URL`/`NEXT_PUBLIC_HEADLESS_KEY` are no longer in the
  hot path (proxy-only), but the UI still persists `ktr_headless_key` in
  `localStorage` if the operator pastes a key. Remove the field or store
  only a "configured" boolean. ↔ partially A10.
- **F5 (MEDIUM)** — `components/SitePinGate.tsx` still compares PIN client-side
  against `NEXT_PUBLIC_SITE_PIN`. ↔ A4 (unchanged). Deferred to Rail 0.F
  (Cloudflare Access) and/or cookie-based gate.
- **F6 (HIGH — operational)** — `lib/auth-headers.ts:5-9` sends
  `Authorization: Bearer NEXT_PUBLIC_SITE_PIN`. Server validates against
  server-only `SITE_PIN`, but in practice operators set both to the same
  value so the effective API secret ships in the JS bundle. Remediation:
  server-side PIN verify + HttpOnly cookie. Tracked with F5.
- **F7 (INFO)** — No obvious `sk-…`, `gsk_…`, PEM blocks, or JWT blobs in
  tracked scripts. No action.

### C.2 API route auth — `apps/ops-console/app/api/**/route.ts`

The worst-impact issues in this pass. Five routes were using
`supabaseAdmin` or burning Jupiter transaction quota with **no `requireAuth`**.

- **F8 (CRITICAL) — RESOLVED 2026-04-21** — `api/positions/route.ts:4-22`.
  `GET` called `supabaseAdmin` with no auth. **Fix:** `requireAuth(req)` added;
  client call site in `app/page.tsx:528` updated to send `authHeaders()`.
- **F9 (CRITICAL) — RESOLVED 2026-04-21** — `api/settings/route.ts:5-12`.
  `GET` leaked `bot_settings` (execution mode, dry-run, risk params) to
  unauthenticated callers. **Fix:** `requireAuth(req)` added; client call
  site in `app/page.tsx:512` updated.
- **F10 (HIGH) — RESOLVED 2026-04-21** — `api/watchlist/route.ts:34-47`.
  `GET` read the watchlist via service role with no auth (doc header said
  "public within SitePin gate" which the API does not enforce). **Fix:**
  `requireAuth(req)` added; client call sites in `app/page.tsx:393` and
  `:502` updated; route doc header rewritten.
- **F11 (HIGH) — RESOLVED 2026-04-21** — `api/jupiter/quote/route.ts`.
  Unauthenticated GET was invoking `https://api.jup.ag/swap/v2/order` with
  KNIGHT1 credentials on every call. **Fix:** `requireAuth(req)` added;
  client call site in `components/JupiterTerminal.tsx:358` updated to
  include `authHeaders()`.
- **F12 (MEDIUM) — RESOLVED 2026-04-21** — `api/chart/spot/route.ts`.
  Unauthenticated GET burned KNIGHT2 (data) quota. **Fix:** `requireAuth(req)`
  added; client call site in `lib/ruleEvaluator.ts:684` updated.
- **F13 (MEDIUM — DEFERRED)** — `api/chart/stream/route.ts`. SSE endpoint has
  no auth. **Cannot** take `Authorization` header because `EventSource` can't
  send custom headers. Needs either a query-param token or a cookie-based
  session. Tracked alongside F5/F6 for the cookie migration.
- **F14 (LOW) — RESOLVED 2026-04-21** — `api/token/info/route.ts`.
  Unauthenticated proxy to DexScreener (third-party public data but burned
  server time). **Fix:** `requireAuth(req)` added; client call sites in
  `app/page.tsx:117,130` updated.
- **F15 (INFO — positive)** — signing routes (`trade/execute`, `wallet/send`,
  `wallet/transfer`) correctly combine `requireAuth` + `assertCanSign`.
- **F16 (INFO — positive)** — no route inspects `body.pin` / `body.key`; TEO
  proxy injects bearer server-side from `getTeoConfig()`.

### C.3 Signing-path guardrails

- **F17 (INFO — positive)** — `lib/signing-guard.ts:30-38` returns **503**
  when `process.env.VERCEL` or `VERCEL_ENV` is set. Signing can only occur
  on TEO/PRIMARY.
- **F18 (INFO — positive)** — `lib/wallet-manager.ts` is never imported
  from `'use client'` components. Private keys stay server-only.
- **F19 (INFO)** — `api/trade/execute/route.ts:129-135` allows keyless
  fallback when KNIGHT1 is missing. Not a signing bypass; affects quota
  only. Optional future tightening: fail closed for execute if KNIGHT1
  not configured on production hosts.

### C.4 Jupiter KNIGHT1 / KNIGHT2 policy

- **F20/F21 (INFO — positive)** — `/api/trade/execute` and `/api/jupiter/quote`
  both use `jupiterAuthHeaders({ purpose: 'transaction' })`. Policy intact.
- **F22 (MEDIUM)** — `services/trading-bot/src/market/price-poller.ts:38-43`
  reads `JUPITER_API_KEY` / `JUPITER_DATA_API_KEY` env vars directly
  instead of going through `lib/jupiter/keys.ts`. Drift. Remediation is a
  small refactor to import `resolveJupiterKey`/`jupiterAuthHeaders` from a
  shared package once the workspaces are restructured. Track as tech debt,
  do not patch in-place (trading-bot is a separate TS project).
- **F23 (INFO)** — trading-bot sets `x-api-key` when present, else keyless.
  Same intent as ops-console helper, different implementation. Unify later.

### C.5 TEO / agent-gateway

- **F24 (INFO — positive)** — `/api/system`, `/api/project`, `/api/tool`
  all `authenticate` with timing-safe bearer. ↔ A17/A18.
- **F25 (INFO — positive)** — 30 req/min per `req.ip` rate limit on
  authenticated routes.
- **F26 (MEDIUM) — RESOLVED 2026-04-21** — `GET /api/health` and
  `POST /api/warm` were unauthenticated. Warm triggers Ollama model load
  (expensive). **Fix:** `/api/warm` moved behind the same `authenticate`
  middleware. `/api/health` intentionally stays public so uptime monitors
  can hit it, but it now exposes only status/provider/model metadata
  (no secrets).
- **F27 (MEDIUM)** — `services/agent-gateway/src/index.ts:53-56` still has
  `CORS_ORIGIN` defaulting to `*`. ↔ A8. Lock down when the gateway is
  Tailscale-exposed (Rail 0.E) or tunnel-exposed (Rail 0.F).
- **F28 (INFO — positive)** — `BLOCKED_PATTERNS` / `BLOCKED_FILE_PATTERNS`
  in `agents/system-agent.ts` gate dangerous commands and sensitive paths.
- **F29 (INFO — positive)** — ops-console TEO proxies all `requireAuth`
  and inject the TEO bearer server-side.
- **F30 (INFO)** — `lib/teo-config.ts:37-50` prefers server-only
  `HEADLESS_KEY`; the `NEXT_PUBLIC_HEADLESS_KEY` fallback is still a
  public env var when configured. Remove once Rail 0.G is complete.

### C.6 Supabase client exposure

- **F31 (INFO — positive)** — `supabaseAdmin` appears only in server-side
  API routes (no imports from `components/`).
- **F32 (INFO)** — `lib/supabase.ts` uses the anon key for client reads.
  Posture depends on RLS, which is configured (16 `rls_enabled_no_policy`
  INFO advisors are expected — those tables are service-role-only by design).
- **F33 (CRITICAL) — RESOLVED 2026-04-21** — duplicate of F8/F9/F10; fixed
  by the same auth additions.

### C.7 CORS / origin checks

- **F34 (INFO)** — No Next.js `middleware.ts` under `apps/ops-console`.
  Per-route auth is the boundary. With F8–F11 closed that boundary is
  now real. Edge-level origin lock is still recommended when Vercel goes
  public.

### C.8 Rate limiting / abuse

- **F35 (INFO)** — `api/alerts/push`: 30 pushes/minute/IP sliding window.
- **F36 (LOW)** — `api/tokens/resolve`: `requireAuth` present, cache OK,
  but no per-IP cap on distinct mints. Add light bucket if abused.
- **F37 (INFO)** — `api/agent/chat` uses in-process sliding-window
  provider limits; on serverless that's per-instance. Stronger abuse
  control = edge rate limit or shared store.
- **F38 (MEDIUM)** — SSE `api/chart/stream` has no auth + no IP cap.
  Tracked with F13.

### C.9 Dependencies

- **F39 (INFO)** — Direct deps: Next 15.5.15, React 19, `@solana/web3.js`,
  `@supabase/supabase-js ^2.49.0`, `openai ^6.34.0`. No automated CVE scan
  this session; run `pnpm audit` locally and enable Dependabot.

### C.10 Git hygiene

- **F40 (INFO)** — No tracked env/key files. Pre-commit hook for common
  secret patterns is optional.

### C.11 PIN gate (`lib/api-auth.ts`)

- **F41 (INFO — positive)** — empty `SITE_PIN` returns 503 on Vercel
  (production or when `VERCEL` / `VERCEL_ENV` is set). Local dev-only
  bypass. Fail-closed in production.
- **F42 (LOW)** — **Doc/code drift.** `.env.example:185,205` and
  `HANDOFF.md:491` mention `ALLOW_UNAUTHED_LOCAL=1` but `api-auth.ts` does
  **not** read that variable (the bypass is purely `NODE_ENV` + `VERCEL`).
  Remediation: either implement the env check or strip the stale doc.
  Note: Rail 0.G will revisit the whole PIN story.
- **F43 (INFO — positive)** — no `NEXT_PUBLIC_SITE_PIN` fallback in
  server-side auth. Comparison uses `timingSafeEqual` on UTF-8 buffers.

---

## Section D — Resolutions shipped 2026-04-21

Commit lands in the same session as this document. All fixes are additive
(`requireAuth(req)` added to five API routes + `/api/warm` on the gateway;
client call sites updated to forward the existing Bearer).

| ID | Route / file | Change |
|----|--------------|--------|
| F8  | `api/positions/route.ts`          | Added `requireAuth` + `authHeaders()` on caller. |
| F9  | `api/settings/route.ts` (GET)     | Added `requireAuth` + `authHeaders()` on caller. |
| F10 | `api/watchlist/route.ts` (GET)    | Added `requireAuth` + `authHeaders()` on 2 callers. Doc header corrected. |
| F11 | `api/jupiter/quote/route.ts`      | Added `requireAuth` + `authHeaders()` on `JupiterTerminal.tsx` caller. |
| F12 | `api/chart/spot/route.ts`         | Added `requireAuth` + `authHeaders()` on `ruleEvaluator.ts` caller. |
| F14 | `api/token/info/route.ts`         | Added `requireAuth` + `authHeaders()` on two `page.tsx` callers. |
| F26 | `services/agent-gateway/src/index.ts` | `/api/warm` moved behind `authenticate` middleware. |

**Session 12 additions (2026-04-21, same day):**

| ID  | Where                                | What changed |
|-----|--------------------------------------|--------------|
| F5  | `components/SitePinGate.tsx`         | Rewrote to verify PIN via `POST /api/auth/pin` server-side. No more client-side PIN compare. |
| F6  | `lib/api-auth.ts`                    | `requireAuth` now accepts `kt_auth` cookie so `NEXT_PUBLIC_SITE_PIN` is no longer required for API calls. Variable marked legacy in `.env.example`; Rail 0.G deletes remaining uses. |
| F13 | `api/chart/stream/route.ts`          | Added `requireAuth` — same-origin cookie flows through EventSource, so SSE now authenticates without a custom header. |
| F22 | `services/trading-bot/src/market/price-poller.ts` + new `src/jupiter-keys.ts` | Poller now calls `resolveDataKey(bucket)`; inline `JUPITER_API_KEY` read removed. KNIGHT2-for-transaction is a throw. |
| F27 | `services/agent-gateway/src/index.ts` | CORS default changed from `*` to localhost allowlist. Explicit `*` now logs a startup warning. |
| F38 | `api/auth/pin/route.ts` + `api/chart/stream/route.ts` | Server-side PIN verification (`timingSafeEqual`) with 10-attempts-per-60s-per-IP rate limit. SSE auth-gated via cookie closes the companion exposure. |
| F42 | `lib/api-auth.ts` + `.env.example`   | `ALLOW_UNAUTHED_LOCAL=1` now behaves as documented. Local dev without `SITE_PIN` and without the escape hatch returns 503 with a self-describing hint. |

**Breakage check:** Bearer path is preserved for backward compatibility
(`authHeaders()` keeps working). The only behavior delta is local dev
without `SITE_PIN` now requires explicit `ALLOW_UNAUTHED_LOCAL=1`. All
three workspaces (`ops-console`, `agent-gateway`, `trading-bot`) pass
`tsc --noEmit` with exit 0. ReadLints returns zero errors across all 12
touched / new files.

---

## Section E — Deferred / tech debt

| ID  | Severity | Why deferred |
|-----|----------|--------------|
| F2  | LOW      | Optional `.gitignore` hardening; zero evidence of leakage today. |
| F4  | MEDIUM   | Tied to Rail 0.G (remove `NEXT_PUBLIC_HEADLESS_*`). |
| ~~F5~~  | ~~MEDIUM~~   | **RESOLVED Session 12** — server-side verify + HttpOnly cookie. |
| ~~F6~~  | ~~HIGH-op~~  | **RESOLVED Session 12** — cookie path doesn't need `NEXT_PUBLIC_SITE_PIN`; variable marked legacy pending Rail 0.G removal. |
| ~~F13~~ | ~~MEDIUM~~   | **RESOLVED Session 12** — SSE authenticates via `kt_auth` cookie. |
| ~~F22~~ | ~~MEDIUM~~   | **RESOLVED Session 12** — policy mirror in `services/trading-bot/src/jupiter-keys.ts`; poller routed through it. |
| ~~F27~~ | ~~MEDIUM~~   | **RESOLVED Session 12** — CORS default tightened to localhost allowlist; explicit `*` logs a warning. |
| F30 | INFO     | Removes itself once Rail 0.G ships. |
| F36 | LOW      | Add only if abuse shows up in logs. |
| ~~F38~~ | ~~MEDIUM~~   | **RESOLVED Session 12** — server-side verify + per-IP rate limit + SSE gated. |
| F39 | INFO     | `pnpm audit` + Dependabot as a separate task. |
| ~~F42~~ | ~~LOW~~      | **RESOLVED Session 12** — `ALLOW_UNAUTHED_LOCAL` wired into `requireAuth`. |

---

## Section F — Reconciliation with 2026-04-20 findings

- **A2 / A3 / A4** — `api-auth` fail-closed in production: **confirmed today** (F41, F43).
  Client-side PIN gate (A4) **unchanged** (F5).
- **A8** — gateway CORS `*` **unchanged** (F27).
- **A10** — `NEXT_PUBLIC_HEADLESS_*` partially resolved (proxy is default);
  field still shows in UI (F4, F30).
- **A13** — unauthenticated reads: materially expanded this pass
  (F8–F14). Resolved for positions/settings/watchlist/spot/quote/info.
  Only `chart/stream` (F13) remains.
- **A17 / A18** — gateway rate limit + timing-safe bearer **confirmed** (F24, F25).

The remote Supabase security-advisors pass (run today) reports **0 WARN**,
**16 INFO** (expected `rls_enabled_no_policy` on service-role-only tables).
