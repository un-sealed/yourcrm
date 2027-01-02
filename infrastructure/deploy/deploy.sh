#!/usr/bin/env bash
# Puts a release into service on this server. When the new one does not work, the old one comes back.
#
#   deploy.sh <version> [--images <prefix>] [--skip-backup]
#   deploy.sh --rollback      back to the release before this one
#
# In this order: download, backup, migrations, restart, health, smoke test. Until the restart the
# site keeps running on the old release, and during it Caddy lets requests wait for a few seconds.
#
# Going back changes the programs, not the database: migrations only ever add things, so the release
# before keeps working with a newer database. It is no way to get data back; for that there are backups.
#
# A release is docker-compose.prod.yml and infrastructure/, plus three images in a registry or built
# here. The workflow deploy.yml copies the files to .deploy/releases/<version> and starts the
# deploy.sh in there. Started anywhere else, the script deploys the files it was started from.
#
# Exit status: 0 done, 1 failed and the site runs as before, 3 failed and the site needs help.
set -Eeuo pipefail

usage() { sed -n '4,5s/^# \{0,1\}//p' "$0" >&2; exit 2; }
say() { echo "$(date -u +%H:%M:%S) $*"; }
fail() { echo "deploy: $*" >&2; exit 1; }

version='' prefix=${IMAGE_PREFIX:-} backup=1 rollback=''
while [ $# -gt 0 ]; do
  case $1 in
    --images) prefix=${2:?--images needs a value}; shift ;;
    --skip-backup) backup= ;;
    --rollback) rollback=1 ;;
    -*) usage ;;
    *) [ -z "$version" ] || usage; version=$1 ;;
  esac
  shift
done
[ -n "$version$rollback" ] && [ -z "${version:+$rollback}" ] || usage
[[ $version =~ ^[A-Za-z0-9_.-]{0,100}$ ]] || fail "'$version' cannot be the name of a release"

source=$(cd "$(dirname "$0")/../.." && pwd)
case $source in
  */.deploy/releases/*) site=${source%/.deploy/releases/*} ;;
  *) site=$source ;;
esac
deploy=$site/.deploy
export ENV_FILE=${ENV_FILE:-$site/infrastructure/env.production}
[ -f "$ENV_FILE" ] || fail "there are no settings at $ENV_FILE. Create them with $source/infrastructure/deploy/create-env.sh <domain> --output $ENV_FILE"
chmod 600 "$ENV_FILE"

mkdir -p "$deploy/releases" "$deploy/log"
echo '*' > "$deploy/.gitignore"
exec 9> "$deploy/lock"
flock --nonblock 9 || fail "another deploy is running"

# value <name> <file>: a line of a settings file, the last one if there are several.
value() { { [ -f "$2" ] && sed -n "s/^$1=//p" "$2" | tail -n 1; } || true; }
old_version=$(value RELEASE_VERSION "$deploy/current") old_prefix=$(value IMAGE_PREFIX "$deploy/current")
if [ -n "$rollback" ]; then
  version=$(value RELEASE_VERSION "$deploy/previous") prefix=$(value IMAGE_PREFIX "$deploy/previous")
  [ -n "$version" ] || fail "there is no release before this one"
  source=$deploy/releases/$version backup=
fi
prefix=${prefix:-${old_prefix:-unsealed-crm}}
app_url=$(value APP_URL "$ENV_FILE")

# Everything also goes to a file, and a lost SSH connection does not stop a deploy half way.
trap '' HUP PIPE
log=$deploy/log/$(date -u +%Y%m%dT%H%M%SZ)-$version.log
exec > >(exec tee --output-error=warn-nopipe --append "$log") 2>&1

# use <version> <prefix>: puts the files of a release in place and points compose to its images.
# File by file, because Caddy has the folder open.
use() {
  tar -C "$deploy/releases/$1" -cf - docker-compose.prod.yml infrastructure | tar -C "$site" -xf -
  export RELEASE_VERSION=$1 IMAGE_PREFIX=$2
}
compose() { "$site/infrastructure/deploy/compose.sh" --ansi never --progress quiet "$@"; }

# start: replaces the containers that changed, and succeeds when the site works from outside.
start() {
  # Caddy first, while nobody waits: when its settings change, it drops the requests that are
  # waiting for a program to come back.
  compose up -d --no-deps --wait --wait-timeout 60 caddy || return 1
  compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile 2> /dev/null || { echo "Caddy refused its settings." >&2; return 1; }
  compose up -d --wait --wait-timeout 180 web api worker || return 1
  compose up -d --remove-orphans || return 1
  # Read at start only, and mounted, so compose does not notice a change.
  if compose config --services | grep -qx prometheus && ! diff -rq "$deploy/releases/$1/infrastructure/observability" "$deploy/releases/$2/infrastructure/observability" > /dev/null 2>&1; then
    compose restart prometheus alertmanager blackbox || return 1
  fi
  # shellcheck disable=SC2086 # several options
  "$site/infrastructure/deploy/smoke.sh" "$app_url" --here --read-only --wait 90 ${SMOKE_OPTIONS:-}
}

step=preparing restarted=
finish() {
  status=$?
  trap - EXIT
  trap '' INT TERM
  [ "$status" != 0 ] || exit 0
  say "FAILED while $step"
  if [ -n "$restarted" ]; then
    compose ps --all || true
    compose logs --tail 30 api worker web migrate || true
  fi
  if [ -z "$old_version" ]; then
    say "This was the first release, so there is none to go back to. Fix the cause and deploy again."
    exit 3
  fi
  use "$old_version" "$old_prefix"
  if [ -z "$restarted" ]; then
    say "The site was not touched. It still runs $old_version."
    exit 1
  fi
  say "going back to $old_version"
  # Here people are waiting already, so the programs come before Caddy.
  compose up -d --wait --wait-timeout 180 web api worker || true
  if start "$old_version" "$version"; then
    say "$version does not work. The site runs $old_version again."
    exit 1
  fi
  say "GOING BACK FAILED TOO. The site needs help now: compose.sh ps, compose.sh logs"
  exit 3
}
trap finish EXIT
trap 'exit 130' INT TERM

say "deploying $version to $app_url (now: ${old_version:-nothing})"
free=$(df --output=avail --block-size=1M "$site" | tail -n 1 | tr -d ' ')
[ "$free" -ge 3000 ] || fail "only $free MB of disk space left. docker system df shows what takes the space"

files=$deploy/releases/$version
if [ "$source" != "$files" ]; then
  rm -rf "$files"
  mkdir -p "$files"
  tar -C "$source" --exclude=infrastructure/env.production -cf - docker-compose.prod.yml infrastructure | tar -C "$files" -xf -
fi
use "$version" "$prefix"

step="checking the settings"
compose config --quiet
step="downloading the images"
say "$step"
echo "$version $prefix" >> "$deploy/seen"
# A version never changes, so what is here already is right. Not with --profile, which would leave out
# the storage and the monitoring: their download could then fail after the restart.
COMPOSE_PROFILES=tools,$(value COMPOSE_PROFILES "$ENV_FILE") compose pull --policy missing --quiet

if [ -n "$backup" ] && [ -n "$old_version" ]; then
  step="making a backup"
  say "$step"
  compose run --rm --no-deps --quiet-pull backup now
fi

step="starting the database"
data=(postgres redis)
if compose config --services | grep -qx storage; then data+=(storage); fi
# Most releases leave these containers alone. One that replaces them has touched the site.
running=$(compose ps --quiet "${data[@]}" | sort)
restarted=1
compose up -d --wait --wait-timeout 120 "${data[@]}"
if [ "$(compose ps --quiet "${data[@]}" | sort)" = "$running" ]; then restarted=; fi

if [ -z "$rollback" ]; then
  step="bringing the database up to date"
  say "$step"
  compose run --rm migrate
fi

step="starting $version"
say "$step"
restarted=1
start "$version" "$old_version"

step="writing down the release"
if [ -n "$old_version" ] && [ "$old_version" != "$version" ]; then mv "$deploy/current" "$deploy/previous"; fi
printf 'RELEASE_VERSION=%s\nIMAGE_PREFIX=%s\n' "$version" "$prefix" > "$deploy/current.new"
mv "$deploy/current.new" "$deploy/current"
trap - EXIT

# Images are big. Of the releases this server has seen, only this one and the one before stay.
before=$(value RELEASE_VERSION "$deploy/previous")
while read -r seen seen_prefix; do
  [ "$seen" != "$version" ] && [ "$seen" != "$before" ] || continue
  docker image rm "$seen_prefix-server:$seen" "$seen_prefix-web:$seen" "$seen_prefix-backup:$seen" > /dev/null 2>&1 || true
  rm -rf "${deploy:?}/releases/$seen"
done < "$deploy/seen"
grep -E "^(${version//./\\.}|${before//./\\.}) " "$deploy/seen" | sort -u > "$deploy/seen.new" || true
mv "$deploy/seen.new" "$deploy/seen"
find "$deploy/log" -name '*.log' -mtime +90 -delete

say "$version is in service"
if [ -z "$old_version" ]; then
  say "waiting for the first backup"
  for _ in {1..30}; do
    if compose exec -T backup /opt/backup/backup status > /dev/null 2>&1; then break; fi
    sleep 2
  done
fi
compose exec -T backup /opt/backup/backup status || say "WARNING: look at the backups, see above"
