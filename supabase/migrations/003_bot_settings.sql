-- ──────────────────────────────────────────────────────
-- Bot Settings — persisted configuration for plan tiers,
-- rate-limit overrides, and operational preferences.
-- ──────────────────────────────────────────────────────

create table if not exists bot_settings (
  key   text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Seed defaults for all tunable knobs
insert into bot_settings (key, value) values
  -- Plan selections (keys into the plans.ts lookup tables)
  ('helius_plan',       '"developer"'),
  ('birdeye_plan',      '"standard"'),
  ('jupiter_plan',      '"basic"'),
  ('supabase_plan',     '"free"'),

  -- User-set RPS caps (null = use plan default)
  ('helius_rps_override',  'null'),
  ('birdeye_rps_override', 'null'),
  ('jupiter_rps_override', 'null'),

  -- Credit budget safety thresholds (fraction 0–1)
  ('credit_warn_threshold', '0.75'),
  ('credit_stop_threshold', '0.95'),

  -- Data retention
  ('retention_hours',        '36'),
  ('candle_flush_interval_ms', '60000'),

  -- Polling intervals (ms) — how often to poll each API
  ('birdeye_ohlcv_poll_ms',  '30000'),   -- 30s (safe for 1 rps)
  ('jupiter_price_poll_ms',  '15000'),   -- 15s (Jupiter caches for 15s anyway)
  ('helius_health_poll_ms',  '60000'),   -- 60s health check

  -- Execution settings
  ('execution_mode',      '"observe"'),  -- observe | alert | auto
  ('dry_run',             'true'),       -- never send real trades without explicit opt-in
  ('max_trade_size_sol',  '0.1'),        -- max SOL per single trade (safety cap)
  ('slippage_bps',        '50'),         -- 0.5% default slippage

  -- Observability
  ('log_level',           '"info"')      -- debug | info | warn | error
on conflict (key) do nothing;

-- Lock down: RLS enabled, no policies = service_role only
alter table bot_settings enable row level security;
