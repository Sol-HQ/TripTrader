-- 010: Real data retention + purge RPC
--
-- BEFORE this migration there was a ghost `retention_hours` setting in
-- bot_settings but nothing consumed it in ops-console. The only consumer
-- (trading-bot service) was targeting tables that migration 008 dropped
-- (candles_1s, market_events). Meanwhile execution_attempts, incident_log,
-- agent_conversations, agent_context, and closed positions grew forever.
--
-- This migration wires retention to the tables that actually exist.
--
-- Retention buckets (all tunable via bot_settings, defaults below):
--   retention_hours            36h   — execution_attempts, incident_log
--   agent_conversation_days    90d   — agent chat history
--   agent_context_days         180d  — agent snapshots
--   closed_position_days       365d  — closed positions (P&L history)
--   agent_task_days            14d   — agent_tasks completed/failed rows
--
-- Call `SELECT * FROM purge_old_data();` to run the sweep.
-- Safe to run any time — only deletes rows older than the thresholds.

-- ── Seed the new retention knobs (idempotent) ──────────────
INSERT INTO bot_settings (key, value) VALUES
  ('agent_conversation_days', '90'),
  ('agent_context_days',      '180'),
  ('closed_position_days',    '365'),
  ('agent_task_days',         '14')
ON CONFLICT (key) DO NOTHING;

-- ── Drop any old version so signature changes are safe ────
DROP FUNCTION IF EXISTS purge_old_data();

-- ── Main purge function ───────────────────────────────────
CREATE OR REPLACE FUNCTION purge_old_data()
RETURNS TABLE (
  table_name  text,
  rows_purged bigint,
  cutoff      timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  retention_hours_v       int;
  agent_conv_days_v       int;
  agent_ctx_days_v        int;
  closed_pos_days_v       int;
  agent_task_days_v       int;

  cutoff_hot              timestamptz;  -- hot tables: exec attempts, incidents
  cutoff_agent_conv       timestamptz;
  cutoff_agent_ctx        timestamptz;
  cutoff_closed_pos       timestamptz;
  cutoff_agent_task       timestamptz;

  rows_deleted            bigint;
BEGIN
  -- Load tunables (with defaults if row absent)
  SELECT coalesce((value)::text::int, 36)   INTO retention_hours_v
    FROM bot_settings WHERE key = 'retention_hours';
  SELECT coalesce((value)::text::int, 90)   INTO agent_conv_days_v
    FROM bot_settings WHERE key = 'agent_conversation_days';
  SELECT coalesce((value)::text::int, 180)  INTO agent_ctx_days_v
    FROM bot_settings WHERE key = 'agent_context_days';
  SELECT coalesce((value)::text::int, 365)  INTO closed_pos_days_v
    FROM bot_settings WHERE key = 'closed_position_days';
  SELECT coalesce((value)::text::int, 14)   INTO agent_task_days_v
    FROM bot_settings WHERE key = 'agent_task_days';

  -- Clamp to sane minimums so an accidental 0 doesn't nuke history
  retention_hours_v  := greatest(retention_hours_v, 1);
  agent_conv_days_v  := greatest(agent_conv_days_v, 1);
  agent_ctx_days_v   := greatest(agent_ctx_days_v, 1);
  closed_pos_days_v  := greatest(closed_pos_days_v, 7);
  agent_task_days_v  := greatest(agent_task_days_v, 1);

  cutoff_hot        := now() - (retention_hours_v || ' hours')::interval;
  cutoff_agent_conv := now() - (agent_conv_days_v || ' days')::interval;
  cutoff_agent_ctx  := now() - (agent_ctx_days_v  || ' days')::interval;
  cutoff_closed_pos := now() - (closed_pos_days_v || ' days')::interval;
  cutoff_agent_task := now() - (agent_task_days_v || ' days')::interval;

  -- execution_attempts: never delete rows that still have an open position
  DELETE FROM execution_attempts ea
   WHERE ea.created_at < cutoff_hot
     AND NOT EXISTS (
       SELECT 1 FROM positions p
        WHERE p.execution_id = ea.id
          AND p.status = 'open'
     );
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'execution_attempts'; rows_purged := rows_deleted; cutoff := cutoff_hot;
  RETURN NEXT;

  -- incident_log
  DELETE FROM incident_log WHERE created_at < cutoff_hot;
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'incident_log'; rows_purged := rows_deleted; cutoff := cutoff_hot;
  RETURN NEXT;

  -- Closed positions older than closed_position_days
  DELETE FROM positions
   WHERE status = 'closed'
     AND closed_at IS NOT NULL
     AND closed_at < cutoff_closed_pos;
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'positions'; rows_purged := rows_deleted; cutoff := cutoff_closed_pos;
  RETURN NEXT;

  -- Agent conversations
  DELETE FROM agent_conversations WHERE created_at < cutoff_agent_conv;
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'agent_conversations'; rows_purged := rows_deleted; cutoff := cutoff_agent_conv;
  RETURN NEXT;

  -- Agent context snapshots
  DELETE FROM agent_context WHERE created_at < cutoff_agent_ctx;
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'agent_context'; rows_purged := rows_deleted; cutoff := cutoff_agent_ctx;
  RETURN NEXT;

  -- Agent tasks — only purge terminal states
  DELETE FROM agent_tasks
   WHERE status IN ('completed', 'failed')
     AND updated_at < cutoff_agent_task;
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'agent_tasks'; rows_purged := rows_deleted; cutoff := cutoff_agent_task;
  RETURN NEXT;

  RETURN;
END;
$$;

-- Lightweight view to preview row counts + what would be deleted.
CREATE OR REPLACE FUNCTION retention_preview()
RETURNS TABLE (
  table_name      text,
  total_rows      bigint,
  to_purge        bigint,
  cutoff          timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  retention_hours_v  int;
  agent_conv_days_v  int;
  agent_ctx_days_v   int;
  closed_pos_days_v  int;
  agent_task_days_v  int;
BEGIN
  SELECT coalesce((value)::text::int, 36)  INTO retention_hours_v FROM bot_settings WHERE key = 'retention_hours';
  SELECT coalesce((value)::text::int, 90)  INTO agent_conv_days_v FROM bot_settings WHERE key = 'agent_conversation_days';
  SELECT coalesce((value)::text::int, 180) INTO agent_ctx_days_v  FROM bot_settings WHERE key = 'agent_context_days';
  SELECT coalesce((value)::text::int, 365) INTO closed_pos_days_v FROM bot_settings WHERE key = 'closed_position_days';
  SELECT coalesce((value)::text::int, 14)  INTO agent_task_days_v FROM bot_settings WHERE key = 'agent_task_days';

  RETURN QUERY
  SELECT 'execution_attempts'::text,
         (SELECT count(*) FROM execution_attempts),
         (SELECT count(*) FROM execution_attempts ea
           WHERE ea.created_at < now() - (retention_hours_v || ' hours')::interval
             AND NOT EXISTS (SELECT 1 FROM positions p WHERE p.execution_id = ea.id AND p.status = 'open')),
         now() - (retention_hours_v || ' hours')::interval
  UNION ALL
  SELECT 'incident_log',
         (SELECT count(*) FROM incident_log),
         (SELECT count(*) FROM incident_log WHERE created_at < now() - (retention_hours_v || ' hours')::interval),
         now() - (retention_hours_v || ' hours')::interval
  UNION ALL
  SELECT 'positions (closed)',
         (SELECT count(*) FROM positions WHERE status = 'closed'),
         (SELECT count(*) FROM positions WHERE status = 'closed' AND closed_at < now() - (closed_pos_days_v || ' days')::interval),
         now() - (closed_pos_days_v || ' days')::interval
  UNION ALL
  SELECT 'agent_conversations',
         (SELECT count(*) FROM agent_conversations),
         (SELECT count(*) FROM agent_conversations WHERE created_at < now() - (agent_conv_days_v || ' days')::interval),
         now() - (agent_conv_days_v || ' days')::interval
  UNION ALL
  SELECT 'agent_context',
         (SELECT count(*) FROM agent_context),
         (SELECT count(*) FROM agent_context WHERE created_at < now() - (agent_ctx_days_v || ' days')::interval),
         now() - (agent_ctx_days_v || ' days')::interval
  UNION ALL
  SELECT 'agent_tasks (terminal)',
         (SELECT count(*) FROM agent_tasks WHERE status IN ('completed','failed')),
         (SELECT count(*) FROM agent_tasks WHERE status IN ('completed','failed') AND updated_at < now() - (agent_task_days_v || ' days')::interval),
         now() - (agent_task_days_v || ' days')::interval;
END;
$$;

-- Allow the service role only (RLS is on by default for our tables).
REVOKE ALL ON FUNCTION purge_old_data()       FROM public;
REVOKE ALL ON FUNCTION retention_preview()    FROM public;
GRANT  EXECUTE ON FUNCTION purge_old_data()    TO service_role;
GRANT  EXECUTE ON FUNCTION retention_preview() TO service_role;
