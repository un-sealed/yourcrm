# `@unsealed-crm/workflows`

The contracts of all background work: which jobs exist, in which queue, what they
carry, how often they are tried, and the id that keeps the same work from being
queued twice.

Nothing here talks to Redis or knows BullMQ. Another queue system would mean
changes in `packages/runtime`, and nowhere else.

| Concern                                        | Home                                    |
| ---------------------------------------------- | --------------------------------------- |
| What a job decides and writes                  | the domain service in `packages/crm`    |
| Name, queue, payload, id and attempts of a job | **here** (`src/jobs`, listed in `JOBS`) |
| Queueing, event path, schedules, handlers      | `packages/runtime`                      |
| The process that runs them                     | `apps/worker`                           |

- A payload is checked when the job is added and again when it runs. It carries
  ids, not records.
- An id is built with `jobKey(...)`, because BullMQ refuses `:` in it. It only
  saves work. What makes running a job twice harmless is the claim in Postgres.

How to add a job: [`packages/runtime/README.md`](../runtime/README.md).
