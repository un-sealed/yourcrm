-- 0440_production_hardening: column limits, missing foreign keys and the
-- indexes the lists, searches and deletes need once there is real volume.
--
-- migrate:no-transaction
-- The line above makes the runner execute this file statement by statement
-- (see packages/database/src/migrate.ts). Nothing here keeps a table locked
-- while the next step works, and CREATE INDEX CONCURRENTLY is possible at
-- all. Every statement may run twice: after a failure the runner starts again
-- from the top.
--
-- HOW LONG IT TAKES, AND WHAT IT BLOCKS
-- Measured on 1M activities, 500k audit rows, 200k people, 100k deals (1.6 GB,
-- filled by packages/database/scripts/volume.sql) with reads and writes going
-- on: 25 s in total, no failed request, longest wait 0.17 s.
--   1. size and money columns: INTEGER -> BIGINT rewrites the table, which
--      blocks reads and writes of THAT table meanwhile, 0.25 s per 100k rows.
--      These tables hold one row per file, attachment, recording, invoice
--      line or payment. The one step to keep in mind on a very large database.
--   2. currency: only the catalog changes, instant.
--   3. foreign keys: added NOT VALID (instant), then validated while reads and
--      writes go on.
--   4. indexes: built CONCURRENTLY, reads and writes go on. The slowest is
--      activities_search_idx, about 15 s per 1M activities.
--
-- 1. LIMITS
-- size_bytes was INTEGER, so nothing above 2 GB could be recorded.
-- The money columns of quotes, invoices and payments hold cents in an INTEGER,
-- which ends at 21,474,836.47: about 1,300 US dollars in Indonesian rupiah.
-- Above that, saving the line failed, and so did the customer portal, which
-- multiplies quantity by unit amount. (whatsapp_messages.media_size_bytes stays
-- INTEGER: WhatsApp itself stops at 100 MB.)
--
-- 2. CURRENCY
-- deals and product_prices had VARCHAR(3), every other table VARCHAR(8). All
-- of them are VARCHAR(8) now: widening cannot fail or lose a value, narrowing
-- could. The API accepts three-letter ISO codes only, everywhere.
--
-- 3. FOREIGN KEYS
-- deals.pipeline_id / stage_id had none because 0040_deals runs before
-- 0050_pipelines. companies.parent_company_id points at its own table and was
-- only checked in code. All three columns are nullable, so a reference to
-- something that does not exist is cleared; the deal or company itself is
-- never touched otherwise (updated_at included: the dashboard counts won
-- deals by it). NOT VALID comes first, so no new bad reference can appear
-- between clearing and validating. A reference into another workspace is
-- cleared too: the key alone would accept it, the repositories refuse it.
-- ON DELETE SET NULL for the same reason: losing a pipeline must never lose a
-- deal.
-- Left alone: ai_messages.run_id and ai_runs.message_id. They point at each
-- other, and the run is written after its messages. References between
-- modules stay plain ids by convention (see 0010_people).
--
-- 4. INDEXES (before -> after, largest workspace: 100k people, 500k activities)
-- a. Lists, newest first. Every page read and sorted the whole workspace:
--      activities 431 ms, custom object records 129, people 128, workflow runs
--      94, tasks and webhook deliveries 91, tickets 63, leads, companies and
--      files 62, deals 50. Now 0.2 ms each, and later pages cost the same as
--      the first. Filters by status, owner or type use these indexes too.
-- b. Searching a list for a word that is rare or absent (trigram): activities
--      139 ms (it read the table across ALL workspaces), people 60, deals 40,
--      tasks 34, leads 25, companies 20. Now 0.1 to 0.2 ms. Price: about 0.2 ms
--      more per inserted note of 280 characters and 0.7 kB of disk.
--      gin_pending_list_limit: new rows wait in a list that every search reads
--      in full. At the default of 4 MB the planner finds that too expensive
--      and goes back to reading the whole workspace; 512 kB prevents it.
-- c. Inbox (sorted by last activity) 246 -> 1.2 ms; notifications, asked for
--      on every page, 56 -> 0.2 ms; "recent deals" on the dashboard 54 -> 0.1 ms.
-- d. Activities of a member who has few or none: 35 ms and 234 MB read -> 0.1.
--      Not needed for the smaller tables (under 20 ms). The statistics tell the
--      planner that a member's rows sit in one workspace; without them it
--      also picks these indexes for members with many rows, 0.2 -> 8 ms.
-- e. One index per foreign key. Without it, deleting a parent row reads the
--      whole child table, once per deleted row: removing 1000 old webhook
--      deliveries out of 200k 13.4 -> 0.3 s. Columns that are usually empty
--      get a partial index, which costs next to nothing.
-- Measured and not added: sorting deals by name or amount (50 ms), searching
-- tickets, files and custom objects (about 20 ms), the audit log (0.3 ms).
--
-- Down migration: DROP INDEX for the indexes below; DROP STATISTICS
-- activities_member_stats; ALTER TABLE ... DROP CONSTRAINT
-- deals_pipeline_id_fkey, deals_stage_id_fkey, companies_parent_company_id_fkey.
-- The wider column types can stay.

-- ------------------------------------------------------------- 1. limits
ALTER TABLE files ALTER COLUMN size_bytes TYPE BIGINT;
ALTER TABLE email_attachments ALTER COLUMN size_bytes TYPE BIGINT;
ALTER TABLE call_recordings ALTER COLUMN size_bytes TYPE BIGINT;
ALTER TABLE quote_line_items ALTER COLUMN unit_amount_cents TYPE BIGINT;
ALTER TABLE invoice_line_items ALTER COLUMN unit_amount_cents TYPE BIGINT;
ALTER TABLE payments ALTER COLUMN amount_cents TYPE BIGINT;

-- ----------------------------------------------------------- 2. currency
ALTER TABLE deals ALTER COLUMN currency TYPE VARCHAR(8);
ALTER TABLE product_prices ALTER COLUMN currency TYPE VARCHAR(8);

-- ------------------------------------------------------- 3. foreign keys
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'deals_pipeline_id_fkey') THEN
    ALTER TABLE deals ADD CONSTRAINT deals_pipeline_id_fkey
      FOREIGN KEY (pipeline_id) REFERENCES pipelines (id) ON DELETE SET NULL NOT VALID;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'deals_stage_id_fkey') THEN
    ALTER TABLE deals ADD CONSTRAINT deals_stage_id_fkey
      FOREIGN KEY (stage_id) REFERENCES pipeline_stages (id) ON DELETE SET NULL NOT VALID;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'companies_parent_company_id_fkey') THEN
    ALTER TABLE companies ADD CONSTRAINT companies_parent_company_id_fkey
      FOREIGN KEY (parent_company_id) REFERENCES companies (id) ON DELETE SET NULL NOT VALID;
  END IF;
END $$;

DO $$
DECLARE cleared BIGINT;
BEGIN
  UPDATE deals d SET pipeline_id = NULL
  WHERE d.pipeline_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pipelines p WHERE p.id = d.pipeline_id AND p.workspace_id = d.workspace_id);
  GET DIAGNOSTICS cleared = ROW_COUNT;
  IF cleared > 0 THEN
    RAISE NOTICE '% deal(s) named a pipeline that does not exist: reference cleared', cleared;
  END IF;
END $$;
DO $$
DECLARE cleared BIGINT;
BEGIN
  UPDATE deals d SET stage_id = NULL
  WHERE d.stage_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pipeline_stages s WHERE s.id = d.stage_id AND s.workspace_id = d.workspace_id);
  GET DIAGNOSTICS cleared = ROW_COUNT;
  IF cleared > 0 THEN
    RAISE NOTICE '% deal(s) named a pipeline stage that does not exist: reference cleared', cleared;
  END IF;
END $$;
DO $$
DECLARE cleared BIGINT;
BEGIN
  UPDATE companies c SET parent_company_id = NULL
  WHERE c.parent_company_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM companies p WHERE p.id = c.parent_company_id AND p.workspace_id = c.workspace_id);
  GET DIAGNOSTICS cleared = ROW_COUNT;
  IF cleared > 0 THEN
    RAISE NOTICE '% company(ies) named a parent that does not exist: reference cleared', cleared;
  END IF;
END $$;

ALTER TABLE deals VALIDATE CONSTRAINT deals_pipeline_id_fkey;
ALTER TABLE deals VALIDATE CONSTRAINT deals_stage_id_fkey;
ALTER TABLE companies VALIDATE CONSTRAINT companies_parent_company_id_fkey;

-- -------------------------------------------- 4a. lists, newest first
CREATE INDEX CONCURRENTLY IF NOT EXISTS people_created_idx
  ON people (workspace_id, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS companies_created_idx
  ON companies (workspace_id, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS leads_created_idx
  ON leads (workspace_id, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS deals_created_idx
  ON deals (workspace_id, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS activities_created_idx
  ON activities (workspace_id, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS tasks_created_idx
  ON tasks (workspace_id, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS files_created_idx
  ON files (workspace_id, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS tickets_created_idx
  ON tickets (workspace_id, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS email_threads_created_idx
  ON email_threads (workspace_id, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS webhook_deliveries_created_idx
  ON webhook_deliveries (workspace_id, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS workflow_runs_created_idx
  ON workflow_runs (workspace_id, created_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS form_submissions_created_idx
  ON form_submissions (form_id, created_at, id) WHERE deleted_at IS NULL;
-- Not partial: it is the index of the object_id foreign key as well.
CREATE INDEX CONCURRENTLY IF NOT EXISTS custom_object_records_created_idx
  ON custom_object_records (object_id, created_at, id);

-- --------------------------------------------- 4b. searching the lists
-- One index per table over the columns its search box looks at.
CREATE INDEX CONCURRENTLY IF NOT EXISTS people_search_idx ON people
  USING gin (first_name gin_trgm_ops, last_name gin_trgm_ops, title gin_trgm_ops)
  WITH (gin_pending_list_limit = 512) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS companies_search_idx ON companies
  USING gin (name gin_trgm_ops, domain gin_trgm_ops, industry gin_trgm_ops)
  WITH (gin_pending_list_limit = 512) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS leads_search_idx ON leads
  USING gin (first_name gin_trgm_ops, last_name gin_trgm_ops, email gin_trgm_ops, company_name gin_trgm_ops)
  WITH (gin_pending_list_limit = 512) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS deals_search_idx ON deals
  USING gin (name gin_trgm_ops, notes gin_trgm_ops)
  WITH (gin_pending_list_limit = 512) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS tasks_search_idx ON tasks
  USING gin (title gin_trgm_ops, description gin_trgm_ops)
  WITH (gin_pending_list_limit = 512) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS activities_search_idx ON activities
  USING gin (title gin_trgm_ops, body gin_trgm_ops)
  WITH (gin_pending_list_limit = 512) WHERE deleted_at IS NULL;

-- ------------------------------- 4c. inbox, notifications, dashboard
-- Same expressions as `sortAt` in unified-inbox-repository.ts.
CREATE INDEX CONCURRENTLY IF NOT EXISTS email_threads_inbox_idx
  ON email_threads (workspace_id, (COALESCE(last_message_at, created_at)), id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS whatsapp_conversations_inbox_idx
  ON whatsapp_conversations (workspace_id, (COALESCE(last_message_at, created_at)), id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS calls_inbox_idx
  ON calls (workspace_id, (COALESCE(started_at, created_at)), id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS notifications_list_idx
  ON notifications (workspace_id, user_id, (read_at IS NULL), created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS deals_updated_idx
  ON deals (workspace_id, updated_at) WHERE deleted_at IS NULL;

-- --------------------------------------- 4d. a member's own activities
CREATE INDEX CONCURRENTLY IF NOT EXISTS activities_owner_idx
  ON activities (owner_id) WHERE deleted_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS activities_creator_idx
  ON activities (created_by) WHERE deleted_at IS NULL;
CREATE STATISTICS IF NOT EXISTS activities_member_stats (mcv)
  ON workspace_id, owner_id, created_by FROM activities;

-- --------------------------------------------------- 4e. foreign keys
CREATE INDEX CONCURRENTLY IF NOT EXISTS integration_credentials_connection_idx
  ON integration_credentials (connection_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS team_members_team_idx
  ON team_members (team_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS portal_access_grants_portal_identity_idx
  ON portal_access_grants (portal_identity_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS portal_sessions_portal_identity_idx
  ON portal_sessions (portal_identity_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS kb_articles_category_ref_idx
  ON kb_articles (category_id) WHERE category_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS whatsapp_messages_template_idx
  ON whatsapp_messages (template_id) WHERE template_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS webhook_deliveries_replay_of_idx
  ON webhook_deliveries (replay_of_id) WHERE replay_of_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS ai_agent_runs_parent_idx
  ON ai_agent_runs (parent_run_id) WHERE parent_run_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS ai_action_requests_policy_idx
  ON ai_action_requests (policy_id) WHERE policy_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS workspace_invites_invited_by_idx
  ON workspace_invites (invited_by) WHERE invited_by IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS workspace_invites_accepted_by_idx
  ON workspace_invites (accepted_by) WHERE accepted_by IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS workspace_invites_revoked_by_idx
  ON workspace_invites (revoked_by) WHERE revoked_by IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS data_requests_requested_by_idx
  ON data_requests (requested_by) WHERE requested_by IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS data_requests_completed_by_idx
  ON data_requests (completed_by) WHERE completed_by IS NOT NULL;

-- A changed column type, an index on an expression and CREATE STATISTICS all
-- start empty, and the planner guesses until the next automatic ANALYZE.
ANALYZE activities;
ANALYZE files;
ANALYZE email_threads;
ANALYZE whatsapp_conversations;
ANALYZE calls;
ANALYZE notifications;
