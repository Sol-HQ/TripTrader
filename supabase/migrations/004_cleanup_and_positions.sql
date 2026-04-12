-- ──────────────────────────────────────────────────────
-- Cleanup stale Birdeye / candle-engine settings,
-- and add positions table for trade tracking.
-- ──────────────────────────────────────────────────────

-- Remove stale settings from the old Birdeye API integration
-- (chart is now iframe-based via Birdeye/DexScreener/GeckoTerminal)
delete from bot_settings where key in (
  'birdeye_plan',
  'birdeye_rps_override',
  'birdeye_ohlcv_poll_ms',
  'credit_warn_threshold',
  'credit_stop_threshold',
  'candle_flush_interval_ms'
);

-- ── Positions ──────────────────────────────────────────
-- Tracks open and closed positions for portfolio display
-- and P/L calculation.
create table if not exists positions (
  id uuid primary key default gen_random_uuid(),
  token_mint text not null,
  symbol text not null,
  side text not null check (side in ('long','short')),
  entry_price numeric not null,
  current_price numeric,
  amount numeric not null,
  amount_usd numeric,
  status text not null default 'open' check (status in ('open','closed')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  pnl_usd numeric,
  pnl_pct numeric,
  execution_id uuid references execution_attempts(id),
  created_at timestamptz not null default now()
);

alter table positions enable row level security;

-- Ensure SOL is in the watchlist
insert into watchlists (token_mint, symbol, token_tier, auto_trade_allowed)
values ('So11111111111111111111111111111111111111112', 'SOL', 'A', false)
on conflict (token_mint) do nothing;
