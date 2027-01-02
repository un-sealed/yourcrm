-- 0460_accounts: a complete account system. Email verification, single-use
-- links, two-step sign-in, invitations by email, and sign-ins that outlive a
-- workspace.
--
-- SAFE ON A DATABASE IN USE
-- Everything is added. Each ALTER changes only the catalog (no table is
-- rewritten or scanned), and the previous version of the API keeps working
-- while the new one is rolled out.
--
-- 1. users.email_verified_at
-- People who are here already count as verified: the default is evaluated once
-- and given to every existing row without touching it. It is dropped again at
-- once, so an address nobody has confirmed stays NULL from now on, also when a
-- future piece of code forgets about the column.
--
-- 2. sessions.workspace_id may be NULL
-- Somebody who was removed from their only workspace can still sign in: to
-- accept an invitation, or to manage their account. Such a session opens
-- nothing that belongs to a workspace.
--
-- 3. workspace_invites.emailed_at
-- Set when our own email carried the CURRENT link; NULL when an admin was
-- given the link to copy. Only the first proves that whoever opens it can
-- read that mailbox, so only the first makes the address count as verified.
-- Without the difference an admin could create a "verified" account in
-- anybody's name.
--
-- 4. account_tokens: password reset, email confirmation, change of address,
-- and the step between password and code when signing in.
-- `token_hash` is SHA-256 over the purpose and a 32-byte random token, so a
-- token is worth nothing for another purpose and the table is worth nothing to
-- somebody who reads it. At most one link per person and purpose is open: a new
-- one replaces the older (`replaced_at`). Signing in on two devices at the same
-- moment is normal, so `sign_in` is exempt.
-- `email` is the address the link was sent to. A link dies with the address.
--
-- 5. user_two_step, user_recovery_codes
-- `sealed_secret` is encrypted with ENCRYPTION_KEY and bound to the person's
-- id, so it cannot be copied to another account. `confirmed_at` is NULL until
-- the person has typed a first code. `last_used_step` is the 30-second step of
-- the last accepted code: every code works once.
--
-- ROLLBACK (loses who has verified and who uses two-step sign-in)
--   DROP TABLE user_recovery_codes, user_two_step, account_tokens;
--   ALTER TABLE workspace_invites DROP COLUMN emailed_at;
--   DELETE FROM sessions WHERE workspace_id IS NULL;
--   ALTER TABLE sessions ALTER COLUMN workspace_id SET NOT NULL;
--   ALTER TABLE users DROP COLUMN email_verified_at;

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE users ALTER COLUMN email_verified_at DROP DEFAULT;

COMMENT ON COLUMN users.email_verified_at IS
  'When the person proved that they can read mail at this address. NULL = not yet.';

ALTER TABLE sessions ALTER COLUMN workspace_id DROP NOT NULL;

ALTER TABLE workspace_invites ADD COLUMN IF NOT EXISTS emailed_at TIMESTAMPTZ;

COMMENT ON COLUMN workspace_invites.emailed_at IS
  'When our email carried the current link. NULL = an admin was given the link to pass on.';

CREATE TABLE IF NOT EXISTS account_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose VARCHAR(32) NOT NULL,
  token_hash VARCHAR(64) NOT NULL,
  email VARCHAR(320) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  replaced_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT account_tokens_purpose_chk
    CHECK (purpose IN ('password_reset', 'email_verify', 'email_change', 'sign_in'))
);

CREATE UNIQUE INDEX IF NOT EXISTS account_tokens_hash_uidx ON account_tokens (token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS account_tokens_open_uidx ON account_tokens (user_id, purpose)
  WHERE used_at IS NULL AND replaced_at IS NULL AND purpose <> 'sign_in';
CREATE INDEX IF NOT EXISTS account_tokens_user_idx ON account_tokens (user_id);
CREATE INDEX IF NOT EXISTS account_tokens_expires_idx ON account_tokens (expires_at);

CREATE TABLE IF NOT EXISTS user_two_step (
  user_id UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sealed_secret TEXT NOT NULL,
  confirmed_at TIMESTAMPTZ,
  last_used_step BIGINT
);

CREATE TABLE IF NOT EXISTS user_recovery_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash VARCHAR(64) NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS user_recovery_codes_uidx
  ON user_recovery_codes (user_id, code_hash);
