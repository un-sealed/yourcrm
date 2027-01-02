-- 0450_ai_usage: what each workspace spends on Wax, how much it may spend,
-- and AI work that survives a crash.
--
-- ai_usage IS THE METER
-- ---------------------
-- One row per workspace, UTC calendar month and person, raised by every
-- provider call the moment it returns. The token columns on ai_runs,
-- ai_agent_runs and conversation_analyses stay what they were: the cost of
-- ONE run, written when it ends. They are no good for a limit: a crash loses
-- them, work in progress is invisible, and three tables would have to be
-- added up before every call. The allowance check reads this table instead,
-- a handful of rows behind the primary key.
--
-- window_started_at / window_requests count what a person started in the
-- last few minutes, so that one person cannot burn the workspace's month in
-- one go. Counted here and not in Redis: it must hold across API processes
-- and it must not open up when Redis is down.
--
-- Usage recorded so far is copied in below, so an installation that upgrades
-- in the middle of a month starts from its real total.
--
-- ai_workspace_limits IS THE EXCEPTION
-- ------------------------------------
-- A row replaces AI_WORKSPACE_MONTHLY_TOKEN_LIMIT for one workspace; 0 means
-- no limit. Only system admins write it, so it is not a workspaces column
-- that a settings form could reach.
--
-- LEASES
-- ------
-- Running AI work holds lease_expires_at and keeps pushing it forward. A
-- `running` row whose lease has passed belongs to a process that died. It is
-- closed as interrupted, never started again: its provider calls were paid
-- for and its proposals may already be waiting for approval. Analyses get a
-- `running` status for the same reason: while both states were `queued`, two
-- workers could pay for the same analysis.
--
-- OLD ERROR TEXTS
-- ---------------
-- Failed rows used to store what the AI provider answered, which names the
-- provider and the model to everybody who can open the page. They are
-- replaced by the wording used from now on (packages/ai/src/provider.ts).
--
-- Down migration: DROP TABLE ai_workspace_limits, ai_usage; ALTER TABLE
-- ai_agent_runs, conversation_analyses DROP COLUMN lease_expires_at; set
-- `running` analyses to `failed` and restore the old status check. The old
-- error texts are gone for good, on purpose.

CREATE TABLE IF NOT EXISTS ai_usage (
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  month DATE NOT NULL,
  actor_id UUID NOT NULL,
  used_tokens BIGINT NOT NULL DEFAULT 0,
  window_started_at TIMESTAMPTZ,
  window_requests INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, month, actor_id),
  CONSTRAINT ai_usage_month_chk CHECK (EXTRACT(DAY FROM month) = 1),
  CONSTRAINT ai_usage_used_tokens_chk CHECK (used_tokens >= 0)
);
COMMENT ON TABLE ai_usage IS
  'AI tokens used per workspace, UTC month and person. The meter behind the monthly allowance.';
COMMENT ON COLUMN ai_usage.month IS 'First day of the UTC calendar month.';
COMMENT ON COLUMN ai_usage.actor_id IS
  'users.id whose question, analysis or agent spent the tokens; all zeros when unknown. No FK, like every actor column.';

CREATE TABLE IF NOT EXISTS ai_workspace_limits (
  workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  monthly_token_limit BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID,
  CONSTRAINT ai_workspace_limits_monthly_chk CHECK (monthly_token_limit >= 0)
);
COMMENT ON COLUMN ai_workspace_limits.monthly_token_limit IS
  'Replaces AI_WORKSPACE_MONTHLY_TOKEN_LIMIT for this workspace. 0 = no limit.';

INSERT INTO ai_usage (workspace_id, month, actor_id, used_tokens)
SELECT spent.workspace_id, spent.month, spent.actor_id, SUM(spent.tokens)
FROM (
  SELECT workspace_id,
         DATE_TRUNC('month', created_at AT TIME ZONE 'UTC')::date AS month,
         COALESCE(actor_id, '00000000-0000-0000-0000-000000000000') AS actor_id,
         total_tokens AS tokens
  FROM ai_runs
  UNION ALL
  SELECT workspace_id,
         DATE_TRUNC('month', COALESCE(finished_at, created_at) AT TIME ZONE 'UTC')::date,
         COALESCE(actor_id, '00000000-0000-0000-0000-000000000000'),
         total_tokens
  FROM ai_agent_runs
  UNION ALL
  SELECT workspace_id,
         DATE_TRUNC('month', COALESCE(analysed_at, created_at) AT TIME ZONE 'UTC')::date,
         COALESCE(requested_by, '00000000-0000-0000-0000-000000000000'),
         total_tokens
  FROM conversation_analyses
) AS spent
JOIN workspaces ON workspaces.id = spent.workspace_id
WHERE spent.tokens > 0
GROUP BY spent.workspace_id, spent.month, spent.actor_id
ON CONFLICT (workspace_id, month, actor_id) DO NOTHING;

ALTER TABLE ai_agent_runs ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;
COMMENT ON COLUMN ai_agent_runs.lease_expires_at IS
  'Held by the process executing a running run. In the past (or NULL) = that process died.';

ALTER TABLE conversation_analyses ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;
COMMENT ON COLUMN conversation_analyses.lease_expires_at IS
  'Held by the process running this analysis. In the past (or NULL) while running = it died.';
ALTER TABLE conversation_analyses DROP CONSTRAINT IF EXISTS conversation_analyses_status_chk;
ALTER TABLE conversation_analyses ADD CONSTRAINT conversation_analyses_status_chk
  CHECK (status IN ('queued', 'running', 'succeeded', 'failed'));

-- Recovery looks for unfinished work across all workspaces. Partial: nearly
-- every row is finished, so these stay a few pages however long the history.
CREATE INDEX IF NOT EXISTS ai_agent_runs_unfinished_idx
  ON ai_agent_runs (created_at) WHERE status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS conversation_analyses_unfinished_idx
  ON conversation_analyses (created_at) WHERE status IN ('queued', 'running');

UPDATE ai_runs SET error_message = CASE error_code
    WHEN 'AI_PROVIDER_UNAVAILABLE' THEN 'Wax is unavailable right now. Please try again in a few minutes.'
    WHEN 'AI_PROVIDER_UNAUTHORIZED' THEN 'Wax is unavailable right now. Please try again in a few minutes.'
    WHEN 'AI_PROVIDER_TIMEOUT' THEN 'Wax took too long to answer. Please try again.'
    WHEN 'AI_PROVIDER_RATE_LIMITED' THEN 'Wax is busy right now. Please try again in a minute.'
    ELSE 'Wax could not finish that answer. Please try again.'
  END
WHERE error_message IS NOT NULL;

UPDATE conversation_analyses SET error_message = CASE error_code
    WHEN 'AI_PROVIDER_UNAVAILABLE' THEN 'Wax is unavailable right now. Please try again in a few minutes.'
    WHEN 'AI_PROVIDER_UNAUTHORIZED' THEN 'Wax is unavailable right now. Please try again in a few minutes.'
    WHEN 'AI_PROVIDER_TIMEOUT' THEN 'Wax took too long to answer. Please try again.'
    WHEN 'AI_PROVIDER_RATE_LIMITED' THEN 'Wax is busy right now. Please try again in a minute.'
    ELSE 'Wax could not finish that answer. Please try again.'
  END
WHERE error_message IS NOT NULL;

-- Agent runs also store this product's own explanations (a spent budget, an
-- owner who left). Those stay.
UPDATE ai_agent_runs SET error = CASE error_code
    WHEN 'AI_PROVIDER_TIMEOUT' THEN 'Wax took too long to answer. Please try again.'
    WHEN 'AI_PROVIDER_RATE_LIMITED' THEN 'Wax is busy right now. Please try again in a minute.'
    WHEN 'AI_PROVIDER_INVALID_RESPONSE' THEN 'Wax could not finish that answer. Please try again.'
    WHEN 'AI_AGENT_FAILED' THEN 'Something went wrong, so this run was stopped. Please try again.'
    ELSE 'Wax is unavailable right now. Please try again in a few minutes.'
  END
WHERE error IS NOT NULL AND (error_code LIKE 'AI\_PROVIDER\_%' OR error_code = 'AI_AGENT_FAILED');
