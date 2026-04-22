# Token Integration Map

**Status:** Active (introduced 2026-04-20).
**Owners:** ops-console UI, agent-gateway consumers.

Every token the terminal can see, chart, alert on, trade, or discuss flows
through the unified registry in [`apps/ops-console/lib/tokens.ts`](../apps/ops-console/lib/tokens.ts).
This document describes the full data flow so that adding (or removing) a
token is a one-step operation — either an in-app Quick-Add or a seed edit —
and **every consumer sees it automatically**.

---

## 1. Two layers, one registry

| Layer | Source | Lifetime | Who writes to it |
|-------|--------|----------|------------------|
| **Seed** (`KNOWN_TOKENS`) | Hardcoded array in `lib/tokens.ts` (includes e.g. **BURNIE** so mobile / new profiles see the same pills without relying on watchlist fetch) | Compile time | Developer PR |
| **Runtime** (`_runtimeTokens`) | `registerRuntimeTokens(...)` call fed from the Supabase `watchlists` table + per-mint cache in `localStorage` (`kt.tokenMeta.<mint>`) | Page session | `app/page.tsx` after watchlist load / Quick-Add |

`getAllTokens()` returns `[...KNOWN_TOKENS, ...runtime]` with seeds winning on
mint collisions (so `SOL`/`USDC`/etc. metadata can never be stomped by a
watchlist row that only has a symbol).

The registry is observable: `useTokenRegistry()` is a React hook that
re-renders every subscriber when runtime tokens change. Pub/sub is the
same pattern used by `StickyNotes` and `clock-timers`.

---

## 2. The write path — adding a token

```
┌─────────────────┐    1. paste mint    ┌──────────────────────────┐
│  AddTokenForm   │ ─────────────────▶ │ POST /api/tokens/resolve │
│ (sidebar → + )  │                    │ Jupiter → DexScreener →  │
│                 │                    │ on-chain decimals fallback│
└─────────────────┘                    └──────────────┬───────────┘
         │                                            │ 2. resolved meta
         │                                            ▼
         │                          ┌─────────────────────────────┐
         │ 3. preview card          │  writeCachedMeta(mint,…)    │
         │    tier pick, click Add  │  localStorage kt.tokenMeta.*│
         │                          └─────────────────────────────┘
         ▼
┌─────────────────────────┐    4. POST    ┌─────────────────────┐
│  /api/watchlist (POST)  │ ────────────▶ │ Supabase watchlists │
│  validates + inserts    │               │  (token_mint unique)│
└─────────┬───────────────┘               └─────────────────────┘
          │ 5. onAdded(item)
          ▼
┌─────────────────────────┐
│  page.tsx reloads wl    │ ── setWatchlist([…, new])
└─────────┬───────────────┘
          │ 6. useEffect([watchlist])
          ▼
┌─────────────────────────┐
│ registerRuntimeTokens() │ ── emits to every subscriber
└─────────┬───────────────┘
          │
          ▼
  ┌───────────────┬───────────────┬──────────────┬──────────────┐
  │ Header pills  │ Autopilot     │ User Pilot   │ RuleBuilder  │
  │ (allTokens)   │ dropdowns     │ alert-token  │ dropdown     │
  └───────────────┴───────────────┴──────────────┴──────────────┘
```

**Key contract:** the `useEffect` that calls `registerRuntimeTokens` lives
in `app/page.tsx` (search for `// Push the watchlist into the runtime
token registry`). It is the *only* place the runtime layer is populated.

---

## 3. The read path — every consumer, how it gets the list

### Client surfaces (re-render when registry changes)

| Surface | File | Reads via |
|--------|------|-----------|
| Header pill row | `app/page.tsx` (~`header-token-selector`) | `const allTokens = useTokenRegistry()` |
| Active-token metadata | `app/page.tsx` (`activeToken` memo) | `findToken(activeMint)` |
| Autopilot — strategy rules, swap legs, IA ladders | `components/AutopilotPanel.tsx` | `const allTokens = useTokenRegistry()` |
| User Pilot — alert form | `components/UserAlertsPanel.tsx` | `const tokens = useTokenRegistry()` |
| Rule Builder | `components/RuleBuilder.tsx` | `const tokens = useTokenRegistry()` |
| Positions panel | `components/PositionsPanel.tsx` | `findToken(pos.token_mint)` (runtime-aware) |
| Wallet panel | `components/WalletPanel.tsx` | balances map (mint-driven) + `findToken` for labels |
| Sidebar Tokens tab | `app/page.tsx` (Tokens view) | `KNOWN_TOKENS` + `watchlist` explicitly merged |

### Server surfaces (seeds only; runtime registry is a client concept)

| Surface | File | Notes |
|--------|------|-------|
| Resolve API | `app/api/tokens/resolve/route.ts` | Accepts any mint; mint-agnostic |
| DexScreener info | `app/api/token/info/route.ts` | Accepts any mint |
| Watchlist API | `app/api/watchlist/route.ts` | Canonical write endpoint |
| Prices (chart) | `app/api/chart/stream/route.ts`, `app/api/chart/spot/route.ts` | Accepts any mint |
| Jupiter quote/swap | `app/api/jupiter/quote/route.ts`, `app/api/trade/execute/route.ts` | Accepts any mint |
| Agent `get_prices` tool | `app/api/agent/chat/route.ts` | **Still uses `KNOWN_TOKENS`** — future work: merge via a shared server-side registry that reads `watchlists` directly |

### Rule evaluator / labels (shared utilities)

`lib/ruleEvaluator.ts`, `lib/ruleLabels.ts`, `components/SequenceSimulator.tsx`
all use `findToken()`. Because `findToken()` now checks the runtime layer
first on the client, decimals and symbols for custom tokens resolve
correctly as soon as they're registered.

---

## 4. Agent handoff — adding or removing a token

When the human says *"add <symbol> / <mint>"*:

1. Verify the mint is base58, 32–44 chars (client form enforces `MINT_PATTERN`).
2. Preferred path (UI): Sidebar → **+ Add Token** → paste mint → pick tier → **Add**.
3. Programmatic path (for agents / CLI): `POST /api/watchlist` with
   `{ mint, symbol, tier, auto_trade_allowed: false }`, auth via `SITE_PIN` Bearer.
4. On success, the client reloads `/api/watchlist`, the `useEffect`
   re-registers runtime tokens, every dropdown re-renders.

When the human says *"remove <symbol>"*:

1. Sidebar → hover the token row → **×** button, or
2. `DELETE /api/watchlist/<mint>` (server blocks SOL deletion).
3. Client reloads; registry prunes the mint automatically.

**Never** edit `KNOWN_TOKENS` for an operator's personal picks — that's
what the watchlist is for. `KNOWN_TOKENS` is the *blessed platform seed*
(SOL, USDC, and whatever else is hot-linked in shipped config). Changes
there require a PR + deploy.

---

## 5. Custom-token UI cues

- Header pills rendered from runtime get class `token-pill.custom` →
  purple accent border + text.
- Dropdowns append a trailing bullet (` •`) after the symbol for runtime
  tokens so operators can tell at a glance which tokens came from Quick-Add.
- Tooltip on each pill says `<name> (<mint>) · watchlist tier <tier>` for
  custom tokens.

---

## 6. Decimals resolution order (important for swap quoting)

A custom token arrives in the registry with:

```
decimals = cached?.decimals >= 0 ? cached.decimals : 9
```

…where `cached` comes from `readCachedMeta(mint)` (written by
`AddTokenForm` after `/api/tokens/resolve` returned authoritative
decimals). If the cache is empty (operator cleared localStorage), we
fall back to the Solana norm of `9` — **not** `0`, because `0` would
silently truncate rule sizing math. The resolver runs again on any
subsequent `AddTokenForm` visit or by calling
`POST /api/tokens/resolve` directly.

---

## 7. Adding a token — checklist for a future agent

- [ ] Confirm the mint resolves via `POST /api/tokens/resolve` (non-null symbol, decimals ≥ 0).
- [ ] Call `POST /api/watchlist` with mint + symbol + tier.
- [ ] Reload the page or wait for the next `reloadWatchlist()` call.
- [ ] Verify:
  - [ ] A new pill appears in the header row with the correct symbol.
  - [ ] The token is selectable in **User Pilot → + New Alert → Token**.
  - [ ] The token is selectable in **Autopilot → Strategy Rules → From / To / Watch**.
  - [ ] The token is selectable in **Rules tab → + Add Rule → Token**.
  - [ ] Clicking the new pill switches the chart and shows the symbol in the active-token block.
- [ ] If a bot strategy uses the token, arm the strategy on **devnet first** to smoke-test the decimals and price feed before flipping to mainnet.

If any step fails, the registry is out of sync — usually because `readCachedMeta` returned `null` and the resolver API never completed. Re-open the **+ Add Token** form with the same mint to re-resolve; the cache write is idempotent.
