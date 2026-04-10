# Service boundaries

> Architecture decision (April 2026): The original microservice stubs (ingest-worker,
> market-engine, execution-engine) were collapsed into a single `trading-bot` service.
> This reduces IPC latency, simplifies deployment, and matches the single-operator
> local-execution model. The modular folder structure preserves clean separation of
> concerns without the overhead of separate processes.

## trading-bot (consolidated service)

### ingest/ — Helius stream module

- Owns Helius Enhanced WSS subscriptions and reconnect logic.
- Emits normalized trade events into the candle engine.
- Must not place trades.

### market/ — Candle engine module

- Owns in-memory 1s candle construction and ring-buffer retention.
- Feeds candle data to the rule engine on every trade event.
- Periodically flushes candles to Supabase for persistence and replay.

### rules/ — Rule engine module

- Owns deterministic trigger evaluation (price_drop_pct, price_rise_pct, volume_surge).
- Emits alerts or execution intents based on Supabase-stored rules.
- Must remain deterministic — no AI in the hot path.

### execution/ — Jupiter execution module

- Owns Jupiter order/build flow (Phase 1: dry-run/log only).
- Must not source raw market truth from Jupiter.

### state/ — Supabase persistence module

- Owns durable state: watchlists, rules, candles, alerts, positions.
- Handles startup purge of stale data and periodic batch flushes.
- Remains off the lowest-latency path (async writes only).

## supabase (external)

- Hosted Postgres for persistent state, replay data, alerts, and operator config.
- RLS enforced. Service-role key used by bot only.
