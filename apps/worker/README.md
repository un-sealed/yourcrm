# `@unsealed-crm/worker`

The process that does the background work: it reacts to domain events, runs
workflows, sends webhooks and repeats the scheduled jobs. Which jobs there are is
in `packages/workflows`, what they do in `packages/runtime`. Start there to add
something: [`packages/runtime/README.md`](../../packages/runtime/README.md).

- `src/index.ts` — entry point, `src/run.ts` — the whole process: environment,
  heartbeat, schedules, shutdown.
- `src/worker.ts` — one BullMQ worker per queue with its own concurrency, and
  what is logged about a job.
- `src/health.ts` — `GET /health` on `WORKER_HEALTH_PORT` (4200): 200 while it
  takes jobs, 503 without Redis or while it stops. Two workers on one computer
  need two ports.

It needs Postgres and Redis. `bun run dev` starts it with everything else, and it
says `worker_waiting_for_redis` when Redis is missing. Run as many as you like.

On SIGTERM it takes no new jobs, gives running ones 25 seconds and exits with 0.
Give it 35 seconds before you kill it. What it could not finish, or what a crash
interrupted, is picked up by another worker within a few minutes.

## Tests

`bun test` needs no services. `bun run test:integration` starts the API and the
worker as real processes against a real Postgres and Redis, stops Redis, kills
workers, and checks that nothing is lost or done twice:

    TEST_DATABASE_URL=postgres://... TEST_REDIS_URL=redis://127.0.0.1:6379/15 bun run test:integration

It creates and drops its own Postgres database. In Redis it deletes the jobs of
all queues, so name a database nobody else uses.
