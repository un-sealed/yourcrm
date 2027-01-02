-- Fill an EMPTY, migrated database with realistic volume, to measure queries
-- and migrations. At scale 1 (about 2 GB, 2 minutes): 50k companies, 200k
-- people, 100k deals, 1M activities, 200k tasks, and matching email, files,
-- notifications, tickets, webhook and workflow logs, audit rows and search
-- documents.
--
--   createdb unsealed_crm_volume
--   DATABASE_URL=.../unsealed_crm_volume bun run db:migrate
--   psql .../unsealed_crm_volume -v scale=1 -f packages/database/scripts/volume.sql
--   dropdb unsealed_crm_volume
--
-- What makes it realistic: 20 workspaces of very different size (the first
-- holds half of everything) whose rows are interleaved in time, as they are
-- in a shared table; names that repeat; 3% deleted rows.
--
-- Refuses any database whose name does not contain "volume".

\set ON_ERROR_STOP on
\if :{?scale}
\else
  \set scale 1
\endif
DO $$ BEGIN
  IF current_database() NOT LIKE '%volume%' THEN
    RAISE EXCEPTION 'volume.sql only runs in a database with "volume" in its name';
  END IF;
  PERFORM setseed(0.42);
END $$;

SET synchronous_commit = off;
SET work_mem = '128MB';

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION pg_temp.pick(words text[]) RETURNS text LANGUAGE sql VOLATILE AS
  $$ SELECT words[1 + floor(random() * cardinality(words))::int] $$;
-- A stable, valid (version 4) id for the n-th row of a kind.
CREATE FUNCTION pg_temp.id_of(kind text, n bigint) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT overlay(overlay(md5(kind || n) PLACING '4' FROM 13) PLACING '8' FROM 17)::uuid $$;

CREATE TEMP TABLE words AS SELECT
  '{Ada,Alan,Amit,Ana,Ben,Carla,Chen,Dana,Diego,Elena,Emma,Farah,Grace,Hugo,Ines,Ivan,Jane,Jonas,Kofi,Lara,Leo,Liam,Maria,Mei,Nina,Noah,Olga,Omar,Paul,Priya,Quinn,Rosa,Sam,Sara,Tara,Tom,Uma,Victor,Wendy,Yuki}'::text[] AS first,
  '{Adams,Baker,Bauer,Brown,Chen,Costa,Diaz,Evans,Fischer,Garcia,Gupta,Haddad,Hansen,Ito,Jones,Kaya,Khan,Kim,Kowalski,Lee,Lopez,Meyer,Moreau,Nguyen,Novak,Okafor,Olsen,Patel,Petrov,Reyes,Rossi,Santos,Schmidt,Silva,Singh,Smith,Tanaka,Taylor,Weber,Wilson}'::text[] AS last,
  '{Acme,Apex,Atlas,Beacon,Borealis,Cedar,Cobalt,Delta,Ember,Falcon,Harbor,Helix,Indigo,Juniper,Keystone,Lumen,Meridian,Nimbus,Orchid,Pioneer,Quartz,Ridge,Summit,Terra,Umbra,Vertex,Willow,Zenith}'::text[] AS brand,
  '{Software,Industries,Logistics,Foods,Energy,Health,Media,Partners,Systems,Retail,Labs,Group}'::text[] AS trade,
  '{"Renewal terms were discussed and a follow-up was agreed.","Asked for pricing of the larger plan before the board meeting.","Left a voicemail, will try again on Thursday.","Sent the security questionnaire and the signed agreement.","Introduced the new account owner and reviewed open tickets.","Wants a demo for the operations team next month.","No budget this quarter, revisit after the summer.","Confirmed the rollout plan for the second office."}'::text[] AS sentence;

-- Workspace `no` owns the n-th row when its range holds a number derived from n.
CREATE TEMP TABLE ws AS
  SELECT no, pg_temp.id_of('workspace', no) AS id,
         CASE no WHEN 1 THEN 0 WHEN 2 THEN 500 WHEN 3 THEN 650 ELSE 750 + (no - 4) * 250 / 17 END AS lo,
         CASE no WHEN 1 THEN 500 WHEN 2 THEN 650 WHEN 3 THEN 750 ELSE 750 + (no - 3) * 250 / 17 END AS hi
  FROM generate_series(1, 20) no;
CREATE TEMP TABLE slot AS
  SELECT s AS slot, ws.no, ws.id AS workspace_id FROM generate_series(0, 999) s JOIN ws ON s >= lo AND s < hi;
CREATE UNIQUE INDEX ON slot (slot);
-- Row number, its workspace, one of that workspace's 5 users, its age.
CREATE FUNCTION pg_temp.rows_of(kind text, total numeric) RETURNS TABLE
  (n bigint, workspace_id uuid, user_id uuid, at timestamptz, gone timestamptz) LANGUAGE sql VOLATILE AS $$
  SELECT g.n, s.workspace_id, pg_temp.id_of('user', s.no * 10 + g.n % 5),
         now() - interval '730 days' * (1 - g.n / total::float8),
         CASE WHEN random() < 0.03 THEN now() END
  FROM generate_series(1, total::bigint) g(n)
  JOIN slot s ON s.slot = (hashtext(kind || g.n) & 2147483647) % 1000
  ORDER BY g.n $$;

-- ------------------------------------------------------------- workspaces
INSERT INTO workspaces (id, name, slug) SELECT id, 'Workspace ' || no, 'volume-' || no FROM ws;
INSERT INTO users (id, email, name)
  SELECT pg_temp.id_of('user', no * 10 + u), 'user' || u || '@volume-' || no || '.example.com', 'User ' || u
  FROM ws, generate_series(0, 4) u;
INSERT INTO memberships (workspace_id, user_id, role)
  SELECT id, pg_temp.id_of('user', no * 10 + u), CASE u WHEN 0 THEN 'owner' ELSE 'member' END
  FROM ws, generate_series(0, 4) u;
INSERT INTO pipelines (id, workspace_id, name, is_default)
  SELECT pg_temp.id_of('pipeline', no), id, 'Sales Pipeline', true FROM ws;
INSERT INTO pipeline_stages (id, workspace_id, pipeline_id, name, position, probability)
  SELECT pg_temp.id_of('stage', no * 10 + p), id, pg_temp.id_of('pipeline', no), 'Stage ' || p, p, p * 20
  FROM ws, generate_series(0, 5) p;

-- ---------------------------------------------------------------- records
\echo companies
INSERT INTO companies (id, workspace_id, owner_id, created_by, created_at, updated_at, deleted_at, name, domain, industry, status)
  SELECT pg_temp.id_of('company', n), workspace_id, user_id, user_id, at, at, gone,
         pg_temp.pick(brand) || ' ' || pg_temp.pick(trade) || ' ' || n, 'company' || n || '.example.com',
         pg_temp.pick(trade), CASE WHEN random() < 0.9 THEN 'active' ELSE 'archived' END
  FROM pg_temp.rows_of('company', 50000 * :scale), words;
-- The k-th company / person of a workspace, so links stay inside one.
CREATE TEMP TABLE company_no AS
  SELECT id, workspace_id, row_number() OVER w - 1 AS k, name FROM companies WINDOW w AS (PARTITION BY workspace_id ORDER BY id);
ALTER TABLE ws ADD companies bigint, ADD people bigint;
UPDATE ws SET companies = (SELECT count(*) FROM company_no c WHERE c.workspace_id = ws.id);

\echo people
INSERT INTO people (id, workspace_id, owner_id, created_by, created_at, updated_at, deleted_at, first_name, last_name, title, company_id, status)
  SELECT pg_temp.id_of('person', n), r.workspace_id, user_id, user_id, at, at, gone,
         pg_temp.pick(first), pg_temp.pick(last), pg_temp.pick('{Buyer,Director,Engineer,Founder,Manager,Owner}'), c.id,
         CASE WHEN random() < 0.9 THEN 'active' ELSE 'archived' END
  FROM pg_temp.rows_of('person', 200000 * :scale) r
  JOIN ws ON ws.id = r.workspace_id
  LEFT JOIN company_no c ON c.workspace_id = r.workspace_id AND c.k = r.n % ws.companies, words;
INSERT INTO person_emails (workspace_id, person_id, email, is_primary)
  SELECT workspace_id, id, lower(first_name || '.' || last_name || '@') || left(id::text, 8) || '.example.com', true FROM people;
CREATE TEMP TABLE person_no AS
  SELECT id, workspace_id, row_number() OVER w - 1 AS k, first_name || ' ' || last_name AS name, company_id
  FROM people WINDOW w AS (PARTITION BY workspace_id ORDER BY id);
UPDATE ws SET people = (SELECT count(*) FROM person_no p WHERE p.workspace_id = ws.id);
ANALYZE ws; ANALYZE company_no; ANALYZE person_no;

\echo leads
INSERT INTO leads (workspace_id, owner_id, created_by, created_at, updated_at, deleted_at, first_name, last_name, email, company_name, source, status)
  SELECT workspace_id, user_id, user_id, at, at, gone, pg_temp.pick(first), pg_temp.pick(last), 'lead' || n || '@example.com',
         pg_temp.pick(brand) || ' ' || pg_temp.pick(trade), pg_temp.pick('{web,referral,event,import}'), pg_temp.pick('{new,working,qualified,converted}')
  FROM pg_temp.rows_of('lead', 50000 * :scale), words;

\echo deals
INSERT INTO deals (id, workspace_id, owner_id, created_by, created_at, updated_at, deleted_at, name, amount, pipeline_id, stage_id, stage, probability, expected_close_date, person_id, company_id, notes)
  SELECT pg_temp.id_of('deal', n), r.workspace_id, user_id, user_id, at, at + (now() - at) * random(), gone,
         split_part(p.name, ' ', 2) || ' ' || pg_temp.pick('{renewal,expansion,pilot,rollout,upgrade}') || ' ' || n,
         CASE WHEN random() < 0.9 THEN round((random() * 90000 + 500)::numeric, 2) END,
         pg_temp.id_of('pipeline', ws.no), pg_temp.id_of('stage', ws.no * 10 + n % 6),
         pg_temp.pick('{qualification,discovery,proposal,negotiation,won,won,won,lost,lost,lost}'), (random() * 100)::int,
         (at + interval '60 days')::date, p.id, p.company_id, pg_temp.pick(sentence)
  FROM pg_temp.rows_of('deal', 100000 * :scale) r
  JOIN ws ON ws.id = r.workspace_id
  JOIN person_no p ON p.workspace_id = r.workspace_id AND p.k = r.n % ws.people, words;

\echo activities
INSERT INTO activities (workspace_id, owner_id, created_by, created_at, updated_at, deleted_at, title, type, subject_type, subject_id, body, status, due_at)
  SELECT r.workspace_id, user_id, user_id, at, at, gone,
         pg_temp.pick('{Call with,Email to,Meeting with,Note on}') || ' ' || p.name, pg_temp.pick('{call,email,meeting,note,note}'),
         'person', p.id, pg_temp.pick(sentence), CASE WHEN random() < 0.8 THEN 'completed' ELSE 'open' END, at
  FROM pg_temp.rows_of('activity', 1000000 * :scale) r
  JOIN ws ON ws.id = r.workspace_id
  JOIN person_no p ON p.workspace_id = r.workspace_id AND p.k = (r.n * 7) % ws.people, words;

\echo tasks
INSERT INTO tasks (workspace_id, owner_id, created_by, assignee_id, created_at, updated_at, deleted_at, title, description, status, priority, due_date, person_id)
  SELECT r.workspace_id, user_id, user_id, pg_temp.id_of('user', ws.no * 10 + (random() * 4)::int), at, at, gone,
         pg_temp.pick('{Call,Email,Prepare quote for,Follow up with}') || ' ' || p.name, pg_temp.pick(sentence),
         pg_temp.pick('{open,in_progress,completed,completed,completed}'), pg_temp.pick('{low,medium,high}'), (at + interval '14 days'), p.id
  FROM pg_temp.rows_of('task', 200000 * :scale) r
  JOIN ws ON ws.id = r.workspace_id
  JOIN person_no p ON p.workspace_id = r.workspace_id AND p.k = (r.n * 3) % ws.people, words;

-- --------------------------------------------------- mail, files, logs
\echo email
INSERT INTO email_threads (id, workspace_id, owner_id, created_by, created_at, updated_at, deleted_at, subject, normalized_subject, message_count, last_message_at, person_id)
  SELECT pg_temp.id_of('thread', n), r.workspace_id, user_id, user_id, at, at, gone, 'Re: offer ' || n, 'offer ' || n, 4, at + interval '2 days', p.id
  FROM pg_temp.rows_of('thread', 50000 * :scale) r
  JOIN ws ON ws.id = r.workspace_id
  JOIN person_no p ON p.workspace_id = r.workspace_id AND p.k = r.n % ws.people;
INSERT INTO email_messages (workspace_id, thread_id, created_at, updated_at, direction, status, subject, from_address, body_text, snippet, sent_at, person_id)
  SELECT t.workspace_id, t.id, t.created_at + m * interval '12 hours', t.created_at, CASE m % 2 WHEN 0 THEN 'inbound' ELSE 'outbound' END,
         'sent', t.subject, 'someone@example.com', repeat(pg_temp.pick(sentence) || ' ', 8), pg_temp.pick(sentence), t.created_at, t.person_id
  FROM email_threads t, generate_series(0, 3) m, words;

\echo files, notifications, audit
INSERT INTO files (workspace_id, owner_id, created_by, created_at, updated_at, deleted_at, file_name, mime_type, size_bytes, storage_key, subject_type, subject_id)
  SELECT r.workspace_id, user_id, user_id, at, at, gone, 'Offer ' || n || '.pdf', 'application/pdf', (random() * 5e6)::int, 'volume/' || n, 'person', p.id
  FROM pg_temp.rows_of('file', 50000 * :scale) r
  JOIN ws ON ws.id = r.workspace_id
  JOIN person_no p ON p.workspace_id = r.workspace_id AND p.k = r.n % ws.people;
INSERT INTO notifications (workspace_id, user_id, created_at, updated_at, type, title, read_at)
  SELECT workspace_id, user_id, at, at, 'mention', 'You were mentioned in note ' || n, CASE WHEN random() < 0.9 THEN at END
  FROM pg_temp.rows_of('notification', 200000 * :scale);
INSERT INTO audit_events (workspace_id, actor_id, created_at, action, object, record_id, after, source)
  SELECT workspace_id, user_id, at, pg_temp.pick('{create,update,update,delete}'), pg_temp.pick('{person,company,deal,task}'),
         gen_random_uuid(), jsonb_build_object('name', 'Record ' || n, 'status', 'active'), 'user'
  FROM pg_temp.rows_of('audit', 500000 * :scale);

\echo tickets, calls, webhooks, workflows, forms, custom objects
INSERT INTO tickets (workspace_id, created_by, created_at, updated_at, deleted_at, subject, description, status, priority, requester_id, assignee_id)
  SELECT r.workspace_id, user_id, at, at, gone, 'Question about offer ' || n, pg_temp.pick(sentence),
         pg_temp.pick('{open,pending,resolved,closed,closed,closed}'), pg_temp.pick('{low,normal,normal,high}'), p.id, user_id
  FROM pg_temp.rows_of('ticket', 50000 * :scale) r
  JOIN ws ON ws.id = r.workspace_id
  JOIN person_no p ON p.workspace_id = r.workspace_id AND p.k = r.n % ws.people, words;
INSERT INTO calls (workspace_id, owner_id, created_by, created_at, updated_at, deleted_at, direction, status, from_number, to_number, started_at, person_id)
  SELECT r.workspace_id, user_id, user_id, at, at, gone, pg_temp.pick('{inbound,outbound}'), 'completed', '+15550100', '+15550199', at, p.id
  FROM pg_temp.rows_of('call', 50000 * :scale) r
  JOIN ws ON ws.id = r.workspace_id
  JOIN person_no p ON p.workspace_id = r.workspace_id AND p.k = r.n % ws.people;
INSERT INTO webhook_subscriptions (id, workspace_id, name, target_url, event_names, secret_ciphertext, secret_iv, secret_auth_tag)
  SELECT pg_temp.id_of('hook', no), id, 'Hook', 'https://example.com/hook', '["person.updated"]', 'x', 'x', 'x' FROM ws;
INSERT INTO webhook_deliveries (workspace_id, subscription_id, event_id, event_name, body, status, created_at, updated_at)
  SELECT r.workspace_id, pg_temp.id_of('hook', ws.no), 'event-' || n, 'person.updated', '{"id":"' || n || '"}',
         CASE WHEN random() < 0.97 THEN 'succeeded' ELSE 'failed' END, at, at
  FROM pg_temp.rows_of('delivery', 200000 * :scale) r JOIN ws ON ws.id = r.workspace_id;
INSERT INTO workflows (id, workspace_id, name, trigger_event) SELECT pg_temp.id_of('workflow', no), id, 'Flow', 'person.updated' FROM ws;
INSERT INTO workflow_runs (workspace_id, workflow_id, trigger_event_id, trigger_event, status, created_at, updated_at)
  SELECT r.workspace_id, pg_temp.id_of('workflow', ws.no), 'event-' || n, 'person.updated',
         CASE WHEN random() < 0.97 THEN 'completed' ELSE 'failed' END, at, at
  FROM pg_temp.rows_of('run', 200000 * :scale) r JOIN ws ON ws.id = r.workspace_id;
INSERT INTO forms (id, workspace_id, name, public_id) SELECT pg_temp.id_of('form', no), id, 'Contact', 'volume-form-' || no FROM ws;
INSERT INTO form_submissions (workspace_id, form_id, created_at, updated_at, deleted_at, values, submitter_email)
  SELECT r.workspace_id, pg_temp.id_of('form', ws.no), at, at, gone, jsonb_build_object('name', 'Visitor ' || n), 'visitor' || n || '@example.com'
  FROM pg_temp.rows_of('submission', 50000 * :scale) r JOIN ws ON ws.id = r.workspace_id;
INSERT INTO custom_object_definitions (id, workspace_id, slug, name, plural_name) SELECT pg_temp.id_of('object', no), id, 'vehicle', 'Vehicle', 'Vehicles' FROM ws;
INSERT INTO custom_object_records (workspace_id, object_id, owner_id, created_by, created_at, updated_at, deleted_at, display_name, field_values)
  SELECT r.workspace_id, pg_temp.id_of('object', ws.no), user_id, user_id, at, at, gone, 'Vehicle ' || n, jsonb_build_object('plate', 'AB-' || n, 'seats', n % 7)
  FROM pg_temp.rows_of('record', 100000 * :scale) r JOIN ws ON ws.id = r.workspace_id;

\echo search index
INSERT INTO search_index (workspace_id, owner_id, object_type, record_id, title, subtitle, body, record_updated_at)
  SELECT workspace_id, owner_id, 'person', id, first_name || ' ' || last_name, title, NULL, updated_at FROM people WHERE deleted_at IS NULL
  UNION ALL SELECT workspace_id, owner_id, 'company', id, name, domain, industry, updated_at FROM companies WHERE deleted_at IS NULL
  UNION ALL SELECT workspace_id, owner_id, 'deal', id, name, stage, notes, updated_at FROM deals WHERE deleted_at IS NULL
  UNION ALL SELECT workspace_id, owner_id, 'task', id, title, status, description, updated_at FROM tasks WHERE deleted_at IS NULL;

DROP TABLE words, ws, slot, company_no, person_no;
VACUUM (ANALYZE);
SELECT relname AS "table", n_live_tup AS rows, pg_size_pretty(pg_total_relation_size(relid)) AS size
FROM pg_stat_user_tables WHERE n_live_tup > 1000 ORDER BY pg_total_relation_size(relid) DESC;
