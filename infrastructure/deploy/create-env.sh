#!/bin/sh
# Writes the settings file for a new server, with fresh secrets. Never prints them and never
# replaces a file that exists: the secrets in it belong to data that was already written.
set -eu

usage() {
  cat <<'TEXT'
Usage: create-env.sh <domain> [options]

  <domain>             where the product will live, e.g. app.example.com

  --storage            keep uploaded files on this server, at files.<domain>
  --files <domain>     the same, at another address
  --monitoring         watch the server and send alerts
  --output <file>      default: infrastructure/env.production
  --http-port <port>   for tests on a machine whose ports 80 and 443 are taken
  --https-port <port>
TEXT
}
fail() { echo "create-env.sh: $*" >&2; exit 1; }

here=$(cd "$(dirname "$0")/.." && pwd)
template=$here/env.production.example
output=$here/env.production
domain='' files='' profiles='' http_port='' https_port=''

while [ $# -gt 0 ]; do
  case $1 in
    -h | --help) usage; exit 0 ;;
    --storage) files=${files:-default} ;;
    --monitoring) profiles=monitoring ;;
    --files | --output | --http-port | --https-port)
      [ $# -ge 2 ] || fail "$1 needs a value"
      case $1 in
        --files) files=$2 ;;
        --output) output=$2 ;;
        --http-port) http_port=$2 ;;
        --https-port) https_port=$2 ;;
      esac
      shift
      ;;
    -*) usage >&2; fail "unknown option $1" ;;
    *) [ -z "$domain" ] || fail "more than one domain: $domain and $1"; domain=$1 ;;
  esac
  shift
done

[ -n "$domain" ] || { usage >&2; exit 1; }
[ "$files" != default ] || files=files.$domain
for name in "$domain" $files; do
  case $name in
    *[!a-zA-Z0-9.-]* | .* | -* | *..*) fail "'$name' is not a domain. Write it without https:// and without a path." ;;
  esac
done
for port in $http_port $https_port; do
  case $port in *[!0-9]*) fail "'$port' is not a port" ;; esac
done
[ ! -e "$output" ] || fail "$output exists already. Edit that file, or move it away if this is a new server."

secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }

# name=value pairs to fill in. Hexadecimal secrets need no escaping in addresses.
port=${https_port:+:$https_port}
values="APP_URL=https://$domain$port
ENCRYPTION_KEY=$(secret)
POSTGRES_PASSWORD=$(secret)
POSTGRES_ADMIN_PASSWORD=$(secret)
REDIS_PASSWORD=$(secret)
BACKUP_ENCRYPTION_KEY=$(secret)"
if [ -n "$files" ]; then
  profiles=storage${profiles:+,$profiles}
  values="$values
FILES_URL=https://$files$port
STORAGE_ACCESS_KEY=$(secret | cut -c1-20)
STORAGE_SECRET_KEY=$(secret)"
fi
values="$values
COMPOSE_PROFILES=$profiles"

umask 077
# Through a file in the same folder, so that an interrupted run leaves no half-written settings.
draft=$output.new.$$
trap 'rm -f "$draft"' EXIT
{
  # On standard input, because a process list shows the arguments of every command.
  printf '%s\n' "$values" | awk -v template="$template" '
    { at = index($0, "="); value[substr($0, 1, at - 1)] = substr($0, at + 1) }
    END {
      while ((got = (getline line < template)) > 0) {
        name = line; sub(/=.*/, "", name)
        if (name in value) { print name "=" value[name]; delete value[name] } else print line
      }
      if (got < 0) { print "cannot read " template > "/dev/stderr"; exit 1 }
      for (name in value) { print "the template has no line for " name > "/dev/stderr"; exit 1 }
    }'
  [ -z "$http_port$https_port" ] || printf '\n# ---- Ports ----\n\nHTTP_PORT=%s\nHTTPS_PORT=%s\n' "${http_port:-80}" "${https_port:-443}"
} > "$draft"
mv "$draft" "$output"
trap - EXIT

echo "Wrote $output with new secrets. Only your account can read it."
echo
echo "Open it and fill in:"
[ -n "$files" ] || echo "  - the storage for uploaded files (STORAGE_*), or start again with --storage"
echo "  - the mail server (EMAIL_FROM and SMTP_*)"
echo "  - the second place for backups (BACKUP_OFFSITE_*)"
case $profiles in *monitoring*) echo "  - who gets alerts (ALERT_EMAIL_TO or ALERT_WEBHOOK_URL)" ;; esac
echo
echo "DNS: $domain${files:+ and $files} must point at this server."
echo "Then save a copy of the file in a password manager."
