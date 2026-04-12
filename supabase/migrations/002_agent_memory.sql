-- Agent Memory System
-- 3-layer persistent memory for the KnighTrader AI agent

-- 1. Conversation history — full recall of past chats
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

-- Index for fast session lookups and recent history
create index if not exists idx_agent_conv_session on agent_conversations(session_id, created_at);
create index if not exists idx_agent_conv_recent on agent_conversations(created_at desc);

-- 2. Long-term memory — learned facts, preferences, knowledge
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

-- Full-text search on memory content
create index if not exists idx_agent_mem_search on agent_memories
  using gin(to_tsvector('english', subject || ' ' || content));
create index if not exists idx_agent_mem_category on agent_memories(category);
create index if not exists idx_agent_mem_importance on agent_memories(importance desc);
create index if not exists idx_agent_mem_tags on agent_memories using gin(tags);

-- 3. Project context snapshots — auto-captured state the agent observes
create table if not exists agent_context (
  id uuid primary key default gen_random_uuid(),
  context_type text not null check (context_type in (
    'project_state',   -- codebase structure snapshots
    'trading_state',   -- portfolio/positions/rules snapshots
    'decision',        -- reasoning log: why agent recommended X
    'user_preference', -- learned user preferences
    'session_summary'  -- end-of-session summaries
  )),
  title text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_agent_ctx_type on agent_context(context_type, created_at desc);

-- Auto-cleanup: keep conversations for 90 days, context for 180 days
-- (memories are permanent — they're the agent's long-term brain)
-- Run via scheduled Supabase cron or manual cleanup

-- Helper: update updated_at on memory edits
create or replace function update_agent_memory_timestamp()
returns trigger as $$
begin
  NEW.updated_at = now();
  return NEW;
end;
$$ language plpgsql;

-- Only create trigger if it doesn't exist
do $$
begin
  if not exists (
    select 1 from pg_trigger where tgname = 'trg_agent_memory_updated'
  ) then
    create trigger trg_agent_memory_updated
      before update on agent_memories
      for each row execute function update_agent_memory_timestamp();
  end if;
end;
$$;
