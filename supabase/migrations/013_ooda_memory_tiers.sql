-- Migration 013: OODA cycles + memory tier system + wallet snapshots
-- Depends on: 012 (slippage, SOL reserve, expanded trading config)

-- OODA cycle tracking — every phase of every cycle logged
create table if not exists ooda_cycles (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null,              -- groups phases of same cycle
  phase text not null check (phase in ('observe','orient','decide','act','learn')),
  token_mint text,
  source text,                         -- helius_wss, jupiter_poll, rule_engine, etc.
  trigger_type text,                   -- for decide phase
  rule_id uuid references strategy_rules(id),
  confidence integer check (confidence >= 0 and confidence <= 100),
  action text,                         -- skip, observe, alert, paper, execute
  blocked_by text,                     -- what guardrail blocked (if any)
  detail text,                         -- human-readable summary
  latency_ms integer,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_ooda_cycles_cycle_id on ooda_cycles(cycle_id);
create index if not exists idx_ooda_cycles_phase on ooda_cycles(phase, created_at desc);
create index if not exists idx_ooda_cycles_token on ooda_cycles(token_mint, created_at desc);

-- Add memory tier column to agent_memories
alter table agent_memories
  add column if not exists category text not null default 'learned'
    check (category in ('known','learned','inferred'));

alter table agent_memories
  add column if not exists importance integer not null default 5
    check (importance >= 1 and importance <= 10);

alter table agent_memories
  add column if not exists expires_at timestamptz;

alter table agent_memories
  add column if not exists promoted_from uuid references agent_memories(id);

alter table agent_memories
  add column if not exists demoted_at timestamptz;

-- Memory promotion audit trail
create table if not exists memory_promotions (
  id uuid primary key default gen_random_uuid(),
  memory_id uuid not null references agent_memories(id),
  from_category text not null check (from_category in ('known','learned','inferred')),
  to_category text not null check (to_category in ('known','learned','inferred')),
  reason text not null,
  confirming_observations integer not null default 0,
  promoted_by text not null default 'system', -- system | operator
  created_at timestamptz not null default now()
);

create index if not exists idx_memory_promotions_memory on memory_promotions(memory_id);

-- Wallet snapshots — periodic balance captures for PnL tracking
create table if not exists wallet_snapshots (
  id uuid primary key default gen_random_uuid(),
  wallet_address text not null,
  wallet_type text not null check (wallet_type in ('trading','funding','cold','browser')),
  sol_balance numeric not null,
  token_balances jsonb not null default '[]'::jsonb,  -- [{mint, symbol, amount, usd_value}]
  total_usd_value numeric,
  snapshot_source text not null default 'scheduled',  -- scheduled | manual | pre_trade | post_trade
  created_at timestamptz not null default now()
);

create index if not exists idx_wallet_snapshots_wallet on wallet_snapshots(wallet_address, created_at desc);
create index if not exists idx_wallet_snapshots_type on wallet_snapshots(wallet_type, created_at desc);

-- Auto-expire INFERRED memories after 7 days
create or replace function expire_inferred_memories()
returns void
language plpgsql
security definer
as $$
begin
  update agent_memories
  set demoted_at = now()
  where category = 'inferred'
    and expires_at is not null
    and expires_at < now()
    and demoted_at is null;
end;
$$;

-- Set default expiration for new INFERRED memories
create or replace function set_inferred_expiry()
returns trigger
language plpgsql
as $$
begin
  if NEW.category = 'inferred' and NEW.expires_at is null then
    NEW.expires_at := now() + interval '7 days';
  end if;
  return NEW;
end;
$$;

drop trigger if exists trg_set_inferred_expiry on agent_memories;
create trigger trg_set_inferred_expiry
  before insert on agent_memories
  for each row execute function set_inferred_expiry();

-- Data retention: OODA cycles older than 30 days get purged
-- (can be called from the existing purge_old_data cron)
create or replace function purge_old_ooda_cycles(retention_days integer default 30)
returns integer
language plpgsql
security definer
as $$
declare
  deleted_count integer;
begin
  delete from ooda_cycles
  where created_at < now() - (retention_days || ' days')::interval;
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
