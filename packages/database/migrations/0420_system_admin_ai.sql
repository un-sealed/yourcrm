-- 0420_system_admin_ai: the system-admin role, installation-wide AI provider
-- connections, and a system audit trail.
--
-- SYSTEM ADMIN IS NOT A WORKSPACE ROLE
-- ------------------------------------
-- users.system_role marks the people who run the SOFTWARE (today:
-- 'system_admin'). It is independent of memberships.role: a workspace
-- owner/admin runs their own team's CRM and never gets system powers from
-- that. Granted from the command line (`bun run system-admin:grant <email>`)
-- until the admin website exists.
--
-- ai_connections IS INSTALLATION-WIDE
-- -----------------------------------
-- A saved OpenAI-compatible endpoint (base URL, sealed API key, model). At
-- most ONE row is active; the assistant, AI agents and conversation
-- intelligence of EVERY workspace use it, falling back to the AI_BASE_URL /
-- AI_API_KEY / AI_DEFAULT_MODEL environment when none is active. No
-- workspace_id on purpose: which model the product calls is a property of
-- the installation, managed by system admins.
--
-- The key is sealed with AES-256-GCM (ENCRYPTION_KEY) by the integrations
-- cipher (0180_integrations.sql); secret_hint is the masked display value and
-- the only key-derived value an API response carries.
--
-- system_audit_events records system-admin actions. audit_events needs a
-- workspace and these actions have none.
--
-- Down migration: DROP TABLE system_audit_events, ai_connections;
-- ALTER TABLE users DROP COLUMN system_role.

ALTER TABLE users ADD COLUMN IF NOT EXISTS system_role VARCHAR(32);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_system_role_chk') THEN
    ALTER TABLE users ADD CONSTRAINT users_system_role_chk
      CHECK (system_role IS NULL OR system_role IN ('system_admin'));
  END IF;
END $$;
COMMENT ON COLUMN users.system_role IS
  'Installation-wide role (system_admin) — runs the software; independent of workspace roles.';

CREATE TABLE IF NOT EXISTS ai_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID,
  updated_by UUID,
  deleted_at TIMESTAMPTZ,
  name VARCHAR(120) NOT NULL,
  base_url VARCHAR(500) NOT NULL,
  model VARCHAR(200) NOT NULL,
  secret_algorithm VARCHAR(32) NOT NULL DEFAULT 'aes-256-gcm',
  secret_key_version VARCHAR(32) NOT NULL,
  secret_ciphertext TEXT NOT NULL,
  secret_iv TEXT NOT NULL,
  secret_auth_tag TEXT NOT NULL,
  secret_hint VARCHAR(64) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  last_tested_at TIMESTAMPTZ,
  last_test_ok BOOLEAN,
  last_test_message TEXT
);
-- One active connection for the whole installation. Switching is
-- "deactivate all, then activate one" in a transaction.
CREATE UNIQUE INDEX IF NOT EXISTS ai_connections_active_uidx
  ON ai_connections ((TRUE))
  WHERE is_active AND deleted_at IS NULL;

COMMENT ON TABLE ai_connections IS
  'Installation-wide OpenAI-compatible AI endpoints (system admins); the active one serves every workspace, else AI_* env.';
COMMENT ON COLUMN ai_connections.secret_hint IS
  'Masked API key for display (prefix…last4). The only key-derived value an API response may contain.';

CREATE TABLE IF NOT EXISTS system_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_id UUID,
  action VARCHAR(64) NOT NULL,
  object VARCHAR(64) NOT NULL,
  record_id UUID,
  before JSONB,
  after JSONB,
  correlation_id VARCHAR(128)
);
CREATE INDEX IF NOT EXISTS system_audit_events_created_idx
  ON system_audit_events (created_at DESC);
COMMENT ON TABLE system_audit_events IS
  'What system admins changed (AI connections, …). Never holds secrets.';
