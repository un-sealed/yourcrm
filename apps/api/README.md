# `@unsealed-crm/api` — Hono HTTP layer (thin)

Layering (enforced): route -> middleware -> validation -> permission check
-> domain service (`@unsealed-crm/crm`) -> repository -> PostgreSQL. No business
logic in handlers.

- `src/index.ts` — Bun.serve bootstrap, env validated at startup, running
  requests finished before exit.
- `src/app.ts` — `createApp()` composition (used by tests too).
- `src/middleware/` — request id, client address, log line, response
  headers, rate limits, cross-site check, body size, auth, error envelopes.
  `app.ts` holds the order and why it matters.
- `src/lib/rate-limit.ts` — every request budget in one table, counted in
  Redis and, while Redis is down, per process.
- `src/routes/health.ts` — `/health` (the process is up), `/ready` (503 when
  Postgres or Redis is down or the process is stopping, `degraded` for
  storage and the worker), `/metrics`.
- `src/routes/v1.ts` — URL-prefix versioning (`/api/v1`, additive `/v2`).
- `src/routes/openapi.ts` — OpenAPI stub; Phase 1 generates from routes.
- `src/lib/authorization.ts` — route-level permission helper.
