-- 0551_forget_visitor_address_hashes: the addresses of form visitors, gone.
--
-- form_submissions.ip_hash was meant as a fingerprint that says nothing about
-- the visitor. It was a 64-bit checksum without a key over the form's id and
-- the IP address, and there are only four billion IPv4 addresses: whoever can
-- read the column tries them all in minutes and has the address. Nothing in
-- the product ever read it, so it is no longer written, and this file clears
-- what was stored, with the copies that went into saved form.submitted events
-- and into the audit log.
--
-- THE COLUMN STAYS
-- While a deploy is under way the previous release still inserts into it, and
-- a visitor's answers would be lost without it. What it writes meanwhile, here
-- and in the copies, is cleared by the migration that drops the column, in a
-- later release.
--
-- HOW LONG IT TAKES, AND WHAT IT BLOCKS
-- Measured with 300k submissions: 7 s. For the last 3.5 s, while the audit log
-- is cleaned, every change in the app waits, because each one writes to it.
--
-- Down migration: none. The values are gone on purpose.

UPDATE form_submissions SET ip_hash = NULL WHERE ip_hash IS NOT NULL;

UPDATE workflow_runs SET trigger_payload = trigger_payload #- '{after,ipHash}'
WHERE trigger_payload #> '{after,ipHash}' IS NOT NULL;

UPDATE ai_agent_runs SET trigger_payload = trigger_payload #- '{after,ipHash}'
WHERE trigger_payload #> '{after,ipHash}' IS NOT NULL;

-- The exact text that was or will be sent, signed again on every attempt.
UPDATE webhook_deliveries SET body = regexp_replace(body, '"ipHash":"[0-9a-f]*"', '"ipHash":null')
WHERE event_name = 'form.submitted' AND body LIKE '%"ipHash":"%';

-- The audit log refuses every change, so its guard is off for this one
-- statement. It comes last, because nothing can be written to the log until
-- this file is done.
ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_mutate;
UPDATE audit_events SET after = after - 'ipHash'
WHERE object = 'form_submission' AND after ? 'ipHash';
ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_mutate;
