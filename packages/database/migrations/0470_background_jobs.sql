-- 0470_background_jobs: what the background worker needs to lose nothing and
-- to do nothing twice.
--
-- migrate:no-transaction
-- The indexes are built CONCURRENTLY, so reads and writes go on (see
-- 0440_production_hardening for the rules). Every statement may run twice.
--
-- 1. EVENT OUTBOX
-- Events travel to the worker through Redis. While Redis is away they are
-- stored here, and the worker hands them over when it is back. A row is
-- deleted as soon as that is done, so the table is normally empty.
--
-- 2. WHO IS WORKING ON A RUN
-- workflow_runs.attempts counts how often a worker started a run. A worker that
-- was frozen for minutes and comes back finds a higher number and stops,
-- instead of overwriting what the next worker recorded. The default is a
-- constant, so adding the column does not rewrite the table.
--
-- 3. OLD WORK THAT WAS NEVER DONE
-- Until this version runs and deliveries were recorded, but nothing carried
-- them out. The worker now picks up everything that is waiting. Without this
-- step the first start would create the tasks and send the webhooks of months
-- ago, all at once. They are closed with a reason instead. A webhook can still
-- be replayed by hand.
--
-- 4. INDEXES FOR THE RECONCILERS
-- Every minute they look for unfinished work across all workspaces. Finished
-- rows are not in these indexes, so they stay small however long the history.

CREATE TABLE IF NOT EXISTS event_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  event_id VARCHAR(128) NOT NULL,
  event JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS event_outbox_event_uidx ON event_outbox (event_id);
CREATE INDEX IF NOT EXISTS event_outbox_created_idx ON event_outbox (created_at, id);
CREATE INDEX IF NOT EXISTS event_outbox_workspace_idx ON event_outbox (workspace_id);

ALTER TABLE workflow_runs ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;

UPDATE workflow_runs
SET status = 'skipped',
    error = 'Not run: automations were recorded but not carried out before this update.',
    finished_at = now(),
    updated_at = now()
WHERE status = 'queued' AND attempts = 0;

UPDATE webhook_deliveries
SET status = 'dead_lettered',
    dead_lettered_at = now(),
    dead_letter_reason = 'Not sent: webhooks were recorded but not delivered before this update. Replay it to send it now.',
    updated_at = now()
WHERE status = 'pending' AND attempt_count = 0;

CREATE INDEX CONCURRENTLY IF NOT EXISTS workflow_runs_unfinished_idx
  ON workflow_runs (updated_at) WHERE status IN ('queued', 'running');
CREATE INDEX CONCURRENTLY IF NOT EXISTS webhook_deliveries_unfinished_idx
  ON webhook_deliveries (updated_at) WHERE status IN ('pending', 'failed', 'delivering');
