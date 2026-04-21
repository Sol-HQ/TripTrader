# PROPOSAL — Master Clock

> Status: **DRAFT — proposal only, no implementation in this document.**
> Author: Claude Opus 4.7 (via Cursor) · 2026-04-20
> For: I.o.
> Scope: A unified time source + display + alert scheduler for the entire
> KnighTrader stack.

---

## 0. TL;DR

KnighTrader currently uses ad-hoc `Date.now()` and `new Date()` calls scattered
through the trading bot, rule engine, alerts, and UI. This works but it has
three concrete costs:

1. **Replay tests can't manipulate time** — backtesting requires a swappable
   clock.
2. **Cooldowns and timers drift** — different code paths can read time from
   different sources, especially across machines.
3. **There's no single visual reference** — operator can't glance at the
   screen and see "what time does the bot think it is?", "what time is Solana
   reporting?", "what time is it in Florida?".

This proposal introduces:

- A **single `ClockSource` abstraction** (`packages/master-clock`).
- A **time-sync service** that polls Solana cluster time and computes drift.
- A **bottom-right LCD UI component** showing Florida ET / UTC / Solana time.
- A **unified `AlertScheduler`** that uses the clock for both bot alerts and
  user alerts, with a Supabase-backed persistence table.

**Nothing in this proposal is implementation.** Every code block is a contract
sketch. Implementation comes later, in a separate session, after operator
approval.

---

## 1. Why This Matters For This Project Specifically

| Project requirement | How master clock helps |
|---|---|
| Deterministic, replayable hot path (`SOUL.md §Core Principles 1`) | Replay needs `ReplayClock` instead of wall clock |
| Cooldown enforcement (`STRATEGY.md §2.3`, `engine.ts`) | All cooldowns read from one clock, no drift between modules |
| OODA loop latency budgets (`OODA.md §Loop Timing`) | Latency metrics measured against a single, monotonic source |
| Cross-machine consistency (PRIMARY ↔ TEO ↔ Vercel) | One concept of "now" with explicit drift display |
| Operator alerts ("ping me at 3pm if SOL crosses $200") | Single scheduler that survives restarts via Supabase |
| Audit trail integrity | Timestamps in `execution_attempts` and `incident_log` come from one source |

This is **infrastructure work, not features**. It pays back continuously.

---

## 2. Conceptual Model

### 2.1 Three time domains

There are exactly three time concepts in this system. The clock surfaces them
explicitly so the operator never has to reason about which one a number means.

| Domain | Source | What it represents | Format on display |
|---|---|---|---|
| **Local (Florida ET)** | OS wall-clock + DST rules for `America/New_York` | Operator's wall clock | 12-hour with AM/PM |
| **UTC** | `Date.now()` (assumed sync'd via NTP) | Internet-standard reference | 24-hour |
| **Solana cluster time** | RPC `getBlockTime(getSlot())` polled every 30s | What Solana validators agree the time is | 24-hour, with drift `Δ` |

**Important correction to common assumption:** Solana's `blockTime` is *not*
offset from UTC by any fixed amount. It approximates UTC, drifting from true
UTC by *seconds* depending on validator consensus and network conditions. The
"Δ" badge on the Solana row makes this drift visible.

### 2.2 Three clock implementations

```
┌──────────────────────────────────────┐
│ ClockSource (interface)              │
│   nowMs(): number                    │
│   nowDate(): Date                    │
│   subscribe(intervalMs, fn): unsubscribe │
└──────────────────────────────────────┘
        ▲             ▲             ▲
        │             │             │
   RealtimeClock   ReplayClock    TestClock
   (production)    (backtests)    (unit tests)
```

- `RealtimeClock` — wraps `Date.now()`, used in production.
- `ReplayClock` — driven by an external `tick(ms)` call, used in backtests so
  one second of replay = one logical tick of code.
- `TestClock` — fully manual, used in Jest/Vitest. `.advance(5_000)` jumps 5s.

The trading bot, rule engine, scheduler, and UI all consume `ClockSource` via
dependency injection. Production wires `RealtimeClock`, tests wire the others.

### 2.3 Time-sync service

Separate component that *only* deals with Solana drift:

```
┌─────────────────────────────────────────────┐
│ TimeSync                                    │
│  pollIntervalMs: 30_000                     │
│  rpcEndpoint: HELIUS_RPC_URL                │
│                                              │
│  state:                                      │
│    lastSolanaTimeUs: bigint                 │
│    lastSampleAt: number                     │
│    driftMs: number    ← (solana - local)    │
│    healthy: boolean   ← drift < 5s          │
│                                              │
│  events:                                     │
│    onDriftChange(prev, current)             │
│    onHealthChange('healthy' | 'degraded')   │
└─────────────────────────────────────────────┘
```

Runs in the trading bot process (it already has Helius RPC config) and exposes
its state via Supabase (`solana_time_drift` table — see §6) so the UI can read
without RPC overhead.

---

## 3. Public API Sketch (Contracts Only)

### 3.1 `packages/master-clock` exports

```ts
export interface ClockSource {
  /** Milliseconds since Unix epoch. Production: Date.now(). */
  nowMs(): number;
  /** Date object for human-friendly use. */
  nowDate(): Date;
  /** Subscribe to ticks at a given interval. Returns unsubscribe fn. */
  subscribe(intervalMs: number, fn: (now: number) => void): () => void;
}

export class RealtimeClock implements ClockSource { /* … */ }
export class ReplayClock implements ClockSource { /* … */ }
export class TestClock implements ClockSource { /* … */ }
```

### 3.2 `TimeSync`

```ts
export interface TimeSyncSnapshot {
  utcMs: number;            // local UTC at sample
  solanaUtcMs: number;      // solana blocktime at sample
  driftMs: number;          // solanaUtcMs - utcMs
  sampledAt: number;        // local clock when sample taken
  healthy: boolean;         // |driftMs| < SOLANA_DRIFT_HEALTHY_MS
}

export class TimeSync {
  constructor(opts: {
    clock: ClockSource;
    rpcUrl: string;
    pollIntervalMs?: number;     // default 30_000
    healthyDriftMs?: number;     // default 5_000
  });
  start(): void;
  stop(): void;
  current(): TimeSyncSnapshot | null;
  on(event: 'drift' | 'health', fn: (snap: TimeSyncSnapshot) => void): void;
}
```

### 3.3 `AlertScheduler`

```ts
export type AlertId = string;

export type AlertSpec =
  | { kind: 'at',     when: number,           payload: AlertPayload }   // absolute UTC ms
  | { kind: 'every',  intervalMs: number,     payload: AlertPayload }   // recurring
  | { kind: 'when',   predicate: () => boolean, payload: AlertPayload }; // condition-driven

export interface AlertPayload {
  audience: 'user' | 'bot';
  channel: 'ui' | 'discord' | 'telegram' | 'slack' | 'log';
  title: string;
  body: string;
  metadata?: Record<string, unknown>;
}

export interface AlertScheduler {
  schedule(spec: AlertSpec): AlertId;
  cancel(id: AlertId): boolean;
  list(): Array<{ id: AlertId; spec: AlertSpec; nextFireAt: number | null }>;
  on(event: 'fired' | 'failed', fn: (id: AlertId, payload: AlertPayload) => void): void;
}
```

### 3.4 React hook for the UI

```ts
// apps/ops-console/lib/useMasterClock.ts (sketch)
export function useMasterClock(refreshHz = 1): {
  local: Date;
  utc: Date;
  solana: Date | null;
  driftMs: number | null;
  healthy: boolean;
};
```

The hook subscribes to a single shared `ClockSource` (mounted in `_app.tsx`
provider) and re-renders at `refreshHz`. Default 1 Hz = LCD-style "tick" feel.

---

## 4. UI Component — `<MasterClock />`

### 4.1 Visual spec

```
┌────────────────────────────────────────┐
│  ⏱  ET     02:47:19 PM                 │
│  ⏱  UTC    18:47:19                    │
│  ⏱  SOL    18:47:18   Δ −0.9s          │
└────────────────────────────────────────┘
```

- **Position:** fixed, bottom-right, ~320px × 78px.
- **z-index:** above panels (~50), below modals (~100).
- **Font:** monospaced LCD-style. Recommended: `DSEG7 Classic` or
  `Share Tech Mono` (both free, embeddable). Falls back to `ui-monospace`.
- **Glow:** subtle `text-shadow: 0 0 6px currentColor` for the LCD aesthetic.
- **Color cue on Solana row:**
  - Green when `|driftMs| < 2000`
  - Amber when `2000 ≤ |driftMs| < 5000`
  - Red when `|driftMs| ≥ 5000` or `solana === null`
- **12-hour vs 24-hour:**
  - ET row: 12-hour with AM/PM (operator's preference)
  - UTC row: 24-hour (internet convention)
  - Solana row: 24-hour (network convention; operator's call to override)
- **Tick rate:** UI re-renders at 1 Hz. The underlying `ClockSource.subscribe`
  can run faster for non-UI consumers (e.g. AlertScheduler at 250 ms).

### 4.2 Interaction

- **Click anywhere on the component:** opens a small flyout above it showing:
  - Last Solana RPC sample time
  - Drift history sparkline (last 10 minutes)
  - Current slot / blockTime
  - "Force re-sync" button (admin only)
- **Hover:** tooltip shows full ISO-8601 string for whichever row you hover.

### 4.3 File layout (proposed, not yet created)

```
apps/ops-console/
  components/
    MasterClock.tsx            ← the component
    MasterClockFlyout.tsx      ← click-expand details
  lib/
    useMasterClock.ts          ← React hook
    masterClockProvider.tsx    ← context provider mounted in _app.tsx
```

---

## 5. AlertScheduler — Wiring

### 5.1 Single queue, multiple sources

Both bot-generated alerts (rule fires) and user-generated alerts ("remind me
at 3pm") flow through the same scheduler. This means:

- One audit trail
- One persistence model
- One restart-recovery path
- One UI to see "what's queued"

### 5.2 Persistence

A new Supabase table `scheduled_alerts`:

```sql
create table scheduled_alerts (
  id            uuid primary key default gen_random_uuid(),
  audience      text not null check (audience in ('user', 'bot')),
  channel       text not null,
  kind          text not null check (kind in ('at', 'every', 'when')),
  fire_at       timestamptz,           -- for 'at' and next-fire of 'every'
  interval_ms   bigint,                 -- for 'every'
  predicate_id  text,                   -- for 'when' (referenced predicate)
  title         text not null,
  body          text not null,
  metadata      jsonb,
  status        text not null default 'pending'
                check (status in ('pending', 'firing', 'fired', 'cancelled', 'failed')),
  created_at    timestamptz not null default now(),
  fired_at      timestamptz,
  failed_reason text
);

create index idx_alerts_pending_fire_at on scheduled_alerts (status, fire_at)
  where status = 'pending';
```

### 5.3 Where the scheduler runs

**Recommendation: trading bot process.**

Reasons:
- The bot is the long-lived process on PRIMARY (UI is not always running).
- Bot already has Supabase write access for `bot_settings`, `positions`, etc.
- Predicate-driven alerts often reference candle state, which the bot owns.
- UI subscribes to `scheduled_alerts` table changes via Supabase Realtime to
  show "alert fired" toasts.

Trade-off: alerts only fire when the bot is running. If the bot is stopped,
queued alerts wait. This is fine for "ping me when SOL crosses $200" — there's
nothing to ping about if the bot isn't watching. Less fine for "remind me at
3pm to call my accountant" — but that's not what this scheduler is for.

If "always-on" alerts are needed, a Supabase Edge Function cron job can poll
`scheduled_alerts` every minute. Free tier covers this. Defer until needed.

---

## 6. Migration & Refactor Plan (Implementation, Later)

This proposal is read-only. Below is what *implementation* would look like,
for sizing.

### 6.1 Phase 1 — Foundation (no behavior change)

| Step | Files | Effort | Risk |
|---|---|---|---|
| 1 | Create `packages/master-clock` workspace, add to `pnpm-workspace.yaml` | new | low |
| 2 | Implement `ClockSource`, `RealtimeClock`, `TestClock`, `ReplayClock` | new | low |
| 3 | Unit tests for all three implementations | new | low |
| 4 | Add `master-clock` as workspace dep in trading-bot, agent-gateway, ops-console | `package.json` ×3 | low |

End of Phase 1: package exists, no consumer changes yet. Build still passes.

### 6.2 Phase 2 — TimeSync + UI

| Step | Files | Effort | Risk |
|---|---|---|---|
| 5 | Implement `TimeSync` (Solana RPC poll + drift calc) | new | low |
| 6 | Mount `TimeSync` in trading-bot startup | `services/trading-bot/src/index.ts` | low (additive) |
| 7 | Migration: `solana_time_drift` table | `supabase/migrations/` | low |
| 8 | TimeSync writes drift snapshot to Supabase every 30s | `state/supabase.ts` | low |
| 9 | Build `<MasterClock>` + `useMasterClock` hook + flyout | new | low |
| 10 | Mount `<MasterClock>` in `apps/ops-console/app/page.tsx` | edit | low |

End of Phase 2: clock visible, drift tracked, no other behavior changed.

### 6.3 Phase 3 — Alert scheduler

| Step | Files | Effort | Risk |
|---|---|---|---|
| 11 | Migration: `scheduled_alerts` table | `supabase/migrations/` | low |
| 12 | Implement `AlertScheduler` against `ClockSource` + Supabase | new | medium |
| 13 | Mount `AlertScheduler` in trading-bot startup | `services/trading-bot/src/index.ts` | low |
| 14 | Migrate existing rule-engine alerts to use scheduler | `services/trading-bot/src/rules/engine.ts` | **medium — touches hot path** |
| 15 | Add UI for managing scheduled alerts | new | low |
| 16 | Add Supabase Realtime subscription in UI for fired alerts | edit | low |

**Step 14 is the only one that touches the hot path.** It requires:
- Replay test of existing alert behavior before/after
- A/B comparison run (old code path vs new) for one full session
- Operator sign-off before merging

### 6.4 Phase 4 — Migrate `Date.now()` callers

The clock is only useful if everyone uses it. After Phase 1, run:
```
rg "Date\.now\(\)|new Date\(\)" services/trading-bot apps/ops-console services/agent-gateway
```
and migrate non-display usages (cooldowns, timers, latency metrics) to
`clock.nowMs()`. Pure cosmetic `new Date()` for display can stay.

| Step | Files | Effort | Risk |
|---|---|---|---|
| 17 | Migrate trading-bot rule cooldowns to clock | `rules/engine.ts` | medium — hot path |
| 18 | Migrate candle engine timestamp generation to clock | `market/candle-engine.ts` | medium — hot path |
| 19 | Migrate ops-console latency metrics to clock | various | low |

Steps 17 and 18 also need replay testing.

### 6.5 Total estimated effort

- Phase 1: ~2 hours
- Phase 2: ~3 hours
- Phase 3: ~3 hours (excluding step 14 which needs replay test cycle)
- Phase 4: ~2 hours (excluding hot-path replay validation)

**Total: ~10 hours** of focused work, spread across multiple sessions, each
with its own commit and operator sign-off.

---

## 7. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Migrating hot-path `Date.now()` to `clock.nowMs()` introduces a regression in cooldown timing | Replay test before/after; keep migration in a feature branch until verified |
| Solana RPC poll fails / rate-limits | TimeSync caches last good snapshot; UI shows red dot with "Solana time unavailable" instead of crashing |
| `scheduled_alerts` table grows unbounded | Add cleanup job (delete `fired`/`cancelled` older than `RETENTION_HOURS`) — same pattern as `purgeStaleData()` |
| Clock skew between PRIMARY and TEO confuses logs | Both machines should already be NTP-synced (Windows default); document the assumption and verify |
| LCD font is heavy (DSEG7) | Self-host as WOFF2 (~30 KB), only on routes that mount `<MasterClock>` |
| AlertScheduler in bot process means alerts halt when bot stops | Document this; offer optional Edge Function cron polling as Phase 5 |

---

## 8. Decisions That Need Operator Input

Before any implementation begins, please confirm:

1. **Clock display formats** — confirm or override:
   - ET: 12-hour with AM/PM ✅ (per operator)
   - UTC: 24-hour
   - Solana: 24-hour
2. **Bottom-right placement vs draggable** — fixed bottom-right, or
   draggable + remember position?
3. **Alert channels to support in Phase 3** — UI toast minimum; add
   Discord/Telegram in Phase 3 or defer?
4. **Scheduler hosting** — trading bot only (cheaper, simpler), or also
   Supabase Edge Function (more reliable, adds cron infra)?
5. **Replay-clock priority** — is backtesting on the near-term roadmap, or
   should we build the realtime clock first and add replay as Phase 5?

---

## 9. What This Proposal Does Not Do

- Does not change any existing code.
- Does not commit to any external dependency (DSEG7 font is recommended but
  optional; everything else is built from Node/Web standards).
- Does not require a paid tier upgrade. All Supabase usage fits in free tier.
- Does not couple the trading bot's hot path to anything new — `RealtimeClock`
  is `Date.now()` under the hood until Phase 4 explicitly migrates.

---

## 10. References

- `SOUL.md §Core Principles` — deterministic hot path requirement
- `OODA.md §Loop Timing` — latency budget definitions
- `STRATEGY.md §2.3` — cooldown semantics
- `services/trading-bot/src/index.ts` — current bot entry point
- `services/trading-bot/src/rules/engine.ts` — current cooldown implementation
- `LEARNING-NOTES.md` Entry 1 — operator's "master clock" request and
  technical correction on Solana time

---

## Version

| Field | Value |
|---|---|
| Proposal version | 1.0.0 (DRAFT) |
| Created | 2026-04-20 |
| Author | Claude Opus 4.7 (via Cursor) |
| Status | Awaiting operator review |
| Supersedes | (none) |
