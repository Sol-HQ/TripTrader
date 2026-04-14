-- Agent task queue for cross-machine coordination.
-- Both machines share this Supabase table to dispatch and claim work.
--
-- ROLLBACK: DROP TABLE IF EXISTS agent_tasks CASCADE;

CREATE TABLE IF NOT EXISTS agent_tasks (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- Who created the task
    source_machine  TEXT NOT NULL,           -- 'primary' | 'headless'
    source_agent    TEXT NOT NULL DEFAULT 'operator',  -- 'copilot' | 'operator' | 'bot'

    -- Task definition
    task_type       TEXT NOT NULL,           -- 'build' | 'typecheck' | 'pull' | 'start-bot' | 'stop-bot' | 'ollama' | 'custom'
    command         TEXT,                    -- raw command for 'custom' type
    description     TEXT,                    -- human-readable description

    -- Execution state
    status          TEXT NOT NULL DEFAULT 'pending',  -- 'pending' | 'claimed' | 'running' | 'completed' | 'failed'
    claimed_by      TEXT,                    -- machine that picked it up
    claimed_at      TIMESTAMPTZ,
    started_at      TIMESTAMPTZ,
    completed_at    TIMESTAMPTZ,

    -- Results
    exit_code       INTEGER,
    stdout          TEXT,
    stderr          TEXT,
    error_message   TEXT,

    -- Prevent stale claims (if a machine crashes mid-task)
    heartbeat_at    TIMESTAMPTZ,
    timeout_ms      INTEGER DEFAULT 300000  -- 5 minutes default
);

-- Index for pending task polling
CREATE INDEX IF NOT EXISTS idx_agent_tasks_status ON agent_tasks (status) WHERE status IN ('pending', 'running');

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION update_agent_tasks_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_agent_tasks_updated_at') THEN
        CREATE TRIGGER trg_agent_tasks_updated_at
            BEFORE UPDATE ON agent_tasks
            FOR EACH ROW EXECUTE FUNCTION update_agent_tasks_updated_at();
    END IF;
END $$;

-- RLS: service_role only (no anon access to task queue)
ALTER TABLE agent_tasks ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'agent_tasks_service_only') THEN
        CREATE POLICY agent_tasks_service_only ON agent_tasks
            FOR ALL
            USING (auth.role() = 'service_role')
            WITH CHECK (auth.role() = 'service_role');
    END IF;
END $$;

-- Claim a pending task atomically (prevents double-claim)
-- Usage: SELECT * FROM claim_next_task('headless');
CREATE OR REPLACE FUNCTION claim_next_task(machine_name TEXT)
RETURNS SETOF agent_tasks AS $$
    UPDATE agent_tasks
    SET status = 'claimed',
        claimed_by = machine_name,
        claimed_at = now()
    WHERE id = (
        SELECT id FROM agent_tasks
        WHERE status = 'pending'
        ORDER BY created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
    )
    RETURNING *;
$$ LANGUAGE sql;

-- Mark stale running tasks as failed (heartbeat older than timeout)
-- Run this periodically (e.g., every 5 minutes via cron)
CREATE OR REPLACE FUNCTION expire_stale_tasks()
RETURNS INTEGER AS $$
DECLARE
    affected INTEGER;
BEGIN
    UPDATE agent_tasks
    SET status = 'failed',
        error_message = 'Task expired (heartbeat timeout)',
        completed_at = now()
    WHERE status IN ('claimed', 'running')
      AND heartbeat_at IS NOT NULL
      AND heartbeat_at < now() - (timeout_ms * INTERVAL '1 millisecond');

    GET DIAGNOSTICS affected = ROW_COUNT;
    RETURN affected;
END;
$$ LANGUAGE plpgsql;
