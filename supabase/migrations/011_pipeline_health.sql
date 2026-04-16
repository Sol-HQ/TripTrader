-- 011: Pipeline health + purge timestamps + richer retention preview
--
-- Goals driven by UX feedback on the Data Retention card:
--   • Retention rows need live timers: "Last purge: 14h ago", "Oldest row:
--     35h 22m", "Next purge: at next bot cycle". That needs a
--     last_purge_at timestamp written when purge_old_data() runs.
--   • The user wants to stop thinking about `log_level` (debug/info/warn/
--     error). They want to know: IS DATA CYCLING? That's a function of
--     whether recent writes hit positions / execution_attempts / etc.
--     We expose that via a new data_pipeline_health() RPC.
--   • retention_preview() must also return the age of the oldest row per
--     table so the UI can show "will purge next cycle" vs "plenty of slack".
--
-- Nothing destructive here — only adds new RPCs and extends existing ones.

-- ─────────────────────────────────────────────────────────────
-- 1. Make purge_old_data() write its own timestamp
-- ─────────────────────────────────────────────────────────────
-- We store it as a regular bot_settings row keyed 'last_purge_at'. This
-- avoids creating a separate audit table — the value is tiny, one row,
-- always overwritten. Settings allowlist on the ops-console side blocks
-- clients from writing it, so only the service role can touch it.

DROP FUNCTION IF EXISTS purge_old_data();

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
  retention_hours_v  int;
  agent_conv_days_v  int;
  agent_ctx_days_v   int;
  closed_pos_days_v  int;
  agent_task_days_v  int;
  cutoff_hot         timestamptz;
  cutoff_agent_conv  timestamptz;
  cutoff_agent_ctx   timestamptz;
  cutoff_closed_pos  timestamptz;
  cutoff_agent_task  timestamptz;
  rows_deleted       bigint;
BEGIN
  SELECT coalesce((value)::text::int, 36)  INTO retention_hours_v FROM bot_settings WHERE key = 'retention_hours';
  SELECT coalesce((value)::text::int, 90)  INTO agent_conv_days_v FROM bot_settings WHERE key = 'agent_conversation_days';
  SELECT coalesce((value)::text::int, 180) INTO agent_ctx_days_v  FROM bot_settings WHERE key = 'agent_context_days';
  SELECT coalesce((value)::text::int, 365) INTO closed_pos_days_v FROM bot_settings WHERE key = 'closed_position_days';
  SELECT coalesce((value)::text::int, 14)  INTO agent_task_days_v FROM bot_settings WHERE key = 'agent_task_days';

  retention_hours_v := greatest(retention_hours_v, 1);
  agent_conv_days_v := greatest(agent_conv_days_v, 1);
  agent_ctx_days_v  := greatest(agent_ctx_days_v, 1);
  closed_pos_days_v := greatest(closed_pos_days_v, 7);
  agent_task_days_v := greatest(agent_task_days_v, 1);

  cutoff_hot        := now() - (retention_hours_v || ' hours')::interval;
  cutoff_agent_conv := now() - (agent_conv_days_v || ' days')::interval;
  cutoff_agent_ctx  := now() - (agent_ctx_days_v  || ' days')::interval;
  cutoff_closed_pos := now() - (closed_pos_days_v || ' days')::interval;
  cutoff_agent_task := now() - (agent_task_days_v || ' days')::interval;

  -- execution_attempts (protect rows linked to open positions)
  DELETE FROM execution_attempts ea
   WHERE ea.created_at < cutoff_hot
     AND NOT EXISTS (
       SELECT 1 FROM positions p
        WHERE p.execution_id = ea.id AND p.status = 'open'
     );
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'execution_attempts'; rows_purged := rows_deleted; cutoff := cutoff_hot; RETURN NEXT;

  DELETE FROM incident_log WHERE created_at < cutoff_hot;
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'incident_log'; rows_purged := rows_deleted; cutoff := cutoff_hot; RETURN NEXT;

  DELETE FROM positions
   WHERE status = 'closed' AND closed_at IS NOT NULL AND closed_at < cutoff_closed_pos;
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'positions'; rows_purged := rows_deleted; cutoff := cutoff_closed_pos; RETURN NEXT;

  DELETE FROM agent_conversations WHERE created_at < cutoff_agent_conv;
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'agent_conversations'; rows_purged := rows_deleted; cutoff := cutoff_agent_conv; RETURN NEXT;

  DELETE FROM agent_context WHERE created_at < cutoff_agent_ctx;
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'agent_context'; rows_purged := rows_deleted; cutoff := cutoff_agent_ctx; RETURN NEXT;

  DELETE FROM agent_tasks
   WHERE status IN ('completed', 'failed') AND updated_at < cutoff_agent_task;
  GET DIAGNOSTICS rows_deleted = ROW_COUNT;
  table_name := 'agent_tasks'; rows_purged := rows_deleted; cutoff := cutoff_agent_task; RETURN NEXT;

  -- Stamp the run into bot_settings so the UI can show "Last purge: 14h ago"
  INSERT INTO bot_settings (key, value, updated_at)
  VALUES ('last_purge_at', to_jsonb(now()::text), now())
  ON CONFLICT (key) DO UPDATE
     SET value = EXCLUDED.value,
         updated_at = now();

  RETURN;
END;
$$;

-- ─────────────────────────────────────────────────────────────
-- 2. Extend retention_preview() with oldest-row ages
-- ─────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS retention_preview();

CREATE OR REPLACE FUNCTION retention_preview()
RETURNS TABLE (
  table_name          text,
  total_rows          bigint,
  to_purge            bigint,
  cutoff              timestamptz,
  oldest_age_seconds  bigint,  -- NULL if empty table
  limit_seconds       bigint   -- retention budget in seconds for this bucket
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
         now() - (retention_hours_v || ' hours')::interval,
         (SELECT extract(epoch FROM (now() - min(created_at)))::bigint FROM execution_attempts),
         (retention_hours_v * 3600)::bigint
  UNION ALL
  SELECT 'incident_log',
         (SELECT count(*) FROM incident_log),
         (SELECT count(*) FROM incident_log WHERE created_at < now() - (retention_hours_v || ' hours')::interval),
         now() - (retention_hours_v || ' hours')::interval,
         (SELECT extract(epoch FROM (now() - min(created_at)))::bigint FROM incident_log),
         (retention_hours_v * 3600)::bigint
  UNION ALL
  SELECT 'positions (closed)',
         (SELECT count(*) FROM positions WHERE status = 'closed'),
         (SELECT count(*) FROM positions WHERE status = 'closed' AND closed_at < now() - (closed_pos_days_v || ' days')::interval),
         now() - (closed_pos_days_v || ' days')::interval,
         (SELECT extract(epoch FROM (now() - min(closed_at)))::bigint FROM positions WHERE status = 'closed' AND closed_at IS NOT NULL),
         (closed_pos_days_v * 86400)::bigint
  UNION ALL
  SELECT 'positions (open)',
         (SELECT count(*) FROM positions WHERE status = 'open'),
         0::bigint,                                                      -- never purged
         NULL::timestamptz,
         (SELECT extract(epoch FROM (now() - min(opened_at)))::bigint FROM positions WHERE status = 'open'),
         NULL::bigint                                                    -- no limit
  UNION ALL
  SELECT 'agent_conversations',
         (SELECT count(*) FROM agent_conversations),
         (SELECT count(*) FROM agent_conversations WHERE created_at < now() - (agent_conv_days_v || ' days')::interval),
         now() - (agent_conv_days_v || ' days')::interval,
         (SELECT extract(epoch FROM (now() - min(created_at)))::bigint FROM agent_conversations),
         (agent_conv_days_v * 86400)::bigint
  UNION ALL
  SELECT 'agent_context',
         (SELECT count(*) FROM agent_context),
         (SELECT count(*) FROM agent_context WHERE created_at < now() - (agent_ctx_days_v || ' days')::interval),
         now() - (agent_ctx_days_v || ' days')::interval,
         (SELECT extract(epoch FROM (now() - min(created_at)))::bigint FROM agent_context),
         (agent_ctx_days_v * 86400)::bigint
  UNION ALL
  SELECT 'agent_tasks (terminal)',
         (SELECT count(*) FROM agent_tasks WHERE status IN ('completed','failed')),
         (SELECT count(*) FROM agent_tasks WHERE status IN ('completed','failed') AND updated_at < now() - (agent_task_days_v || ' days')::interval),
         now() - (agent_task_days_v || ' days')::interval,
         (SELECT extract(epoch FROM (now() - min(updated_at)))::bigint FROM agent_tasks WHERE status IN ('completed','failed')),
         (agent_task_days_v * 86400)::bigint;
END;
$$;

-- ─────────────────────────────────────────────────────────────
-- 3. Data pipeline health — is the bot actually writing?
-- ─────────────────────────────────────────────────────────────
-- Returns a single row with last-write timestamps across the key tables
-- the trading-bot touches. The UI can render a simple badge based on the
-- most recent of these (ACTIVE / STALE / DEAD) and a list of per-table
-- last-write relative times. Replaces the log_level user-facing control.

CREATE OR REPLACE FUNCTION data_pipeline_health()
RETURNS TABLE (
  last_execution_attempt_at   timestamptz,
  last_incident_at            timestamptz,
  last_position_update_at     timestamptz,
  last_agent_write_at         timestamptz,
  last_purge_at               timestamptz,
  open_positions_count        bigint,
  seconds_since_last_write    bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  last_exec    timestamptz;
  last_inc     timestamptz;
  last_pos     timestamptz;
  last_agent   timestamptz;
  last_purge   timestamptz;
  newest       timestamptz;
BEGIN
  SELECT max(created_at) INTO last_exec FROM execution_attempts;
  SELECT max(created_at) INTO last_inc  FROM incident_log;
  SELECT max(greatest(updated_at, opened_at, coalesce(closed_at, 'epoch'::timestamptz)))
    INTO last_pos FROM positions;
  SELECT max(created_at) INTO last_agent FROM agent_conversations;

  -- last_purge_at is stored as a JSON string in bot_settings
  SELECT (value #>> '{}')::timestamptz INTO last_purge
    FROM bot_settings WHERE key = 'last_purge_at';

  -- Most recent write across the pipeline — drives the ACTIVE badge
  newest := greatest(
    coalesce(last_exec,  'epoch'::timestamptz),
    coalesce(last_inc,   'epoch'::timestamptz),
    coalesce(last_pos,   'epoch'::timestamptz),
    coalesce(last_agent, 'epoch'::timestamptz)
  );

  last_execution_attempt_at := last_exec;
  last_incident_at          := last_inc;
  last_position_update_at   := last_pos;
  last_agent_write_at       := last_agent;
  last_purge_at             := last_purge;
  open_positions_count      := (SELECT count(*) FROM positions WHERE status = 'open');
  seconds_since_last_write  := CASE
    WHEN newest = 'epoch'::timestamptz THEN NULL
    ELSE extract(epoch FROM (now() - newest))::bigint
  END;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION purge_old_data()           FROM public;
REVOKE ALL ON FUNCTION retention_preview()        FROM public;
REVOKE ALL ON FUNCTION data_pipeline_health()     FROM public;
GRANT  EXECUTE ON FUNCTION purge_old_data()        TO service_role;
GRANT  EXECUTE ON FUNCTION retention_preview()     TO service_role;
GRANT  EXECUTE ON FUNCTION data_pipeline_health()  TO service_role;
