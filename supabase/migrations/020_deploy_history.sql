-- 020_deploy_history.sql
-- Rail 0.D: audit trail for every Optimus deploy attempt.
--
-- Every time gateway/lib/deploy-runner.ts fires, it inserts a row at
-- start (status='running') and updates it on completion. The ops-console
-- can render a deploy-history feed and the watchdog can read the last
-- successful commit_sha to compare against origin/main.

CREATE TABLE IF NOT EXISTS public.deploy_history (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger         TEXT NOT NULL CHECK (trigger IN ('manual', 'webhook', 'watchdog', 'cli')),
  triggered_by    TEXT,                   -- operator label, github user, or 'system'
  commit_sha      TEXT,                   -- target commit (full 40-char SHA)
  prev_sha        TEXT,                   -- HEAD before the deploy
  status          TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed', 'skipped', 'aborted')) DEFAULT 'running',
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ,
  duration_ms     INTEGER,
  steps_summary   JSONB,                  -- { fetch: {...}, install: {...}, build: {...}, restart: {...} }
  log_tail        TEXT,                   -- last ~8KB of combined stdout/stderr
  error_message   TEXT,                   -- on failure
  host            TEXT,                   -- hostname of deploying machine
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS deploy_history_started_at_idx
  ON public.deploy_history (started_at DESC);

CREATE INDEX IF NOT EXISTS deploy_history_status_idx
  ON public.deploy_history (status);

CREATE INDEX IF NOT EXISTS deploy_history_commit_sha_idx
  ON public.deploy_history (commit_sha);

-- RLS: writes happen via service-role key from the gateway. The
-- ops-console reads via service-role too (server routes only). No
-- anon access — deploy logs are operator-only.
ALTER TABLE public.deploy_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "deploy_history_service_all" ON public.deploy_history;
CREATE POLICY "deploy_history_service_all"
  ON public.deploy_history
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "deploy_history_no_anon" ON public.deploy_history;
CREATE POLICY "deploy_history_no_anon"
  ON public.deploy_history
  FOR SELECT
  TO anon
  USING (false);

COMMENT ON TABLE public.deploy_history IS
  'Rail 0.D audit trail. One row per Optimus deploy attempt (manual button, GitHub webhook, or master-clock watchdog). Writes only via service-role key.';
