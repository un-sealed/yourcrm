-- 0540_api_key_scope: API keys that only work for AI assistants.
--
-- An assistant connected at /mcp can read, and it can suggest changes that
-- wait for a person. The key it signs in with was an ordinary API key though,
-- so an assistant that can also send web requests could have written through
-- /api/v1 with it, past every approval. scope says where a key may be used:
--
--   api   the public API and /mcp (every key made before this migration)
--   mcp   only /mcp
--
-- HOW LONG IT TAKES, AND WHAT IT BLOCKS
-- A column with a constant default is added without rewriting the table. The
-- CHECK reads api_keys once, which has a handful of rows per workspace.
--
-- The previous release ignores the column: while it is still running, or
-- after going back to it, a key with scope 'mcp' works on /api/v1 within its
-- role. Revoke those keys before going back.
--
-- Down migration: ALTER TABLE api_keys DROP COLUMN scope;

ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS scope VARCHAR(16) NOT NULL DEFAULT 'api';

ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS api_keys_scope_chk;
ALTER TABLE api_keys ADD CONSTRAINT api_keys_scope_chk CHECK (scope IN ('api', 'mcp'));
