create extension if not exists pgcrypto;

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
