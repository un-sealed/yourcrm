# `@unsealed-crm/runtime`

What every server process shares: the queues, the event path, live updates and
the services that more than one process needs. Apps import it. Domain packages
(`packages/crm` and below) never do.

**Postgres is the truth, Redis is a hint.** A row says what still has to happen,
a job only makes it happen soon. So a failed enqueue is not an error, and
whoever runs a job must be able to run it twice.

```
write -> getEventBus().emit() -> event.dispatch job -> worker: eventSubscribers
                                 (Redis away: event_outbox, relayed every 15 s)
      -> row + enqueueJob()   -> worker: jobHandlers
                                 (job lost: a reconciler queues the row again)
```

## Add a service

Only when a second process needs it. One that only the API needs stays in its
route module.

1. `src/services/<name>.ts`: `createDefault<Name>Service()` binds the domain
   service to its repositories. Ask for `getDb()` inside, never at import.
2. `export const get<Name>Service = lazyService(createDefault<Name>Service)`,
   and export both from `src/index.ts`. Tests use `get<Name>Service.replace(fake)`.

Roles are looked up with `currentRoleOf()` when the work is done. They never
travel with a job.

## Add a job

1. Define it in `packages/workflows/src/jobs`: name, queue, schema, `jobId`
   (build it with `jobKey()`), attempts. The payload carries ids, not records.
   Add it to `JOBS`, and an example to `jobs.test.ts`.
2. Save the row that says what has to be done, then
   `await enqueueJob(theJob, payload)`. It answers within about a second and
   gives `false` while Redis is away. Do not show that to anybody.
3. Bind it in `src/jobs/index.ts`: `bindJob(theJob, async (payload, job) => …)`.
   What it returns goes into the log: counters and states, no contents.
4. In the handler, claim the row with one conditional `UPDATE` before anything
   leaves the building. Whoever does not get the row does nothing.
5. Find lost work in `src/jobs/reconcile.ts`: rows waiting for too long, and
   rows "in progress" whose worker is gone. Queue them with `{ again: true }`.
   BullMQ silently ignores an id it still keeps, and this gives it a new one.

`notBoundYet(theJob)` is for a job whose service does not exist yet. It fails at
once, and the worker warns about it at startup.

## React to an event

Add `{ name, handle }` to `src/events/subscribers.ts`. It runs in the worker, for
every event of every workspace, at least once:

- look at `event.event` first and return when it is not yours,
- do nothing for an `event.eventId` you have handled (unique index or claim),
- dates are strings, and long texts are shortened (see `event.trimmed`): load the
  record when you need all of it,
- throw when something fails. You get the event again, the others do not.

## Repeat something

Define the job with `defineMaintenanceJob(name)`, bind it, and add it to
`src/schedule.ts` with `every` (milliseconds) or `pattern` (cron, UTC). Each turn
runs once, however many workers there are. Work in batches with a limit.

## Tell a person something at once

`publishToUser(workspaceId, userId, { type, … })`, from any process. There is no
way to address a whole workspace, on purpose. New, read and deleted
notifications are sent by themselves.

## Start and stop a process

`attachEventPublisher(bus)` and `attachRealtimePublisher(bus)` at startup, in every
process whose services emit events. `createShutdown()` lets running work finish,
then closes what you list, in order: queues before `closeAllRedis()`, the
database last. See `apps/worker/src/run.ts`.
