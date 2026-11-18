-- 0430_record_visibility: who in a workspace can see which CRM records.
--
-- workspaces.record_visibility is the ONE rule every read path applies —
-- the record screens and API (people, companies, deals, leads, tasks,
-- activities), global search, the dashboard, reports and the AI assistant:
--
--   'own'        members and viewers see only records they own, created or
--                (tasks) are assigned. The default: least access.
--   'workspace'  every member sees every record in the workspace.
--
-- Workspace owners and admins always see the whole workspace. The rule is
-- read on the server per request (auth middleware -> ServiceContext), never
-- supplied by the client. Enforced by `recordScopeFor` /
-- `canSeeRecord` in @unsealed-crm/permissions.
--
-- Down migration: ALTER TABLE workspaces DROP COLUMN record_visibility.

ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS record_visibility VARCHAR(16) NOT NULL DEFAULT 'own';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workspaces_record_visibility_chk') THEN
    ALTER TABLE workspaces ADD CONSTRAINT workspaces_record_visibility_chk
      CHECK (record_visibility IN ('own', 'workspace'));
  END IF;
END $$;
COMMENT ON COLUMN workspaces.record_visibility IS
  'own = members see only their own/assigned records; workspace = members see all. Owners/admins always see all.';
