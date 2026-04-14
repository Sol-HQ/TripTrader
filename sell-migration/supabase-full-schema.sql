-- =============================================================
-- KnighTrader — Full Supabase Schema
-- Run this ONCE in the Supabase SQL Editor (supabase.com → SQL)
-- =============================================================
-- Combines migrations 001 through 007 into a single idempotent file.
-- Safe to re-run — uses IF NOT EXISTS / ON CONFLICT everywhere.
-- =============================================================

-- ── Extensions ────────────────────────────────────────────────
create extension if not exists pgcrypto;

-- ══════════════════════════════════════════════════════════════
-- 001: Core Trading Tables
-- ══════════════════════════════════════════════════════════════

create table if not exists watchlists (
  id uuid primary key default gen_random_uuid(),
  token_mint text not null unique,
  symbol text not null,
  token_tier text not null check (token_tier in ('A','B','C')),
  auto_trade_allowed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists strategy_rules (
  id uuid primary key default gen_random_uuid(),
  token_mint text not null,
  mode text not null check (mode in ('observe','alert','auto')),
  trigger_type text not null,
  threshold text not null,
  persistence_ms integer not null default 0,
  cooldown_ms integer not null default 0,
  max_notional_usd numeric,
  enabled boolean not null default true,
  action_type text not null default 'notify',
  action_payload jsonb,
  created_at timestamptz not null default now()
);

create table if not exists market_events (
  id bigserial primary key,
  token_mint text not null,
  event_type text not null,
  payload jsonb not null,
  observed_at timestamptz not null default now()
);

create table if not exists candles_1s (
  token_mint text not null,
  bucket_start timestamptz not null,
  open numeric not null,
  high numeric not null,
  low numeric not null,
  close numeric not null,
  volume_base numeric not null default 0,
  volume_quote numeric not null default 0,
  trade_count integer not null default 0,
  synthetic boolean not null default false,
  primary key (token_mint, bucket_start)
);

create table if not exists execution_attempts (
  id uuid primary key default gen_random_uuid(),
  token_mint text not null,
  side text not null check (side in ('buy','sell')),
  intent_reason text not null,
  order_payload jsonb,
  signed_tx_base64 text,
  signature text,
  status text not null default 'created',
  dry_run boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists incident_log (
  id uuid primary key default gen_random_uuid(),
  severity text not null,
  title text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ══════════════════════════════════════════════════════════════
-- 002: Agent Memory System
-- ══════════════════════════════════════════════════════════════

create table if not exists agent_conversations (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null default gen_random_uuid(),
  role text not null check (role in ('user','assistant','system')),
  content text not null,
  mode text not null default 'user' check (mode in ('user','dev')),
  provider text,
  model text,
  created_at timestamptz not null default now()
);

create index if not exists idx_agent_conv_session on agent_conversations(session_id, created_at);
create index if not exists idx_agent_conv_recent on agent_conversations(created_at desc);

create table if not exists agent_memories (
  id uuid primary key default gen_random_uuid(),
  category text not null default 'general',
  subject text not null,
  content text not null,
  importance integer not null default 5 check (importance between 1 and 10),
  source text not null default 'agent' check (source in ('agent','user','system')),
  tags text[] not null default '{}',
  recall_count integer not null default 0,
  last_recalled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_agent_mem_search on agent_memories
  using gin(to_tsvector('english', subject || ' ' || content));
create index if not exists idx_agent_mem_category on agent_memories(category);
create index if not exists idx_agent_mem_importance on agent_memories(importance desc);
create index if not exists idx_agent_mem_tags on agent_memories using gin(tags);

create table if not exists agent_context (
  id uuid primary key default gen_random_uuid(),
  context_type text not null check (context_type in (
    'project_state', 'trading_state', 'decision', 'user_preference', 'session_summary'
  )),
  title text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_agent_ctx_type on agent_context(context_type, created_at desc);

-- Trigger: auto-update updated_at on agent_memories
create or replace function update_agent_memory_timestamp()
returns trigger as $$
begin
  NEW.updated_at = now();
  return NEW;
end;
$$ language plpgsql;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_agent_memory_updated') then
    create trigger trg_agent_memory_updated
      before update on agent_memories
      for each row execute function update_agent_memory_timestamp();
  end if;
end $$;

-- ══════════════════════════════════════════════════════════════
-- 003: Bot Settings
-- ══════════════════════════════════════════════════════════════

create table if not exists bot_settings (
  key   text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

insert into bot_settings (key, value) values
  ('helius_plan',             '"developer"'),
  ('jupiter_plan',            '"free"'),
  ('supabase_plan',           '"free"'),
  ('helius_rps_override',     'null'),
  ('jupiter_rps_override',    'null'),
  ('retention_hours',         '36'),
  ('jupiter_price_poll_ms',   '15000'),
  ('helius_health_poll_ms',   '60000'),
  ('execution_mode',          '"observe"'),
  ('dry_run',                 'true'),
  ('max_trade_size_sol',      '0.1'),
  ('slippage_bps',            '50'),
  ('log_level',               '"info"')
on conflict (key) do nothing;

alter table bot_settings enable row level security;

-- ══════════════════════════════════════════════════════════════
-- 004: Positions
-- ══════════════════════════════════════════════════════════════

create table if not exists positions (
  id uuid primary key default gen_random_uuid(),
  token_mint text not null,
  symbol text not null,
  side text not null check (side in ('long','short')),
  entry_price numeric not null,
  current_price numeric,
  amount numeric not null,
  amount_usd numeric,
  size numeric,
  entry_time timestamptz,
  exit_price numeric,
  exit_time timestamptz,
  status text not null default 'open' check (status in ('open','closed')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  pnl_usd numeric,
  pnl_pct numeric,
  execution_id uuid references execution_attempts(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_positions_open on positions (token_mint) where status = 'open';
create index if not exists idx_positions_status on positions (status);

alter table positions enable row level security;

-- Seed SOL into watchlist
insert into watchlists (token_mint, symbol, token_tier, auto_trade_allowed)
values ('So11111111111111111111111111111111111111112', 'SOL', 'A', false)
on conflict (token_mint) do nothing;

-- ══════════════════════════════════════════════════════════════
-- 005: Trading Engine Indexes
-- ══════════════════════════════════════════════════════════════

create index if not exists idx_execution_attempts_token_status
  on execution_attempts (token_mint, status);
create index if not exists idx_strategy_rules_token_enabled
  on strategy_rules (token_mint, enabled);

-- ══════════════════════════════════════════════════════════════
-- 006: Agent Task Queue
-- ══════════════════════════════════════════════════════════════

create table if not exists agent_tasks (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  source_machine  text not null,
  source_agent    text not null default 'operator',
  task_type       text not null,
  command         text,
  description     text,
  status          text not null default 'pending',
  claimed_by      text,
  claimed_at      timestamptz,
  started_at      timestamptz,
  completed_at    timestamptz,
  exit_code       integer,
  stdout          text,
  stderr          text,
  error_message   text,
  heartbeat_at    timestamptz,
  timeout_ms      integer default 300000
);

create index if not exists idx_agent_tasks_status
  on agent_tasks (status) where status in ('pending', 'running');

-- Auto-update updated_at
create or replace function update_agent_tasks_updated_at()
returns trigger as $$ begin NEW.updated_at = now(); return NEW; end; $$ language plpgsql;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_agent_tasks_updated_at') then
    create trigger trg_agent_tasks_updated_at
      before update on agent_tasks
      for each row execute function update_agent_tasks_updated_at();
  end if;
end $$;

alter table agent_tasks enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where policyname = 'agent_tasks_service_only') then
    create policy agent_tasks_service_only on agent_tasks
      for all using (auth.role() = 'service_role')
      with check (auth.role() = 'service_role');
  end if;
end $$;

-- Atomic task claiming function
create or replace function claim_next_task(machine_name text)
returns setof agent_tasks as $$
  update agent_tasks
  set status = 'claimed', claimed_by = machine_name, claimed_at = now()
  where id = (
    select id from agent_tasks
    where status = 'pending'
    order by created_at
    limit 1
    for update skip locked
  )
  returning *;
$$ language sql;

-- ══════════════════════════════════════════════════════════════
-- Done. All tables, indexes, triggers, and RLS policies created.
-- ══════════════════════════════════════════════════════════════
