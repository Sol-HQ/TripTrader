# Jupiter API keys — KNIGHT1 + KNIGHT2

Canonical reference for how Jupiter API keys are named, where they live,
and which code paths are allowed to use them.

**Last updated:** 2026-04-20  
**Related modules:**
`apps/ops-console/lib/jupiter/keys.ts` •
`services/trading-bot/src/rate-limits/dual-bucket.ts` •
`services/trading-bot/src/market/price-poller.ts`

---

## Naming convention (non-negotiable)

| Label | Env var (canonical) | Back-compat alias | Role | Dev-portal label |
|-------|---------------------|-------------------|------|------------------|
| `KNIGHT1` | `JUPITER_KNIGHT1_API_KEY` | `JUPITER_API_KEY` | trade + data fallback | `KNIGHT1 / trade` |
| `KNIGHT2` | `JUPITER_KNIGHT2_API_KEY` | `JUPITER_DATA_API_KEY` | **DATA ONLY** — never transactions | `KNIGHT2 / data only` |

Org IDs (not secrets, safe to surface in UI):
`JUPITER_KNIGHT1_ORG_ID`, `JUPITER_KNIGHT2_ORG_ID`.

> **Rule:** both keys keep these names end-to-end — in env files, code,
> docs, logs, UI labels, and the Jupiter developer portal. Rename in one
> place, rename everywhere.

---

## Why two keys

One Jupiter free-tier key = 1 RPS. Adding a second independent free key
and alternating between them at a 500ms offset gives **~2 Hz effective
data polling** while keeping each key safely under its own bucket. This
matters for:

- Chart stream freshness (price alerts don't feel laggy).
- Price confirmation immediately before trade execution.
- Multi-token price panels refreshing on a deadline.

Swap quota on KNIGHT1 is **not** eaten by data reads anymore, because
data reads prefer KNIGHT2.

---

## Integration map — which key goes where

### DATA surface (KNIGHT2 preferred, KNIGHT1 fallback)

| Call site | Endpoint | Resolver call |
|-----------|----------|----------------|
| `app/api/chart/stream/route.ts` | `price/v3` SSE | alternates KNIGHT1/KNIGHT2 per tick |
| `app/api/chart/spot/route.ts` | `price/v3` one-shot | `jupiterAuthHeaders({ purpose: 'data' })` |
| `app/api/tokens/resolve/route.ts` | `lite-api tokens/v2/search` | `jupiterAuthHeaders({ purpose: 'data' })` |
| `app/api/agent/chat/route.ts` `get_prices` | `price/v2` | `jupiterAuthHeaders({ purpose: 'data' })` |
| `services/trading-bot/.../price-poller.ts` | `price/v3` polling | dual-bucket `acquire()` alternates KNIGHT1/KNIGHT2 |

### TRANSACTION surface (KNIGHT1 ONLY)

| Call site | Endpoint | Resolver call |
|-----------|----------|----------------|
| `app/api/jupiter/quote/route.ts` | `swap/v2/order` (quote-only) | `jupiterAuthHeaders({ purpose: 'transaction' })` |
| `app/api/trade/execute/route.ts` (order) | `swap/v2/order` (w/ taker) | `jupiterAuthHeaders({ purpose: 'transaction' })` |
| `app/api/trade/execute/route.ts` (execute) | `swap/v2/execute` | `jupiterAuthHeaders({ purpose: 'transaction' })` |

> The resolver **throws** if any caller passes `purpose: 'transaction'`
> together with `prefer: 'KNIGHT2'`. This is a programmer-error guard —
> it fails loudly in dev/CI rather than silently signing a tx under the
> data key.

---

## Staggered poller — how the 2 Hz rate works

```
time →   0ms    500ms   1000ms   1500ms   2000ms
KNIGHT1  ✓              ✓                 ✓       (1 req/s)
KNIGHT2          ✓                ✓                (1 req/s)
combined ✓      ✓       ✓        ✓        ✓       (2 req/s)
```

- Each key stays at 1 req/s, safely inside the free-tier bucket.
- The combined emit to the chart stream is 2 Hz.
- If only one key is configured, the cadence collapses to 1 Hz
  automatically (no misfires, no stuck ticks).

### In the ops-console SSE route

`alternateDataLabel(tickCounter)` returns `KNIGHT1` on even ticks,
`KNIGHT2` on odd ticks. When both keys are configured, the interval
runs at 500 ms; otherwise it falls back to 1 s (single key) or 5 s
(no keys).

### In the trading-bot price-poller

`DualBucketLimiter.acquire()` alternates the bucket choice. The poller
runs two `setInterval`s — one on the nominal cadence, one offset by
half the period — and both drain the same alternating bucket.

---

## Environment placement

| Host | KNIGHT1 | KNIGHT2 | Notes |
|------|---------|---------|-------|
| **TEO** | ✅ required | ✅ required | Full trader — both keys present, both buckets active. |
| **Vercel** (read-only mirror) | ❌ omit | ✅ allowed | Read-only can still show live prices via KNIGHT2. Never put a trading key on Vercel. |
| **Laptop dev** | optional | optional | Leave blank for keyless dev; attach KNIGHT2 if you want realistic polling. |

---

## Rotation playbook

1. Log in to the Jupiter developer portal. Create a new key labeled
   `KNIGHT1-YYYYMMDD` (or `KNIGHT2-YYYYMMDD`). Record the org ID.
2. Update `.env.local` on TEO (and Vercel for KNIGHT2) with the new
   value. Keep the old key live until step 4.
3. Restart the ops-console and trading-bot services on TEO so the new
   value is read. The Settings panel should show both keys as
   `configured ✓` with the correct role.
4. Wait for in-flight requests to drain (usually <30 s). Revoke the
   old key in the portal.
5. If rotating KNIGHT1, verify an end-to-end paper trade before the
   next live trade window.

---

## Security notes

- Both keys are **server-side only** — never prefixed `NEXT_PUBLIC_`.
- The Settings panel diagnostic endpoint (`GET /api/jupiter/keys`)
  returns only the label + `configured` bool + org ID. It never
  returns the raw key value.
- Application logs never include the key value — the header is
  assembled inside `jupiterAuthHeaders()` and never printed.
- The signing guard (`lib/signing-guard.ts`) is the primary defense
  against any transaction attempt on a read-only host. The Jupiter key
  resolver is a secondary defense that keeps KNIGHT2 specifically away
  from transaction code paths even on a misconfigured box.

---

## Adding a third key (future)

If a paid tier ever adds a third key, follow this pattern:

1. Add `KNIGHT3` to the `JupiterKeyLabel` union in `lib/jupiter/keys.ts`.
2. Decide its role: is it trade-capable or data-only? Set `canTransact`
   accordingly in `getJupiterKeys()`.
3. Extend `alternateDataLabel()` to include the new key in the rotation
   if it's data-capable.
4. Update the dual-bucket limiter to a multi-bucket limiter (or spin up
   a second `DualBucketLimiter` instance and pair-pick).
5. Amend this document and `.env.example`.

Do not inline-fetch a fourth/fifth key from user input — all keys must
be declared at the type level so the transaction guard stays sound.
