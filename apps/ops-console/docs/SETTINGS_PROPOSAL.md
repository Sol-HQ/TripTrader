# Settings Architecture — Findings + Proposal

**Date:** 2026-04-17 (user asleep, analysis-only session)
**Status:** Not yet implemented. Read, argue, then we'll ship.

---

## The Bug You Actually Hit

> "Live Status shows Max Trade Size: 0.1 SOL and I can't change it."

**You are correct.** That row in `SettingsPanel.tsx:229` is a read-only `<span>`.
The API (`/api/settings`) accepts `max_trade_size_sol` via PATCH. The Settings
panel just never wired an input for it. Pure UI oversight.

**And 5 more global settings have the same bug** — shown but not editable:

| Field | Line | Current UI |
|---|---|---|
| `max_trade_size_sol` | 229 | read-only `<span>` |
| `stop_loss_pct` | 324 | read-only `<span>` |
| `take_profit_pct` | 332 | read-only `<span>` |
| `trailing_stop_pct` | 340 | read-only `<span>` |
| `buy_cooldown_ms` | 368 | read-only `<span>` |
| `sell_cooldown_ms` | 375 | read-only `<span>` |

The tooltips all say "Change per-strategy in the Autopilot panel" — which
reveals the hidden design assumption: **the global values are treated as
advisory defaults, not ceilings.** Which brings us to the real problem.

---

## The Bigger Problem: No Hierarchy

Today the trade-size override chain is:

```
page.tsx:635
  maxTradeSol = strat.config.max_trade_sol ?? settings.max_trade_size_sol
```

**Strategy always wins.** Global is a fallback. So:

- Global `max_trade_size_sol = 0.1`
- Strategy 1 `max_trade_sol = 5.0`
- Bot trades **5 SOL**. Global value did nothing.

There is no ceiling enforcement anywhere. Every `StrategyConfig` starts with
`max_trade_sol: 0.1` (hardcoded in `DEFAULT_CONFIG`, AutopilotPanel.tsx:131),
so the `??` fallback **never triggers**. Global `max_trade_size_sol` is
effectively dead code.

---

## Full Settings Inventory (what lives where)

### Tier 1 — Global (DB: `bot_settings`)
Stored in Supabase `bot_settings` table, read on boot via `/api/settings` GET,
written via PATCH. Applies to every strategy and manual action.

```
Execution:    execution_mode, dry_run, network, execution_backend
Trading:      max_trade_size_sol ⚠️ not editable, slippage_bps, min_sol_reserve,
              max_open_positions
Risk:         stop_loss_pct ⚠️, take_profit_pct ⚠️, trailing_stop_pct ⚠️
Cadence:      buy_cooldown_ms ⚠️, sell_cooldown_ms ⚠️, consecutive_logic
DCA:          dca_enabled, dca_interval_ms, dca_amount_sol
Polling:      jupiter_price_poll_ms, helius_health_poll_ms
Retention:    retention_hours, agent_conversation_days, agent_context_days,
              closed_position_days, agent_task_days
Vendor:       helius_plan, jupiter_plan, supabase_plan,
              helius_rps_override, jupiter_rps_override
Logging:      log_level
```

⚠️ = shown in UI but not editable (the bug).

### Tier 2 — Strategy (in-memory + localStorage: `strategy.config`)

Per-strategy slot. Edited from AutopilotPanel → Config section. Same field
name for some values, DIFFERENT for others (naming drift):

```
Strategy.config                 Maps to global
─────────────────────────────   ─────────────────────────
slippage_bps                    slippage_bps ✓ same name
max_trade_sol                   max_trade_size_sol ✗ drift
max_positions                   max_open_positions ✗ drift
stop_loss_pct                   stop_loss_pct ✓ same
take_profit_pct                 take_profit_pct ✓ same
trailing_stop_pct               trailing_stop_pct ✓ same
dca_enabled                     dca_enabled ✓ same
dca_interval_min                dca_interval_ms ✗ drift (unit!)
dca_amount_sol                  dca_amount_sol ✓ same
priority_fee_lamports           ✗ not in global
adaptive_poll                   ✗ not in global
confirm_before_trade            ✗ not in global
```

### Tier 3 — Rule (per `StrategyRule`)

```
slippage_bps                    — overrides strategy
alert_mode, alert_max_fires,    — alert cadence
alert_cooldown_ms
notify_user                     — per-rule notification
amount_sol + amount_mode        — the actual trade amount (this is the LEAF)
```

### Tier 4 — Ladder / Inter-rule / Launchpad / Simulator

- **Ladder steps** carry their own `amount_sol` per step.
- **Inter-rule actions** carry `amount` + `amount_type`.
- **Launchpad** is a display view — shows strategy config, doesn't set it.
- **Simulator** is isolated — scenario steps live in SequenceSimulator state,
  don't touch any persistent config.

---

## The Naming Drift is the Silent Killer

| Concept | Global key | Strategy key | Mismatch |
|---|---|---|---|
| Max SOL per trade | `max_trade_size_sol` | `max_trade_sol` | word order |
| Max open positions | `max_open_positions` | `max_positions` | prefix |
| DCA interval | `dca_interval_ms` | `dca_interval_min` | **different units** |

The DCA interval mismatch is particularly dangerous — `ms` vs `min` means if
anyone ever tries to inherit one from the other, they'll be off by 60000x.

---

## Proposal: Three Tiers + One Truth

### The Mental Model

```
┌───────────────────────────────────────────────────────────┐
│ TIER 1: GLOBAL (ceilings + defaults)                     │
│ /settings — single Master Settings page                  │
│ Example: max_trade_size_sol = 1.0                        │
│ • Acts as HARD CEILING — strategies can lower, not raise │
│ • Acts as DEFAULT — if strategy leaves blank, use this   │
└──────────────────────┬────────────────────────────────────┘
                       │ strategy.config.max_trade_sol
                       │ must be ≤ global ceiling (or null)
                       ▼
┌───────────────────────────────────────────────────────────┐
│ TIER 2: STRATEGY (per-slot overrides)                    │
│ Autopilot → Strategy → Config                            │
│ Example: Strategy 1 max_trade_sol = 0.5                  │
│ • Inherits from global unless explicitly overridden      │
│ • Shown as "0.5 SOL (overriding 1.0 global)"             │
└──────────────────────┬────────────────────────────────────┘
                       │ rule.amount_sol (leaf value)
                       │ must be ≤ strategy max_trade_sol
                       ▼
┌───────────────────────────────────────────────────────────┐
│ TIER 3: RULE (leaf amounts)                              │
│ AutopilotPanel → Rule card                               │
│ Example: Rule amount_sol = 0.1                           │
│ • The actual trade size                                  │
│ • Clamped at execution time against Tier 1 ceiling       │
└───────────────────────────────────────────────────────────┘
```

### One Rule to Remember

> **Upper tiers set ceilings. Lower tiers set amounts. Amounts get clamped
> against ceilings at execution time. UI warns you the moment you set a
> lower-tier value above an upper-tier ceiling.**

### What to Rename (unify the drift)

| Old | New (unified) |
|---|---|
| Global `max_trade_size_sol` | `max_trade_sol` |
| Global `max_open_positions` | `max_positions` |
| Global `dca_interval_ms` | `dca_interval_min` *(pick one — I recommend `_ms` everywhere, UI converts on display)* |

Migration safety: add new key, keep old key reading as alias, read-through to
new key, then remove old key in a later migration. Zero-downtime.

---

## Proposed UI — a Single Master Settings Surface

Today the Settings tab is already the right place. We just need to:

### 1. Make the Master Settings section actually master

Move it to the TOP of `SettingsPanel.tsx`, above Live Status. Label it
**"Master Settings — applies to every strategy unless overridden"**.

```
╔═══════════════════════════════════════════════════════════╗
║ MASTER SETTINGS                            [ceiling=hard] ║
╠═══════════════════════════════════════════════════════════╣
║ Max Trade Size     [  1.00  ] SOL   ceiling for all trades║
║ Slippage           [   50   ] bps   default; rule override║
║ Max Open Positions [   5    ]       across all strategies ║
║ SOL Reserve        [  0.05  ] floor never trade below this║
║ Stop Loss          [   10   ] %     default; strategy ovr.║
║ Take Profit        [   25   ] %     default; strategy ovr.║
║ Trailing Stop      [    0   ] %     default; strategy ovr.║
║ Buy Cooldown       [    5   ] s     per-wallet            ║
║ Sell Cooldown      [    5   ] s     per-wallet            ║
║ Consecutive Logic  [  ON/OFF]       one-position-per-token║
╚═══════════════════════════════════════════════════════════╝
```

Each row: label + input + unit + one-line "what happens if you change this".
All six currently-read-only fields become editable. 15 minutes of work.

### 2. Live Status becomes actually Live Status

The current "Live Status" mixes status flags (execution_mode, dry_run,
network) with editable config (slippage, reserve, max positions, backend,
etc.). Split it:

- **Live Status** (read-only status lights): Execution Mode · Paper/Live · Network · Pipeline health
- **Master Settings** (all editable globals): the block above

### 3. Strategy Config becomes clearly override-shaped

In AutopilotPanel, when a strategy config value is NOT overriding the global
ceiling, show it faded + "inherits 1.0 SOL from Master". When it IS set
differently, show bright + "override: 0.5 SOL (Master: 1.0 SOL)".

One-line component:

```tsx
<OverrideRow
  label="Max Trade"
  master={master.max_trade_sol}        // 1.0
  override={strat.config.max_trade_sol} // null | number
  onChange={(v) => update('max_trade_sol', v)}
  onClear={() => update('max_trade_sol', null)}
  unit="SOL"
  max={master.max_trade_sol}  // CAN'T exceed ceiling
  tip="Override the master default for this strategy only. Can't exceed the master ceiling."
/>
```

When `override === null`, the input shows the inherited master value in grey
italics with a "Override" button. When set, it shows bright with a "Clear"
button. Simple.

### 4. Enforce ceilings at execution

In `page.tsx:635` / `page.tsx:687`:

```ts
// BEFORE
maxTradeSol: strat.config?.max_trade_sol ?? settings.max_trade_size_sol

// AFTER — strategy can go LOWER than master but never higher
const masterCap = settings.max_trade_size_sol ?? Infinity;
const requested = strat.config?.max_trade_sol ?? masterCap;
maxTradeSol: Math.min(requested, masterCap);
```

Same pattern at the rule level — `rule.amount_sol` gets clamped against the
resolved strategy max at execution time (the bot log already emits "clamped:
X → Y" messages for this, we just need to add the master-cap version).

### 5. UI validation feedback

When user types a strategy config value above the master ceiling:

- Input turns amber
- Small message appears: "⚠ exceeds master ceiling of 1.0 SOL — will be
  clamped to 1.0 at execution"
- Save goes through (we don't block — preview only). At execution, the
  clamp fires and logs.

This keeps the user informed without being annoying. No modal, no
confirmation, just a visible warning right on the field.

---

## Route-by-Route Tightening Notes (from today's walk-through)

### `/apps/ops-console/app/page.tsx`
- **Settings override chain** (lines 601, 635, 687): single source of truth
  for ceiling enforcement. See proposal section 4.
- `settingsRef.current` pattern is good — avoids stale closures.

### `/components/SettingsPanel.tsx`
- **6 read-only fields need inputs** (see table at top).
- "Live Status" section mixes status flags with editable config — split it.
- Network switcher is already best-in-class (hold-to-confirm). Keep.
- `StagedHoursRow` / `StagedDaysRow` pattern is great for destructive
  settings. Reuse for `max_trade_size_sol` — require hold-to-confirm when
  raising the ceiling.

### `/components/AutopilotPanel.tsx`
- Per-strategy `config` block (lines 1844+) is healthy — every field has a
  `<Tip>`. Pattern to copy.
- Naming drift: `max_trade_sol` / `max_positions` / `dca_interval_min` do
  not match the global keys. Unify.
- `DEFAULT_CONFIG` hardcodes `max_trade_sol: 0.1`. After the unification,
  this should be `null` (= "inherit from master") so the `??` chain actually
  works.

### `/components/SequenceSimulator.tsx`
- Isolated from persistent settings. Correct. Leave alone.
- The $/% toggle shipped in 55ac1c0 is the clearest UX change of the session.

### `/components/RuleBuilder.tsx`
- Rule-level `slippage_bps` override exists but isn't surfaced prominently.
  When rule slippage > strategy slippage > global slippage, add the same
  "override: X (strategy: Y, master: Z)" breadcrumb.

### `/app/api/settings/route.ts`
- Already bounds-checks every global key. No changes needed — the UI just
  needs to hit it.

### `/app/api/trade/execute/route.ts` (not read this session, but per the
  bot log already emitting "clamped: X → Y", the engine-side clamp exists —
  just needs the master-cap version added).

---

## Recommended Implementation Order

1. **Quick win (ship first):** Turn the 6 read-only spans in SettingsPanel
   into editable inputs. This alone solves the user's complaint. ~30 min.

2. **Ceiling enforcement:** Add `Math.min(requested, masterCap)` at the two
   override sites in page.tsx. ~15 min. Bot log already emits clamp messages
   at the strategy-max level; copy that for the master-cap level.

3. **UI warning feedback:** Amber input + inline message when a strategy
   override exceeds the master ceiling. ~1 hr.

4. **OverrideRow component:** Build the shared `<OverrideRow>` with inherit /
   override / clear semantics. Replace strategy config inputs with it. ~2 hr.

5. **Naming unification + migration:** Rename global keys to match strategy
   keys (or vice versa — pick one). Dual-read for a deploy cycle, then clean
   up. ~2 hr coding, one deploy.

6. **Live Status split:** Split the Settings tab's top section into Live
   Status (read-only) and Master Settings (editable). Mostly a CSS/JSX
   reshuffle. ~1 hr.

Total: half a day of focused work for a dramatically clearer settings story.

---

## TL;DR (one paragraph, for waking up)

The "Max Trade Size: 0.1 SOL" is a pure UI bug — the `/api/settings` route
accepts the write, we just never gave the user an input. Six globals have
this bug. Beyond the bug: today strategies can freely bypass global ceilings
because we use `??` fallback instead of `Math.min` enforcement, and the key
names drift between tiers (`max_trade_size_sol` vs `max_trade_sol`). Fix:
one Master Settings block at the top of the Settings tab (editable globals),
explicit override chain in strategy config (shown as "override: 0.5 SOL ·
master: 1.0 SOL"), real clamping at execution time, and unified key names.
Half a day of work total, pays off forever.
