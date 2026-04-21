-- Migration 014: Trade journal + performance metrics
-- Depends on: 013 (OODA cycles, memory tiers, wallet snapshots)

-- Trade journal — full execution context + outcomes
create table if not exists trade_journal (
  id uuid primary key default gen_random_uuid(),

  -- Identification
  execution_id uuid references execution_attempts(id),
  ooda_cycle_id uuid,                  -- links to the OODA cycle that triggered this trade
  rule_id uuid references strategy_rules(id),

  -- What was traded
  token_mint text not null,
  token_symbol text,
  side text not null check (side in ('buy','sell')),
  intent_reason text not null,         -- rule_trigger, dca, manual, stop_loss, take_profit, trailing_stop

  -- Entry
  entry_price numeric not null,
  entry_amount_sol numeric not null,
  entry_amount_token numeric,
  entry_slippage_bps integer,
  entry_signature text,
  entry_slot bigint,
  entry_at timestamptz not null default now(),

  -- Exit (null while position is open)
  exit_price numeric,
  exit_amount_sol numeric,
  exit_amount_token numeric,
  exit_slippage_bps integer,
  exit_signature text,
  exit_slot bigint,
  exit_reason text,                    -- take_profit, stop_loss, trailing_stop, manual, rule_trigger
  exit_at timestamptz,

  -- P&L
  pnl_sol numeric,                     -- absolute P&L in SOL
  pnl_pct numeric,                     -- percentage return
  fees_sol numeric not null default 0, -- total fees paid (priority + platform)
  net_pnl_sol numeric,                 -- pnl_sol - fees_sol

  -- Decision context (snapshot at time of trade)
  confidence integer,
  execution_mode text,                 -- observe, alert, paper, auto
  cascade_level integer,               -- drawdown cascade level at time of trade
  daily_pnl_before numeric,            -- daily running P&L before this trade
  position_count_before integer,       -- open positions before this trade

  -- Metadata
  execution_backend text,              -- jupiter, helius_sender
  paper_trade boolean not null default false,
  notes text,                          -- operator notes, AI analysis
  metadata jsonb not null default '{}'::jsonb,

  -- Timestamps
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_trade_journal_token on trade_journal(token_mint, created_at desc);
create index if not exists idx_trade_journal_rule on trade_journal(rule_id, created_at desc);
create index if not exists idx_trade_journal_side on trade_journal(side, created_at desc);
-- Postgres rejects `(created_at::date)` here because the timestamptz→date
-- cast depends on session TimeZone and therefore isn't IMMUTABLE. Wrapping
-- in timezone('UTC', …) gives an immutable `timestamp` which casts to
-- `date` cleanly. Daily-rollup queries use the same expression so the
-- index is still usable by the planner.
create index if not exists idx_trade_journal_day
  on trade_journal (((timezone('UTC', created_at))::date));
create index if not exists idx_trade_journal_paper on trade_journal(paper_trade) where paper_trade = true;

-- Performance metrics — aggregated per rule, per token, per day
create table if not exists performance_metrics (
  id uuid primary key default gen_random_uuid(),

  -- Dimensions
  metric_date date not null,
  token_mint text,                     -- null = portfolio-level
  rule_id uuid references strategy_rules(id),  -- null = all rules
  trigger_type text,                   -- null = all triggers

  -- Trade counts
  total_trades integer not null default 0,
  winning_trades integer not null default 0,
  losing_trades integer not null default 0,
  paper_trades integer not null default 0,

  -- P&L
  gross_pnl_sol numeric not null default 0,
  total_fees_sol numeric not null default 0,
  net_pnl_sol numeric not null default 0,
  best_trade_pnl_sol numeric,
  worst_trade_pnl_sol numeric,

  -- Percentages
  win_rate numeric,                    -- winning / total
  avg_pnl_pct numeric,
  max_drawdown_pct numeric,

  -- Timing
  avg_hold_duration_s integer,
  total_volume_sol numeric not null default 0,

  -- Confidence tracking
  avg_confidence integer,
  trades_above_70_confidence integer not null default 0,
  trades_below_50_confidence integer not null default 0,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Prevent duplicate metrics for same dimension+date
  unique(metric_date, token_mint, rule_id, trigger_type)
);

create index if not exists idx_perf_metrics_date on performance_metrics(metric_date desc);
create index if not exists idx_perf_metrics_token on performance_metrics(token_mint, metric_date desc);
create index if not exists idx_perf_metrics_rule on performance_metrics(rule_id, metric_date desc);

-- Daily PnL summary RPC — fast daily rollup query
create or replace function get_daily_pnl(
  target_date date default current_date,
  include_paper boolean default false
)
returns table(
  trade_count bigint,
  win_count bigint,
  loss_count bigint,
  gross_pnl numeric,
  total_fees numeric,
  net_pnl numeric,
  win_rate numeric,
  best_trade numeric,
  worst_trade numeric
)
language sql
stable
as $$
  select
    count(*) as trade_count,
    count(*) filter (where net_pnl_sol > 0) as win_count,
    count(*) filter (where net_pnl_sol < 0) as loss_count,
    coalesce(sum(pnl_sol), 0) as gross_pnl,
    coalesce(sum(fees_sol), 0) as total_fees,
    coalesce(sum(net_pnl_sol), 0) as net_pnl,
    case when count(*) > 0
      then round(count(*) filter (where net_pnl_sol > 0)::numeric / count(*)::numeric, 4)
      else 0
    end as win_rate,
    max(net_pnl_sol) as best_trade,
    min(net_pnl_sol) as worst_trade
  from trade_journal
  where (timezone('UTC', created_at))::date = target_date
    and exit_at is not null
    and (include_paper or paper_trade = false);
$$;

-- Rule performance RPC — per-rule metrics for the LEARN phase
create or replace function get_rule_performance(
  target_rule_id uuid,
  lookback_days integer default 30
)
returns table(
  total_trades bigint,
  win_count bigint,
  loss_count bigint,
  win_rate numeric,
  avg_pnl_pct numeric,
  total_pnl_sol numeric,
  avg_confidence numeric,
  avg_hold_s numeric
)
language sql
stable
as $$
  select
    count(*) as total_trades,
    count(*) filter (where net_pnl_sol > 0) as win_count,
    count(*) filter (where net_pnl_sol < 0) as loss_count,
    case when count(*) > 0
      then round(count(*) filter (where net_pnl_sol > 0)::numeric / count(*)::numeric, 4)
      else 0
    end as win_rate,
    round(avg(pnl_pct), 4) as avg_pnl_pct,
    coalesce(sum(net_pnl_sol), 0) as total_pnl_sol,
    round(avg(confidence), 1) as avg_confidence,
    round(avg(extract(epoch from (exit_at - entry_at))), 0) as avg_hold_s
  from trade_journal
  where rule_id = target_rule_id
    and exit_at is not null
    and created_at > now() - (lookback_days || ' days')::interval;
$$;
