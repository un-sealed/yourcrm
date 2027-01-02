#!/bin/sh
# `docker compose` for this installation: adds the settings file and the release that is running.
#
#   ./infrastructure/deploy/compose.sh ps
#   ./infrastructure/deploy/compose.sh logs --since 10m api
#   ./infrastructure/deploy/compose.sh run --rm admin grant you@example.com
set -eu

root=$(cd "$(dirname "$0")/../.." && pwd)
ENV_FILE=${ENV_FILE:-$root/infrastructure/env.production}
export ENV_FILE
if [ ! -f "$ENV_FILE" ]; then
  echo "There are no settings at $ENV_FILE. Create them with: $root/infrastructure/deploy/create-env.sh <domain>" >&2
  exit 1
fi

if ! docker compose version > /dev/null 2>&1; then
  echo "This account cannot use Docker Compose. Is it installed (docker-compose-plugin), and is the account in the group docker?" >&2
  exit 1
fi

# One word away from losing the database, the uploaded files and the backups on this server.
down='' volumes=''
for argument; do
  case $argument in
    down) down=1 ;;
    --volumes* | -v* | -[!-]*v*) volumes=$argument ;;
  esac
done
if [ -n "$down" ] && [ -n "$volumes" ] && [ "${DELETE_ALL_DATA:-}" != yes ]; then
  echo "'$volumes' deletes the database, the uploaded files and the backups. If you want that: DELETE_ALL_DATA=yes $0 $*" >&2
  exit 1
fi

# Written by deploy.sh: RELEASE_VERSION and IMAGE_PREFIX.
release=$root/.deploy/current
[ -f "$release" ] || release=/dev/null

exec docker compose --project-directory "$root" --file "$root/docker-compose.prod.yml" \
  --env-file "$ENV_FILE" --env-file "$release" "$@"
