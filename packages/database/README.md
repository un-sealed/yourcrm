# `@unsealed-crm/database`

Shared database access layer — the ONLY place postgres connections are created.

- `src/client.ts` — `getDb()` singleton / `closeDb()`. Apps and domain
  services import this; never call `postgres()` elsewhere.
- `src/schema/` — Drizzle table definitions. `base.ts` holds the
  `BaseRecord` column contract every business table spreads in.
- `src/repositories/` — `createBaseRepository()` gives domain repos
  workspace scoping, soft-delete filtering and cursor pagination.
- `migrations/*.sql` — applied in order by `src/migrate.ts`.
- `src/seed.ts`, `src/seed-demo.ts` — deterministic demo data
  (`bun run db:seed`, then `bun run db:seed:demo`; with `SEED_RESET=1` they
  delete their rows first). They create accounts with a published password
  and refuse to run when `NODE_ENV=production`.
- `drizzle.config.ts` — settings for drizzle-kit. Migrations are written by
  hand: `db:generate` knows none of them and would emit every table as new.

## Migrations

`bun run db:migrate` applies what is missing, `--status` lists every file,
`--dry-run` shows what would be applied. Exit code 0 means the database is as
described. It is safe to run during a deploy: two runs at once take turns,
each file runs in one transaction (unless it opts out, see below), and a
statement that cannot get its table lock within 3 seconds steps back and tries
again, so it never holds up the site. Tools and tests call `runMigrations(url, options)` or
`readMigrationStatus(url)` from `@unsealed-crm/database/src/migrate`.

- **Never edit a file that is merged.** Its checksum is stored when it is
  applied, and a changed file stops every later run. Write a new file.
- Use the next free number (`0500_name.sql`); only add, never drop or rename
  what the running release still uses: it keeps running until the new one has
  started.
- On a table with many rows use `CREATE INDEX CONCURRENTLY` and
  `NOT VALID` + `VALIDATE CONSTRAINT`. Both need the line
  `-- migrate:no-transaction` in the file, which runs it statement by
  statement. After a failure the finished ones stay and the next run starts
  from the top, so every statement must be safe to run twice. See
  `0440_production_hardening.sql`.
- Change `src/schema/` in the same commit. A test compares the two.

Migrations need a direct connection, or a pooler in session mode: the lock
that makes runs take turns is lost in transaction mode.

## Connections

Every process has one pool: at most `DATABASE_POOL_MAX` connections (10), idle
ones are closed after a minute, and a statement is cancelled after
`DATABASE_STATEMENT_TIMEOUT_MS` (30000, 0 = no limit). `pg_stat_activity` shows
who is connected as `unsealed-crm-api`, `unsealed-crm-worker` and so on
(`PGAPPNAME` overrides the name). Call `closeDb()` on shutdown after the last
request or job: it lets running and queued queries finish, for 5 seconds at
most. Migrations use a connection of their own without the statement timeout.

The limit is a start-up parameter of the connection. PgBouncer refuses every
connection that has one it does not know: add `statement_timeout` to its
`ignore_startup_parameters` and set the limit on the role instead
(`ALTER ROLE ... SET statement_timeout`).

## Rules for repositories

- **Every statement names its workspace**, also when the code around it has
  just checked the record, and also in joins. `src/tenant-isolation.test.ts`
  reads all statements and fails on one that does not; the few that cannot are
  listed there with the reason.
- **Check an id from the input before storing it as a reference**: a foreign
  key accepts a row of another workspace. `assertReference()` wants a live
  record, `assertSameWorkspace()` also takes a deleted one. Both throw
  `ReferenceNotFoundError` (`code: "NOT_FOUND"`), which the API answers
  with 404.
- **Page with `keyset()`** (`src/repositories/keyset.ts`). `nextCursor` is the
  id of the last row; the sort order needs an index that ends in `id`.
- drizzle wraps what the driver throws: ask `isUniqueViolation(err)` or
  `databaseErrorCode(err)` (`src/postgres-errors.ts`), not `instanceof`.
- `bigint` columns come back as text from `db.execute(...)`; through the schema
  (`mode: "number"`) they are numbers.

## Tests

`bun test` needs no services. `TEST_DATABASE_URL=postgres://... bun run
test:integration` runs the tests in `src/integration` against a real server
(with the variable set, `bun test` includes them). Every suite creates a
database of its own there and drops it, so the role needs the `CREATEDB` right
and existing data is never touched. They cover the migration runner, the pool, paging, the seeds, that the schema equals the migrations,
and that no repository function lets one workspace read or change another's
rows. A new repository function is included by itself; if the test says it has
no effect, tell it how to call the function in `ARGUMENTS`.

`scripts/volume.sql` fills an empty database with realistic volume (200k
people, 1M activities) to measure a query or a migration before it ships.

## Extensions

pgvector / pg_trgm are enabled in `0000_extensions.sql` for future AI
retrieval and fuzzy search. Domain tables (people, companies, leads, …)
are added by module agents following the `0001_foundation.sql` pattern.

## People tables (module reference)

- `src/schema/people.ts` — `people` (+ `person_emails`, `person_phones`).
  `company_id` is a plain uuid with an index and no FK (companies land
  later); contact tables FK to `people(id)` with cascade.
- `src/repositories/people-repository.ts` — `createPeopleRepository()`
  wraps `createBaseRepository(people)` and adds search, contact methods
  and one-primary-per-channel enforcement. Import via subpath (repositories
  are not barrelled):
  `import { createPeopleRepository } from "@unsealed-crm/database/src/repositories/people-repository"`
- `migrations/0010_people.sql` — the DDL mirror of the schema file.

## Search index (cross-module contract)

- `src/schema/search.ts` — `search_index`, one denormalized row per indexed
  record. `record_id` is a plain uuid with an index and no FK (it points into
  whichever module table `object_type` names). `search_vector` is a GENERATED
  STORED `tsvector` (`simple` config, weighted title/subtitle/body) behind a
  GIN index. `owner_id` + `visibility` carry the record-level permission facts
  the query filters on.
- `src/repositories/search-repository.ts` — `createSearchRepository()` with
  `upsert` (idempotent on workspace + object type + record id),
  `removeByRecord`, `findByRecord` and a ranked `query`. Import via subpath.
- `migrations/0110_search.sql` — the DDL mirror of the schema file.

Modules do not write this table directly: they call the indexing service in
`@unsealed-crm/crm/src/search`, which applies permissions and audit.

## Workflow automation tables (engine contract)

- `src/schema/automation.ts` — `workflows` (definition: trigger event,
  FilterTree conditions, ordered actions, enabled/disabled),
  `workflow_runs` (one per triggering event) and `workflow_run_steps`
  (one per action attempt). Foreign keys stay inside this migration;
  `owner_id` / `actor_id` are plain uuid columns.
- Two UNIQUE indexes carry the engine's guarantees, not hygiene:
  - `workflow_runs_event_idx (workflow_id, trigger_event_id)` —
    IDEMPOTENCY. A redelivered event cannot create a second run.
  - `workflow_run_steps_index_idx (run_id, step_index)` — the per-step
    claim. A retried job resumes instead of re-applying an action.
    `createRun` and `claimRunStep` insert `ON CONFLICT DO NOTHING` and
    report `created` / `claimed`, so idempotency is a Postgres result the
    domain service reads rather than a decision it makes.
- `workflow_runs.depth` is the cascade counter behind loop protection.
- `src/repositories/automation-repository.ts` — CRUD, the two idempotent
  writes, run history, plus the action sinks (`updateTargetField`,
  `attachTagByName`, `createNotification`). `WORKFLOW_TARGET_OBJECTS` is
  an allowlist of objects and writable fields in the same spirit as
  `REPORT_OBJECTS`: naming a field is the only way to make an automation
  able to write it, and each write goes through the owning module's own
  repository so no business rule is duplicated.
- `migrations/0190_automation.sql` — the DDL mirror of the schema file.

## AI governance tables (approval-queue contract)

- `src/schema/ai-governance.ts` — `ai_policies` (per object + action:
  `require_approval` | `auto_apply` | `forbidden`), `ai_action_requests`
  (one proposed mutation: actor, model, run id, polymorphic target,
  before/after diff, rationale, lifecycle) and `ai_action_approvals` (the
  one human decision a request may receive).
- The target of an action is the POLYMORPHIC pair
  (`object_type`, `record_id`) with no foreign key: this module governs
  objects whose modules may not exist yet, and applying always goes
  through the owning module's domain service.
- Two database facts carry the module's guarantees, not hygiene:
  - `ai_action_approvals_request_idx (request_id)` UNIQUE — one decision
    per request, forever. `recordDecision` inserts
    `ON CONFLICT DO NOTHING` and reports `created`.
  - `ai_action_requests.apply_claimed_at` / `revert_claimed_at` —
    claim-before-apply. `claimRequestApply` is a conditional UPDATE on
    `status = 'approved' AND apply_claimed_at IS NULL`, so exactly one
    caller can ever apply a request; everybody else gets
    `claimed: false`.
- `ai_policies_scope_idx` is UNIQUE per workspace `WHERE deleted_at IS
NULL`, so a scope has one live rule and can be re-created after
  deletion. The column default is `require_approval` — the deny-by-human
  default lives in the DDL too.
- `src/repositories/ai-governance-repository.ts` — policy CRUD, request
  CRUD, the two claims and the one decision, with statuses, actions,
  actor types, decisions and modes validated against the schema
  allowlists before they reach SQL.
- `migrations/0350_ai_governance.sql` — the DDL mirror of the schema file.

## Settings, teams & compliance tables (spec 40 + 41)

- `src/schema/settings.ts` — `workspaceTeams` (`teams`),
  `workspaceTeamMembers` (`team_members`), `workspaceInvites` and
  `dataRequests`. Exports are prefixed because one generated barrel covers
  every module's schema. `membership_id` and `subject_id` are plain indexed
  uuids: `memberships` and `people` belong to other modules.
- The **workspace profile is the `workspaces` row**, not a side table:
  `0320_settings.sql` added `date_format`, `logo_url`, `brand_color` and
  `support_email` next to the existing name/timezone/currency, so a
  workspace has exactly one source of truth.
- `workspace_invites.token_hash` is the SHA-256 hex of a 32-byte CSPRNG
  token (`@unsealed-crm/auth` `tokens.ts` — the session primitive). The raw
  token is never stored; resending rotates the hash and the expiry.
- `data_requests` (GDPR/DPDP) stores ids and status only. An export is
  assembled live from the owning module when it is downloaded, so
  answering a privacy request never duplicates the subject's data at rest.
- `src/repositories/settings-repository.ts`,`teams-repository.ts`,
  `compliance-repository.ts` — imported by subpath. They share a keyset
  cursor over `(created_at, id)` (`encodeSettingsCursor`), which the
  foundation's id-only cursor does not provide.

### `audit_events` is append-only — enforced

`createAuditLogReader()` has exactly two methods, `list` and `findById`.
There is no update, delete or restore on the audit path anywhere, and
`0320_settings.sql` installs `audit_events_reject_mutation()` plus two
triggers that make UPDATE, DELETE and TRUNCATE on `audit_events` raise.
`writeAudit()` only inserts, so nothing legitimate is affected; a future
"fix up an audit row" patch fails loudly instead of succeeding quietly.

## AI agent tables (spec 36)

- `src/schema/ai-agents.ts` — `ai_agents` (instructions, model, the
  allowlisted tool names, trigger, owner and the per-run budgets) and
  `ai_agent_runs` (one execution: trigger, steps, tool calls, proposals,
  tokens, latency, `cost_micros`, outcome and a `step_log` of tool names,
  outcomes, durations and proposal ids).
- There is no agent-action table on purpose: an agent never changes a
  record, so a proposed change is an `ai_action_requests` row owned by the
  approval queue (0350), and `step_log` carries the request ids.
- The database facts that carry the module's guarantees:
  - `ai_agent_runs_event_idx (agent_id, trigger_event_id)` UNIQUE — one
    run per triggering event, forever. `createRun` inserts
    `ON CONFLICT DO NOTHING` and reports `created`, which is what makes a
    redelivered event cost nothing.
  - `max_steps` / `max_tool_calls` / `max_total_tokens` are CHECK-bounded
    to the domain layer's ceilings (12 / 24 / 200000), so writing straight
    to the table cannot widen a budget.
  - `depth` + `parent_run_id` carry cascade-loop protection, as on
    `workflow_runs`.
- `src/repositories/ai-agents-repository.ts` — definition CRUD, the
  idempotent run insert, run history and the accounting update, with
  statuses, trigger types and tool names validated against the schema
  allowlists before they reach SQL. Nothing in it writes another module's
  table.
- `migrations/0400_ai_agents.sql` — the DDL mirror of the schema file.
