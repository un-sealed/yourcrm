# infrastructure

Everything that runs the product on a server. How to set one up, step by step:
[docs/deployment.md](../docs/deployment.md).

| Path                                        | What it is                                                                             |
| ------------------------------------------- | -------------------------------------------------------------------------------------- |
| `../Dockerfile`                             | The images `server` (API, worker, migrations, admin commands), `web` and `backup`      |
| `../docker-compose.prod.yml`                | The whole stack on one server                                                          |
| `../docker-compose.yml`                     | For development and CI: Postgres, Redis, storage and a mail catcher, without the apps  |
| `env.production.example`                    | Every setting of a server, explained                                                   |
| `docker/`                                   | How the images are built and checked (`bake.hcl`, health check)                        |
| `caddy/`                                    | The entrance: HTTPS, which address goes where, what stays private                      |
| `postgres/`                                 | Runs once when the database is created: the app's own account and the vector extension |
| `deploy/`                                   | The scripts below                                                                      |
| [`backup/`](backup/README.md)               | Nightly backups, the weekly restore test, restoring                                    |
| [`observability/`](observability/README.md) | Alerts and numbers                                                                     |

| Script                 | For                                                                               |
| ---------------------- | --------------------------------------------------------------------------------- |
| `deploy/bootstrap.sh`  | Prepares an empty Ubuntu server                                                   |
| `deploy/create-env.sh` | Writes the settings file with new secrets                                         |
| `deploy/compose.sh`    | `docker compose` with the right files and the version in use. Always use this one |
| `deploy/deploy.sh`     | Puts a version into service, and takes it back when it does not work              |
| `deploy/smoke.sh`      | Checks a running site from outside                                                |

## Try it on your own computer

Nothing here touches the usual ports 80 and 443, or the services for development:

```bash
docker buildx bake -f infrastructure/docker/bake.hcl --load
./infrastructure/deploy/create-env.sh localhost --storage --http-port 8080 --https-port 8443
./infrastructure/deploy/compose.sh up -d --wait
./infrastructure/deploy/compose.sh cp caddy:/data/caddy/pki/authorities/local/root.crt /tmp/ca.crt
./infrastructure/deploy/smoke.sh https://localhost:8443 --here --cacert /tmp/ca.crt
```

The browser warns about the certificate, because Caddy signs the one for `localhost` itself. To remove
everything again, including the data:

```bash
DELETE_ALL_DATA=yes ./infrastructure/deploy/compose.sh down -v && rm infrastructure/env.production
```

## Choices

- **One server, no Kubernetes.** Compose, Caddy and a deploy script keep visitors from noticing an update,
  which is what a cluster would be for at this size. Nothing ties the images to it.
- **No container for the MCP server.** It talks over standard input and output, so nobody could reach it as
  a service. Caddy already sends `/mcp` to the API for the day it is served over HTTP.
- **Versity S3 Gateway for files**, because MinIO's community edition is archived and its images were
  withdrawn. It keeps uploads as plain files. Any other S3 service works by changing settings.
- **The app's database account owns its database and nothing else.** A migration that needs more, such as
  a new extension, fails here although it works on a development machine. CI runs the migrations with
  this account as well, in the job that starts the production stack.
