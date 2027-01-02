# ---------------------------------------------------------------------------
# Unsealed CRM: production images.
#
#   server   API, worker, database migrations and admin commands (Bun)
#   web      the Next.js app (Node)
#   backup   nightly backups and restores (Postgres client tools, rclone)
#
# Build all three: docker buildx bake -f infrastructure/docker/bake.hcl --load
# Run them:        docs/deployment.md
#
# The final images hold what runs and nothing else: no package manager, no source and, except for
# `backup`, no shell. Settings and secrets come from the environment when a container starts.
#
# Base images are pinned by version and digest. To update one, look up the digest with
# `docker buildx imagetools inspect <image>:<version>` and change both. Bun has to match
# `packageManager` in package.json, Postgres the server in docker-compose.prod.yml.
# ---------------------------------------------------------------------------

FROM oven/bun:1.4.2-distroless@sha256:1a0c31c7c5f9d193aedf60fe1cebdeb76ac8f6e29f24be8dd8cbd6df72df26ec AS bun
# Node 24 is the long-term release Next.js tests against and uses in its own Docker example.
FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS node
FROM rclone/rclone:1.76.1@sha256:62dae32d3bf7a5d665b6bdb184ae8a154f94a4ef3481de0172d9f25768166134 AS rclone

# ---- Dependencies ---------------------------------------------------------

# Every package.json, found by pattern: a new workspace must not break the build. The next stage
# copies from here, so its cached install stays valid until one of these files changes.
FROM node AS manifests
COPY . /source
RUN mkdir /manifests && cd /source \
  && cp --parents package.json bun.lock bunfig.toml apps/*/package.json packages/*/package.json /manifests

FROM node AS dependencies
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY --from=manifests /manifests ./
RUN --mount=type=cache,id=unsealed-crm-bun,target=/root/.bun/install/cache \
  bun install --frozen-lockfile
COPY tsconfig.json tsconfig.base.json ./
COPY packages packages

# ---- Builds ---------------------------------------------------------------

# Each program becomes one file with everything it imports, so the image needs no node_modules.
# `--env=disable` in these build scripts matters: without it Bun writes the build machine's
# NODE_ENV into the bundle, and the production safety checks would never run.
FROM dependencies AS build-server
COPY apps/api apps/api
COPY apps/worker apps/worker
RUN bun run --cwd apps/api build \
  && bun run --cwd apps/worker build \
  && bun run --cwd packages/database build

FROM dependencies AS build-web
COPY apps/web apps/web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 NEXT_STANDALONE=1
# With Node, like the image that runs the result. `bun run` would start Next on Bun.
RUN cd apps/web && node node_modules/next/dist/bin/next build && mkdir -p /empty

# ---- server ---------------------------------------------------------------

FROM bun AS server
WORKDIR /app
COPY --from=build-server /app/packages/database/migrations packages/database/migrations
COPY --from=build-server /app/packages/database/dist packages/database/dist
COPY --from=build-server /app/apps/worker/dist apps/worker/dist
COPY --from=build-server /app/apps/api/dist apps/api/dist
COPY infrastructure/docker/healthcheck.mjs infrastructure/docker/bunfig.toml ./
# Shown by /health, in logs and in error reports. Last, so a new version reuses every layer above.
ARG RELEASE_VERSION=local
ENV NODE_ENV=production RELEASE_VERSION=${RELEASE_VERSION}
# `nonroot` of the base image, as a number so that orchestrators can check it is not root.
USER 65532:65532
EXPOSE 4000
ENTRYPOINT ["/usr/local/bin/bun"]
CMD ["apps/api/dist/index.js"]
# For the API. The worker and the one-off commands set their own in docker-compose.prod.yml.
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --start-interval=1s --retries=3 \
  CMD ["/usr/local/bin/bun", "healthcheck.mjs", "http://127.0.0.1:4000/health"]

# ---- web ------------------------------------------------------------------

FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd AS web
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=build-web /app/apps/web/.next/standalone ./
COPY --from=build-web /app/apps/web/.next/static apps/web/.next/static
COPY --from=build-web /app/apps/web/public apps/web/public
# The only folder Next writes to: resized images and cached pages.
COPY --from=build-web --chown=65532:65532 /empty apps/web/.next/cache
COPY infrastructure/docker/healthcheck.mjs ./
ARG RELEASE_VERSION=local
# Docker sets HOSTNAME to the container id, and Next would listen on that address only.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 RELEASE_VERSION=${RELEASE_VERSION}
USER 65532:65532
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/node"]
CMD ["apps/web/server.js"]
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --start-interval=1s --retries=3 \
  CMD ["/usr/local/bin/node", "healthcheck.mjs", "http://127.0.0.1:3000/health"]

# ---- backup ---------------------------------------------------------------

# The same image as the database server, so pg_dump always matches it and hosts that run both
# download it once.
FROM pgvector/pgvector:1.0.0-pg16-trixie@sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30 AS backup
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone
COPY --from=rclone /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY infrastructure/backup /opt/backup
# New volumes take over owner and mode of the folder they are mounted on.
RUN install -d -m 0700 -o postgres -g postgres /backups \
  && install -d -m 0755 -o postgres -g postgres /metrics
ARG RELEASE_VERSION=local
ENV RELEASE_VERSION=${RELEASE_VERSION}
USER postgres
ENTRYPOINT ["/opt/backup/backup"]
CMD ["schedule"]
HEALTHCHECK --interval=1m --timeout=10s --start-period=15m --retries=3 CMD ["/opt/backup/backup", "status"]
