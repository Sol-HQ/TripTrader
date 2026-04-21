# Supabase Migrations — Agent Playbook

> **Principle.** Writing a migration file is only half the job. An agent with
> Supabase MCP access or a linked `supabase` CLI **must apply the migration
> itself** and verify it landed. Asking the operator to "please apply 017"
> is a failure state — the pipeline exists specifically so agents close the
> loop automatically.

This document is the canonical "how do I apply a schema change" reference for
every agent on this repo (Cursor, Copilot, the forthcoming TEO dev agent
via agent-gateway, any future surface).

## Decision tree

```
Need a schema change?
 │
 ├─ Is it DDL (create/alter/drop table, function, index, trigger)?
 │   └─ yes → write a new migration file (see §1)
 │            apply via CLI or MCP (see §2)
 │            verify (see §3)
 │
 └─ Is it a one-off data fix (update/insert that needs history)?
     └─ yes → same flow — make it a migration file, idempotent,
              guarded by `where ... is null` / `on conflict do nothing`
              so re-applying is safe.
```

Ad-hoc writes via a live psql session are fine for debugging but **must**
still be backed by a migration file afterward so the next database rebuild
ends up in the same state.

## §1 Authoring a new migration

1. Find the next number. List the `supabase/migrations/` folder and pick
   the next three-digit sequence. Current head: see last filename.
2. Create the file with a descriptive snake_case name:
   `supabase/migrations/NNN_what_it_does.sql`.
3. Put a block comment at the top: migration number, date (ET), session/
   author, brief rationale, and **which prior migrations it depends on**.
4. Every DDL statement should be idempotent:
   - `create table if not exists`
   - `alter table ... add column if not exists`
   - `create index if not exists`
   - `create or replace function`
   - `drop trigger if exists` then `create trigger`
5. Every data statement should be guarded so re-running is a no-op
   (`where col is null`, `on conflict do nothing`, `on conflict update set`).
6. For indexes on timestamp expressions, remember the immutability rule —
   `created_at::date` is NOT immutable (session TZ dependent). Use
   `(timezone('UTC', created_at))::date` instead. Migration 014 hit this
   exact trap.
7. For every new Postgres function in the `public` schema, pin the
   search_path or pair the migration with a follow-up ALTER:
   ```sql
   alter function public.your_fn(arg types)
     set search_path = public, pg_temp;
   ```
   Without this, the Supabase advisor flags it as `function_search_path_mutable`.
   Migration 019 backfilled search_path for every function we had missed.

## §2 Applying a migration

**Prefer in this order:**

### 2a. Supabase CLI, linked project (authoritative)

```powershell
# From repo root. Project is already linked — see supabase/.temp/project-ref.
supabase db push --linked --include-all
```

The CLI:
- connects to the remote Supabase project,
- lists pending migrations (anything in `supabase/migrations/` not in the
  remote `_supabase_migrations` table),
- prompts for confirmation (use `--yes` in CI),
- applies them in order,
- fails fast on any error and leaves the partial state for inspection.

This is the path Session 10 used to apply migrations 013–019 in one shot.

### 2b. Supabase MCP — `apply_migration`

Only works if the MCP server is configured for **write** access. Current
Cursor setup authenticates as `supabase_read_only_user` by default, which
means `apply_migration` and any writing `execute_sql` return

> `Cannot apply migration in read-only mode.`

To enable writes, the operator must flip the read-only flag in the Cursor
MCP setting for Supabase (or launch the MCP server with the
`--read-write` / OAuth admin scope). Once that's done, the flow is:

```json
// pseudo-invocation
CallMcpTool supabase apply_migration {
  "name": "descriptive_snake_case",
  "query": "<SQL body, no comments on the first line>"
}
```

The MCP inserts a row into `_supabase_migrations` automatically, same as the
CLI. **Do not call `apply_migration` locally while iterating** — it burns a
history row on every call. Iterate with `execute_sql`, then either hand the
final SQL to the CLI or one clean `apply_migration` call.

### 2c. Direct psql / pooler URL

The pooler URL lives in `supabase/.temp/pooler-url` with a `[YOUR-PASSWORD]`
placeholder. An operator with the DB password can connect via `psql` and
apply SQL directly. Agents should not request the password — use 2a.

## §3 Verification

Every migration session must end with all three checks:

1. **List migrations.**
   ```powershell
   # via CLI
   supabase migration list --linked
   ```
   or via MCP `list_migrations`. Confirm the new number is in the remote
   list.

2. **Probe the change.** Run an `execute_sql` (read-only mode is fine for
   probing) that would have failed before:
   ```sql
   -- for a column add:
   select column_name, data_type, is_nullable
     from information_schema.columns
    where table_schema = 'public' and table_name = 'watchlists'
    order by ordinal_position;

   -- for a function add/alter:
   select proname, pg_get_function_identity_arguments(oid) as args
     from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname = 'your_fn';
   ```

3. **Run advisors.** `get_advisors type=security` **and**
   `get_advisors type=performance`. Any new WARN or ERROR that your
   migration caused must be addressed before closing the session.
   Existing INFO advisors (like `rls_enabled_no_policy` on service-role
   tables) are acceptable and documented as intended.

## Known migration-family ground rules (this repo)

- **Never enable RLS on a table meant for service_role only without also
  adding a policy.** The bare "RLS enabled, no policy" state is the
  current pattern in this repo (by design — everything goes through the
  service-role `supabaseAdmin` client). It generates INFO-level advisors
  that can be ignored.
- **Avoid `NEXT_PUBLIC_` variables for anything that interacts with DB
  writes.** Writes always flow through the server routes, never the
  browser.
- **Foreign keys to `agent_context`, `strategy_rules`, `execution_attempts`
  are the load-bearing ones.** Migrations that drop or rename them must
  explicitly update every referencing table in the same file.

## Quick reference — this repo's migration inventory

| # | Name | What |
|---|------|------|
| 001 | initial_schema | watchlists, strategy_rules, market_events, candles_1s, execution_attempts, incident_log |
| 002 | agent_memory | agent_memories table + timestamp trigger |
| 003 | bot_settings | bot_settings KV table |
| 004 | cleanup_and_positions | positions table + SOL seed into watchlists |
| 005 | trading_engine | trading config |
| 006 | agent_tasks | agent_tasks + `claim_next_task()` / `expire_stale_tasks()` |
| 008 | drop_unused_tables | cleanup |
| 009 | execution_backend | execution backend config |
| 010 | retention_and_purge | `purge_old_data()` + `retention_preview()` |
| 011 | pipeline_health | `data_pipeline_health()` view |
| 012 | slippage_reserve_clock | slippage & SOL reserve config |
| 013 | ooda_memory_tiers | OODA cycles + memory category/importance/expiry + wallet_snapshots |
| 014 | trade_journal_pnl | trade_journal + `get_daily_pnl()` / `get_rule_performance()` + performance_metrics |
| 015 | permission_audit | permission_audit + permission_policies + `check_permission()` |
| 016 | client_nonce_idempotency | client_nonce table + trigger |
| 017 | watchlist_token_metadata | watchlists.{name,decimals,logo_uri,metadata_source,updated_at} + touch trigger |
| 018 | watchlist_metadata_backfill | populate existing rows' decimals/name/metadata_source |
| 019 | function_search_path_hardening | pin search_path on every public-schema function |

## Agent-specific notes

- **Cursor Opus 4.7 (this agent)** — use `supabase db push --linked` via the
  Shell tool. The CLI picks up the linked project from `supabase/.temp/`.
  Verified working Session 10.
- **TEO dev agent via agent-gateway** (in development) — when complete,
  this agent will own the "apply my pending migration" operation from the
  operator chat. The gateway already has a direct-tool endpoint (Session 8);
  the migration tool should be added as a whitelisted `project.apply_migration`
  that shells out to `supabase db push --linked --include-all --yes` from
  the repo root on TEO and streams output back. Same three verification
  steps apply.
- **Future Copilot or any other agent** — follow this doc. The failure mode
  to avoid is "write the migration, commit it, ask the operator to apply
  it." That loop is what this doc exists to eliminate.
