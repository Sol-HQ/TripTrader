-- ─────────────────────────────────────────────────────────────
-- 019_function_search_path_hardening.sql   (2026-04-21, Session 10)
--
-- Closes `function_search_path_mutable` WARN advisors on every
-- public schema function. Without an explicit search_path, a
-- malicious object in a user-controllable schema could shadow
-- system functions or operators that the function body relies
-- on. Pinning search_path to `public, pg_temp` is the Supabase
-- recommended fix.
--
-- All functions below already exist (created in migrations
-- 002/006/010/011/013/014/015/017). We use `alter function ...
-- set search_path` which is idempotent.
-- ─────────────────────────────────────────────────────────────

-- 002 — agent memory timestamp bump
alter function public.update_agent_memory_timestamp()
  set search_path = public, pg_temp;

-- 006 — agent task claim/expire
alter function public.update_agent_tasks_updated_at()
  set search_path = public, pg_temp;

alter function public.claim_next_task(text)
  set search_path = public, pg_temp;

alter function public.expire_stale_tasks()
  set search_path = public, pg_temp;

-- 010 — retention + purge
alter function public.purge_old_data()
  set search_path = public, pg_temp;

alter function public.retention_preview()
  set search_path = public, pg_temp;

-- 011 — pipeline health
alter function public.data_pipeline_health()
  set search_path = public, pg_temp;

-- 013 — OODA + memory tiering
alter function public.expire_inferred_memories()
  set search_path = public, pg_temp;

alter function public.set_inferred_expiry()
  set search_path = public, pg_temp;

alter function public.purge_old_ooda_cycles(integer)
  set search_path = public, pg_temp;

-- 014 — trade journal RPCs
alter function public.get_daily_pnl(date, boolean)
  set search_path = public, pg_temp;

alter function public.get_rule_performance(uuid, integer)
  set search_path = public, pg_temp;

-- 015 — permission audit
alter function public.check_permission(text, text, text, text, text)
  set search_path = public, pg_temp;

alter function public.purge_old_permission_audit(integer)
  set search_path = public, pg_temp;

-- 017 — watchlist updated_at touch trigger
alter function public.watchlists_touch_updated_at()
  set search_path = public, pg_temp;
