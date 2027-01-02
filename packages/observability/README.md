# `@unsealed-crm/observability`

Logging and error reporting for every server process. No dependencies.

```ts
import {
  captureException,
  flushObservability,
  initObservability,
  logger,
} from "@unsealed-crm/observability"

initObservability({ service: "worker" }) // once, first thing at start

logger.info("job_done", { jobId, durationMs })

try {
  await work()
} catch (err) {
  captureException(err, { msg: "job_failed", jobId, attempts })
}

await flushObservability() // last, during shutdown
```

- **Log lines** are one JSON object each: `time`, `level`, `msg`, `service`, `release`, then your
  fields. `msg` is a fixed snake_case name; anything variable goes in a field. `LOG_LEVEL` decides
  what is written (`debug`, `info`, `warn`, `error`; default `info`).
- **`captureException`** writes an `error` line with the stack and the causes. When `SENTRY_DSN` is
  set it also sends the error to Sentry, or to any server that speaks its protocol. It returns at
  once and never throws. Reports are limited to 60 a minute per process, and to 10 for one kind of
  error, so that one which keeps happening does not hide the others. Pass `untrusted: true` for
  anything a visitor could have made up: all of it together counts as one kind.
- **Scrubbing** removes secrets and personal data from everything before it is written or sent: by
  field name (`password`, `email`, `token`, ...) and by pattern inside text. It is a safety net, not
  permission to log records. Pass ids.
- **Tests** never report: the `SENTRY_DSN` in your `.env` is ignored under `bun test`.
- A process that speaks a protocol on stdout (MCP over stdio) must pass
  `write: (line) => console.error(line)`.
