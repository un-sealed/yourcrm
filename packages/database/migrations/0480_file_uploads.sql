-- 0480_file_uploads: files that the server has seen, and attachments of emails.
--
-- migrate:no-transaction
-- Statement by statement, so that the indexes can be built while the
-- application keeps writing. Every statement may run twice.
--
-- 1. files.status, files.discard_after
--   'pending'  somebody asked for an upload link. Nobody sees the file yet.
--   'draft'    it has arrived, and was chosen for an email that is not sent yet.
--              Only the person writing that email can use it. Sending makes it
--              'ready'. Without this, every file that was attached by mistake
--              would stay in the list of files for others to open.
--   'ready'    the server found the stored object and compared size and type.
--   'canceled' given up. The row stays for a while, because its link may still
--              work: whatever arrives with it has to be found and removed.
-- From discard_after on, the clean-up may remove a row that is not 'ready',
-- together with what is stored for it. Without that moment an object could
-- stay in the bucket that no row knows of.
-- Until now a row was written on the word of the browser, whether the file had
-- arrived or not. Rows from before this migration are 'ready', because there
-- is nothing to wait for.
--
-- What such a row says about WHERE its file lies was sent by the client too.
-- That is not repaired here: the application refuses to open anything outside
-- the workspace's own part of the bucket, whatever the row says. The notice
-- below only tells how many files that will affect.
--
-- 2. email_attachments.file_id
-- The stored file of an attachment, sent or received. NULL = only its name is
-- known. storage_key of that table is not used any more: where a file lies is
-- written in one place, files.storage_key. Removing a file for good leaves the
-- email with the name of what was attached.
--
-- 3. Indexes for the clean-up of uploads nobody finished and of deleted files,
-- and for adding up what a workspace stores (answered from the index alone).
--
-- Locks: adding the columns blocks the two tables for a moment (the check
-- reads files once, about 0.2 s per million rows). The rest blocks nothing.
-- Down migration: ALTER TABLE email_attachments DROP COLUMN file_id;
-- ALTER TABLE files DROP COLUMN status, DROP COLUMN discard_after;
-- DROP INDEX files_usage_idx, files_deleted_idx. The other indexes go with the
-- columns.

ALTER TABLE files ADD COLUMN IF NOT EXISTS status VARCHAR(16) NOT NULL DEFAULT 'ready'
  CONSTRAINT files_status_chk CHECK (status IN ('pending', 'draft', 'ready', 'canceled'));
ALTER TABLE files ADD COLUMN IF NOT EXISTS discard_after TIMESTAMPTZ;
COMMENT ON COLUMN files.status IS
  'pending = upload link given out, nobody sees the file yet; draft = chosen for an email that is not sent yet, only for its uploader; ready = the stored object was checked; canceled = given up';
COMMENT ON COLUMN files.discard_after IS
  'Not ready by then: the clean-up removes the row and what is stored for it';

ALTER TABLE email_attachments ADD COLUMN IF NOT EXISTS file_id UUID
  CONSTRAINT email_attachments_file_id_fkey REFERENCES files (id) ON DELETE SET NULL;
COMMENT ON COLUMN email_attachments.storage_key IS 'Not used any more: see file_id';

DO $$
DECLARE foreign_keys BIGINT;
BEGIN
  SELECT count(*) INTO foreign_keys FROM files
  WHERE NOT starts_with(storage_key, workspace_id::text || '/');
  IF foreign_keys > 0 THEN
    RAISE NOTICE '% file(s) name a place outside their workspace: they stay in the list but cannot be opened', foreign_keys;
  END IF;
END $$;

CREATE INDEX CONCURRENTLY IF NOT EXISTS files_discard_idx
  ON files (discard_after) WHERE status <> 'ready';
CREATE INDEX CONCURRENTLY IF NOT EXISTS files_deleted_idx
  ON files (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS files_usage_idx
  ON files (workspace_id, size_bytes);
CREATE INDEX CONCURRENTLY IF NOT EXISTS email_attachments_file_idx
  ON email_attachments (file_id) WHERE file_id IS NOT NULL;
