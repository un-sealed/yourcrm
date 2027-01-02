# Backups

The `backup` service of `docker-compose.prod.yml` makes them. It runs every night at `BACKUP_TIME`
(UTC) and saves

- the database, as a `pg_dump` with the number of rows in each table,
- the uploaded files. Files that were replaced or deleted since the last run are moved aside, not lost.

Everything is encrypted with `BACKUP_ENCRYPTION_KEY` before it is written, file names included, and
kept for `BACKUP_KEEP_DAYS` days. The newest three are kept however old they are. With
`BACKUP_OFFSITE_BUCKET` set, a second copy goes to another S3 provider. Without it, losing the server
means losing the backups too.

Once a week, after a nightly run, the newest backup is restored into a scratch database. Every table
must have exactly as many rows as it had when the backup was made, and a sample of the uploaded files
is read back and compared.

The names below are commands for:

```bash
cd /opt/unsealed-crm
./infrastructure/deploy/compose.sh run --rm backup <command>
```

| Command                             | What it does                                                       |
| ----------------------------------- | ------------------------------------------------------------------ |
| `status`                            | Last good backup and restore test, and what went wrong since then  |
| `now`                               | Makes a backup. A deploy does this too, before it changes anything |
| `list`                              | The backups on this server                                         |
| `test`                              | The weekly restore test, now                                       |
| `restore database <name or latest>` | Goes back to a backup, see below                                   |
| `restore files <name or latest>`    | Brings back missing files. Never overwrites or deletes any         |
| `fetch`                             | Downloads the backups from the second place, for a new server      |
| `adopt`                             | Lets this server add to the second place, see below                |

## When something is wrong

The service turns `unhealthy` in `compose.sh ps` when a run or a restore test failed, or when the last
good backup is older than 26 hours. `status` names the step that failed, `compose.sh logs backup`
shows the details. A failed run is repeated every 30 minutes, and of the attempts of one day only the last
one is kept. With the `monitoring` profile the same problems arrive as an email or webhook call.

A run stops when the disk has less free space than the database takes up, or than the new uploaded
files need, because a full disk would stop the live database.

A run also refuses when the second place holds backups of another server. A server that replaces a lost
one starts empty. Its backup would pass for the newest one, and its empty bucket for the newest state
of the uploaded files. So bring the data back first, as described in "A new server from the backups" in
[docs/deployment.md](../../docs/deployment.md). Only if the data on this server is already the right one,
for example because just the volume with the backups was lost, run `adopt` once instead.

## Going back to a backup

```bash
./infrastructure/deploy/compose.sh stop api worker backup
./infrastructure/deploy/compose.sh run --rm backup restore database latest
./infrastructure/deploy/compose.sh run --rm backup restore files latest
./infrastructure/deploy/compose.sh up -d
```

The database is restored next to the one in use and only takes its place once every table matches.
Until then nothing changes. The old one is kept as `unsealed_crm_before_<time>`; delete it when you no
longer need it:

```bash
./infrastructure/deploy/compose.sh exec postgres psql -c 'drop database "unsealed_crm_before_<time>"'
```

## Files that are too big to copy

With many files at an S3 provider, a full copy may not fit on this server. Set `BACKUP_FILES=false`
and turn on versioning for the bucket instead. The database is still saved.
