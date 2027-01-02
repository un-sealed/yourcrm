# `@unsealed-crm/config`

Single source of truth for environment configuration.

- `packages/config/src/env.ts` — zod schema + `loadEnv()` / `requireEnv()`.
- Every app (`api`, `worker`, `mcp`, `web` server code) must call one of them
  at startup and fail fast on invalid config.
- Nothing has to be set for local work: every development default points at the
  services in `docker-compose.yml`.
- With `NODE_ENV=production` those defaults are refused. `loadEnv()` throws one
  error that lists every problem: a missing, short or published
  `ENCRYPTION_KEY`, the development database password, MinIO's default keys, an
  `APP_URL` that is not https (http is fine for localhost), and
  `ALLOW_DEV_SESSION`.
- An empty value (`NAME=`) counts as not set.
- Never commit real credentials; copy `.env.example` to `.env`.
