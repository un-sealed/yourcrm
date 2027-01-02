-- 0551_forget_visitor_address_hashes: the addresses of form visitors, gone.
--
-- form_submissions.ip_hash was meant as a fingerprint that says nothing about
-- the visitor. It was a 64-bit checksum without a key over the form's id and
-- the IP address, and there are only four billion IPv4 addresses: whoever can
-- read the column tries them all in minutes and has the address. Nothing in
-- the product ever read it, so it is no longer written, and this file clears
-- what was stored, with the copies that went into saved form.submitted events.
--
-- THE COLUMN STAYS
-- While a deploy is under way the previous release still inserts into it, and
-- a visitor's answers would be lost without it. What it writes meanwhile is
-- cleared by the migration that drops the column, in a later release.
--
-- HOW LONG IT TAKES, AND WHAT IT BLOCKS
-- Measured with 300k submissions: 6 s, during which forms can be sent and read.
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
