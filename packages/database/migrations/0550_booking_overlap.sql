-- 0550_booking_overlap: nobody is booked twice at the same time.
--
-- 0280 refuses a second confirmed booking with the same link and the same
-- start. That leaves two ways for two visitors to book the same person for
-- the same half hour: through two links of that person, and through one link
-- whose times were changed in between (10:00 for an hour, then 10:30). Both
-- visitors find the time free, both are confirmed.
--
-- host_id is the person whose time was booked, and an exclusion constraint
-- lets only one of two overlapping confirmed bookings in. It compares within
-- one workspace: a workspace does not know what its members do in another one,
-- so its page would go on offering a time that can never be booked.
--
-- btree_gist is what lets the constraint compare a uuid next to a time range.
-- It ships with Postgres and a database owner may create it without being a
-- superuser.
--
-- DATA THAT IS ALREADY THERE
-- Only bookings that are still to come get a host. Of those that already
-- overlap, the one that starts first has it (the one made first, when they
-- start together) and the others stay without: the constraint ignores them,
-- and nobody's meeting is cancelled by a migration. Past bookings are left
-- alone.
--
-- HOW LONG IT TAKES, AND WHAT IT BLOCKS
-- Measured with 320k bookings, 20k of them still to come: 1 s, during which
-- bookings can be neither read nor made. Bookings without a host are not part
-- of the constraint, so a long past costs nothing.
-- The code of the previous release does not know the column: what it books
-- meanwhile has no host and is guarded by the index from 0280.
--
-- Down migration:
--   ALTER TABLE bookings DROP CONSTRAINT bookings_host_overlap_excl;
--   ALTER TABLE bookings DROP COLUMN host_id;

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS host_id UUID;

WITH upcoming AS (
  SELECT b.id, b.starts_at, l.owner_id,
    max(b.ends_at) OVER (
      PARTITION BY b.workspace_id, l.owner_id ORDER BY b.starts_at, b.created_at, b.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    ) AS taken_until
  FROM bookings b
  JOIN booking_links l ON l.id = b.booking_link_id
  WHERE b.status = 'confirmed' AND b.deleted_at IS NULL AND b.ends_at > now()
)
UPDATE bookings b
SET host_id = u.owner_id
FROM upcoming u
WHERE b.id = u.id AND (u.taken_until IS NULL OR u.taken_until <= u.starts_at);

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_host_overlap_excl;
ALTER TABLE bookings ADD CONSTRAINT bookings_host_overlap_excl
  EXCLUDE USING gist (
    workspace_id WITH =, host_id WITH =, tstzrange(starts_at, ends_at) WITH &&
  )
  WHERE (status = 'confirmed' AND deleted_at IS NULL AND host_id IS NOT NULL);
