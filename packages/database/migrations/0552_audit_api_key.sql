-- 0552_audit_api_key: which API key a change was made with.
--
-- An API key acts for the person who made it, and audit_events names only that
-- person: a change by a script looked as if they had made it themselves.
--
-- The name and the visible part of the key are written down as they were at the
-- time. The log has to stay readable, and unchanged, after the key is deleted.
-- Rows from before this migration stay without: nobody recorded it.
--
-- HOW LONG IT TAKES, AND WHAT IT BLOCKS
-- Nullable columns without a default only change the catalog: instant, also on
-- a large table.
--
-- Down migration:
--   ALTER TABLE audit_events DROP COLUMN api_key_id, DROP COLUMN api_key_name,
--     DROP COLUMN api_key_hint;

ALTER TABLE audit_events
  ADD COLUMN IF NOT EXISTS api_key_id UUID,
  ADD COLUMN IF NOT EXISTS api_key_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS api_key_hint VARCHAR(64);
