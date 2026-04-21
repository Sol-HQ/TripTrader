# Timer Driver Architecture

**Status:** Active (introduced 2026-04-20 with Rail 11 Clock Timers).
**Scope:** Clock UI, countdown timers, repeating alerts, bot-side
"wait N minutes then swap" operations.

---

## TL;DR

Every timer in the system has exactly **one** notion of "now": the Master
Clock. Individual countdowns and stopwatches run their own intervals for
UI convenience, but **their inner arithmetic always reads wall-clock time
from the same source so nothing can drift apart.** There is no separate
"bot clock" or "timer clock" — just one authoritative source and
lightweight UI drivers fed from it.

---

## The source of truth

**`apps/ops-console/lib/master-clock/useMasterClock.ts`** owns the master
state. It exposes:

```ts
interface MasterClockState {
  local:   Date;    // the OS clock
  utc:     Date;    // same moment, UTC zone
  solana:  Date;    // Solana cluster time (drift-corrected)
  solanaEstimated: boolean; // true before first RPC sample lands
  sync:    SolanaClockSync | null;
  healthy: boolean;
}
```

`solana` is computed as `sync.solanaUtcMs + (now - sync.sampledAtMs)` so
the SOL row always ticks per millisecond regardless of how often we poll
the RPC. Polling is every 30s (`/api/clock/solana-time`) — between polls,
the Solana time advances by walking the local monotonic delta, never
freezes, never races with local time.

**Principle:** if you need "what time is it?", read from
`useMasterClock()` or from `Date.now()` *after confirming health*. Never
compute deadlines against a stored `new Date()` that came from a
different code path.

---

## Kinds of timers (operator-facing)

| Kind | Where | What it is | Inner clock |
|------|-------|------------|-------------|
| **Clock Timer — "At HH:MM"** | User Pilot → ⏰ Timers, Autopilot → ⏰ Timers | One-shot wall-clock alarm | Fires when `Date.now() ≥ nextFireMs` |
| **Clock Timer — "Every N sec"** | same | Repeating chime | Next fire = `Date.now() + intervalMs` after each fire |
| **Rule cooldown** | Rule engine | Per-rule minimum gap between fires | `Date.now() - rule.lastFireMs ≥ rule.cooldown_ms` |
| **Strategy hold / timed swap** (Rail 13+) | Autopilot sequencer | "Wait 10 min then do step B" | `Date.now() - stepStartedAtMs ≥ holdMs` |
| **Heartbeat** (observability) | Agent gateway / cron-like `/api/tool` probes | "Ping every 60s to confirm the bot is alive" | Simple `setInterval(60000)` |

All of them read `Date.now()` — which is the OS clock that
`useMasterClock` also reports as `local`. If the OS clock is wrong, the
master clock surfaces drift against Solana (amber color / `Δ` badge);
operators are expected to fix system time, **not** to hack an offset into
individual timers.

---

## Why each timer needs its own `setInterval`

Short answer: **the master clock ticks once per render, not once per
millisecond.** React components can only visually update when their hook
re-renders. So a countdown label ("3m 42s") needs a 1 Hz repaint to look
alive, and the repaint driver is separate from the *fire* driver.

Two distinct responsibilities, two distinct intervals:

1. **Fire driver** — decides *when* a timer fires side effects (toasts,
   notifications, phone push). Lives inside `useClockTimers()` in
   `apps/ops-console/lib/clock-timers.ts`. Runs at 1 Hz, reference-counted
   (one driver per tab no matter how many panels mount the hook),
   compares `Date.now()` to each timer's `nextFireMs`.

2. **UI tick driver** — forces a re-render so the countdown label
   updates visually. Lives inside `components/ClockTimers.tsx` (the
   `useState(0)` + `setInterval(() => setTick(...), 1000)` pattern).
   Also 1 Hz, purely cosmetic. If you yank it the alarms still fire,
   just the `"3m 42s"` text freezes.

Both drivers read the exact same `Date.now()`. The fire driver runs
even if the Timers sub-tab is not the active tab — mounting
`UserAlertsPanel` or `AutopilotPanel` starts it because both panels
call `useClockTimers()`.

---

## The "timed swap" scenario

> *"a timed swap after 10 mins — even though its running its own 10
> minutes, its inner clock is the master"*

Exactly right. Here's how a 10-minute hold step works:

1. Sequencer enters a `hold` step at `t0 = Date.now()`, storing
   `stepStartedAtMs: t0` and `holdMs: 600_000`.
2. The sequencer's 1 Hz evaluator wakes up (driven by whatever bot-loop
   cadence we're running — currently tied to the price-tick stream, but
   can be backed by `setInterval` too) and checks:
   `Date.now() - stepStartedAtMs >= holdMs`.
3. When true, it transitions to the next step.

At no point does the sequencer maintain its own "9 minutes 42 seconds
remaining" counter. It holds a **start timestamp** and a **duration**.
The remaining time is always `holdMs - (Date.now() - stepStartedAtMs)`
at the moment you ask. This is important for three reasons:

- Tab sleep, dev-tools open, GC pauses — none of them can "skip" time
  because we anchor on absolute timestamps.
- If the operator saves a bot snapshot, closes the tab, and reopens it
  90 seconds later, the sequencer resumes with 8m 30s remaining, not
  10m 0s, because `stepStartedAtMs` survives in state.
- All math happens in UTC milliseconds. The master clock's ET/UTC/SOL
  *display* is a presentation concern; durations don't care about
  zones.

---

## How `solanaEstimated` interacts with timers

**Short answer:** it doesn't. Timers measure against `Date.now()` (the OS
clock), not against Solana time. When `solanaEstimated === true`, the
master clock *UI* shows a `~` prefix and amber color to tell you the
Solana side hasn't confirmed yet — but the *timer fire logic* is
independent. If you scheduled an alarm at 14:30 ET, it'll fire when the
OS thinks it's 14:30 regardless of Solana RPC health.

If you need a deadline in **Solana time** (unusual but possible, e.g.
"close this position at slot 280 million"), read `state.sync.slot` and
schedule against it. That code path doesn't exist yet — if/when we add
slot-based deadlines, they'll live in their own scheduler alongside
wall-clock timers.

---

## Adding a new kind of timer

Checklist:

- [ ] Decide the unit: wall-clock ms, Solana slot, price tick, or event count.
- [ ] Anchor on an **absolute** start value + duration, never a decrementing counter.
- [ ] Reuse the reference-counted 1 Hz fire driver pattern from
      `lib/clock-timers.ts` if you need toast/notification side effects.
- [ ] Reuse the `setTick` pattern from `components/ClockTimers.tsx` if
      you need a live-updating UI label.
- [ ] Persist anchor timestamps to `localStorage` (or Supabase) so the
      timer survives a reload — same approach as `kt.clockTimers.v1`.
- [ ] Document the interaction with `Date.now()` / master clock in this
      file.

---

## Quick ops cheat sheet

| Question | Answer |
|----------|--------|
| Is the clock synced to Solana? | Yes — polled every 30s; drift shown as `Δ ±<seconds>s` on the SOL row |
| What happens if RPC is down? | Clock falls back to OS time + `~` prefix + amber color. Timers keep firing on OS time. |
| Do timers pause when the tab is in the background? | No — `setInterval` throttles to ~1 Hz in most browsers even in background tabs. If a fire is missed, it will fire on the next tick once the tab resumes (we don't replay missed fires from localStorage on reload — we roll them forward one day). |
| Can I arm a timer from the agent? | Not yet — agent tool calls for timer CRUD are Rail 11.B on the roadmap. For now use the UI. |
| Where are timers persisted? | `localStorage['kt.clockTimers.v1']` and `['kt.clockTimers.history.v1']`. Not synced to Supabase (intentionally — they're per-browser). |
