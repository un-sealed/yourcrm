-- 0553_cs_account_after_delete: a second customer success account for a
-- company whose first one was deleted.
--
-- A company has one account at a time. The index from 0300 also counted
-- deleted ones, so after deleting an account nobody could make a new one for
-- that company, and the app said it already has one.
--
-- HOW LONG IT TAKES, AND WHAT IT BLOCKS
-- The table has at most one row per company, so the new index is built in a
-- moment. Accounts can be neither read nor changed meanwhile.
--
-- Down migration (fails while a company has a deleted and a current account):
--   DROP INDEX cs_accounts_workspace_company_uidx;
--   CREATE UNIQUE INDEX cs_accounts_workspace_company_uidx
--     ON cs_accounts (workspace_id, company_id);

DROP INDEX IF EXISTS cs_accounts_workspace_company_uidx;
CREATE UNIQUE INDEX cs_accounts_workspace_company_uidx
  ON cs_accounts (workspace_id, company_id) WHERE deleted_at IS NULL;
