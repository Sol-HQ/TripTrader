-- ──────────────────────────────────────────────────────
-- Trading engine enhancements: dry_run tracking,
-- strategy_rules action columns, and indexes.
-- ──────────────────────────────────────────────────────

-- Add dry_run flag to execution_attempts for audit trail
alter table execution_attempts
  add column if not exists dry_run boolean not null default true;

-- Add action columns to strategy_rules for rule-driven execution
-- action_type: what to do when rule triggers
-- action_payload: per-action config (amount, slippage, etc)
alter table strategy_rules
  add column if not exists action_type text not null default 'notify';
alter table strategy_rules
  add column if not exists action_payload jsonb;

-- Indexes for query performance
create index if not exists idx_execution_attempts_token_status
  on execution_attempts (token_mint, status);
create index if not exists idx_strategy_rules_token_enabled
  on strategy_rules (token_mint, enabled);
create index if not exists idx_positions_status
  on positions (status);
