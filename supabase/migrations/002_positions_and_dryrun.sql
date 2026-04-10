-- 002: Add positions table + dry_run flag on execution_attempts
-- Tracks open/closed positions for PnL tracking and portfolio state.

create table if not exists positions (
  id uuid primary key default gen_random_uuid(),
  token_mint text not null,
  symbol text not null,
  side text not null check (side in ('long','short')),
  entry_price numeric not null,
  size numeric not null,
  entry_time timestamptz not null default now(),
  exit_price numeric,
  exit_time timestamptz,
  pnl_usd numeric,
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Index for quick lookup of open positions
create index if not exists idx_positions_open
  on positions (token_mint)
  where status = 'open';

-- Add dry_run flag to execution_attempts so we can distinguish
-- paper trades from real ones
alter table execution_attempts
  add column if not exists dry_run boolean not null default true;
