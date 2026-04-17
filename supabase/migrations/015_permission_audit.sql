-- Migration 015: Permission audit trail + deny-first enforcement
-- Depends on: 014 (trade journal, performance metrics)

-- Permission audit log — every permission decision recorded
create table if not exists permission_audit (
  id uuid primary key default gen_random_uuid(),

  -- Who
  actor text not null,                 -- agent class, API route, cron job, operator
  actor_type text not null check (actor_type in ('agent','api','cron','operator','system')),

  -- What
  action text not null,                -- execute_trade, modify_rule, expand_allowlist, change_setting, etc.
  resource text not null,              -- token_mint, rule_id, setting_key, etc.
  resource_type text not null,         -- trade, rule, setting, token, wallet, migration

  -- Decision
  decision text not null check (decision in ('allow','deny','escalate')),
  reason text not null,                -- why allowed or denied
  policy_ref text,                     -- which policy doc/rule made the decision

  -- Context
  request_payload jsonb,               -- what was requested (sanitized — no secrets)
  risk_level text check (risk_level in ('low','medium','high','critical')),
  requires_approval boolean not null default false,
  approved_by text,                    -- operator wallet or 'auto' for pre-approved actions
  approved_at timestamptz,

  -- Metadata
  ip_address text,                     -- request origin (for API calls)
  session_id text,                     -- ties to agent_context session
  metadata jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now()
);

create index if not exists idx_perm_audit_actor on permission_audit(actor, created_at desc);
create index if not exists idx_perm_audit_action on permission_audit(action, created_at desc);
create index if not exists idx_perm_audit_decision on permission_audit(decision, created_at desc);
create index if not exists idx_perm_audit_resource on permission_audit(resource_type, resource, created_at desc);
create index if not exists idx_perm_audit_risk on permission_audit(risk_level, created_at desc)
  where risk_level in ('high','critical');

-- Permission policies — deny-first rule set
create table if not exists permission_policies (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text not null,

  -- Matching
  action_pattern text not null,        -- glob pattern: execute_trade, modify_rule.*, *
  resource_pattern text not null,      -- glob pattern: token:*, rule:uuid, setting:*
  actor_pattern text not null,         -- glob pattern: agent:code, api:*, operator

  -- Decision
  effect text not null check (effect in ('allow','deny','escalate')),
  priority integer not null default 0, -- higher priority wins on conflict
  conditions jsonb,                    -- optional conditions: {max_amount, time_window, etc.}

  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Seed deny-first policies
insert into permission_policies (name, description, action_pattern, resource_pattern, actor_pattern, effect, priority)
values
  -- Default deny everything
  ('default_deny', 'Deny all actions unless explicitly allowed', '*', '*', '*', 'deny', 0),

  -- Allow agents to read
  ('agent_read', 'Agents can read any resource', 'read_*', '*', 'agent:*', 'allow', 10),

  -- Allow system to log
  ('system_log', 'System can write logs and metrics', 'write_log', '*', 'system', 'allow', 10),
  ('system_metrics', 'System can write performance metrics', 'write_metrics', '*', 'system', 'allow', 10),

  -- Allow API to execute pre-approved trades
  ('api_trade', 'API can execute trades within limits', 'execute_trade', 'token:*', 'api:trade/*', 'allow', 20),

  -- Escalate any token allowlist changes
  ('escalate_allowlist', 'Adding tokens requires operator approval', 'modify_allowlist', '*', '*', 'escalate', 30),

  -- Escalate any slippage increase
  ('escalate_slippage', 'Increasing slippage requires approval', 'modify_slippage', '*', '*', 'escalate', 30),

  -- Escalate schema changes
  ('escalate_schema', 'Schema changes require approval', 'modify_schema', '*', '*', 'escalate', 30),

  -- Operator can do anything
  ('operator_all', 'Operator has full access', '*', '*', 'operator', 'allow', 100)
on conflict (name) do nothing;

-- Check permission RPC — returns allow/deny/escalate for a given action
create or replace function check_permission(
  p_actor text,
  p_actor_type text,
  p_action text,
  p_resource text,
  p_resource_type text
)
returns text
language plpgsql
security definer
as $$
declare
  result text;
  matched_policy record;
begin
  -- Find highest-priority matching enabled policy
  select effect, name into matched_policy
  from permission_policies
  where enabled = true
    and (
      p_action like replace(replace(action_pattern, '*', '%'), '?', '_')
      or action_pattern = '*'
    )
    and (
      (p_actor_type || ':' || p_actor) like replace(replace(actor_pattern, '*', '%'), '?', '_')
      or actor_pattern = '*'
    )
    and (
      (p_resource_type || ':' || p_resource) like replace(replace(resource_pattern, '*', '%'), '?', '_')
      or resource_pattern = '*'
    )
  order by priority desc
  limit 1;

  result := coalesce(matched_policy.effect, 'deny');

  -- Log the decision
  insert into permission_audit (
    actor, actor_type, action, resource, resource_type,
    decision, reason, policy_ref
  ) values (
    p_actor, p_actor_type, p_action, p_resource, p_resource_type,
    result,
    'Matched policy: ' || coalesce(matched_policy.name, 'default_deny'),
    matched_policy.name
  );

  return result;
end;
$$;

-- Data retention: permission audit older than 90 days
create or replace function purge_old_permission_audit(retention_days integer default 90)
returns integer
language plpgsql
security definer
as $$
declare
  deleted_count integer;
begin
  delete from permission_audit
  where created_at < now() - (retention_days || ' days')::interval
    and risk_level not in ('high','critical');  -- keep high/critical forever
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
