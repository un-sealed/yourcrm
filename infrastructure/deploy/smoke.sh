#!/bin/sh
# Checks a running installation from the outside, the way a browser reaches it.
#
#   smoke.sh https://app.example.com               everything; leaves a small test workspace behind
#   smoke.sh https://app.example.com --read-only   changes nothing, for a site with customers
#
#   --here           ask this machine, whatever DNS says
#   --cacert <file>  trust this certificate authority, for addresses like https://localhost
#   --wait <seconds> how long the site may take to start answering (default 60)
#
# To log in instead of signing up, where SIGNUP_MODE is not open: SMOKE_EMAIL and SMOKE_PASSWORD.
# Needs curl. Exits 1 when a check fails.
set -eu

base='' write=1 wait_for=60
here='' cacert=''
while [ $# -gt 0 ]; do
  case $1 in
    --read-only) write= ;;
    --here) here=1 ;;
    --cacert) cacert=$2; shift ;;
    --wait) wait_for=$2; shift ;;
    http://* | https://*) base=${1%/} ;;
    *) sed -n '2,13s/^# \{0,1\}//p' "$0" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$base" ] || { sed -n '2,13s/^# \{0,1\}//p' "$0" >&2; exit 2; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failed=0 checks=0

# ask <method> <path or address> [curl options]: sets $status; body and headers go to files.
ask() {
  method=$1 address=$2
  shift 2
  case $address in http*) ;; *) address=$base$address ;; esac
  status=$(curl --silent --show-error --max-time 30 --request "$method" --output "$tmp/body" \
    --dump-header "$tmp/headers" --write-out '%{http_code}' --cookie "$tmp/cookies" --cookie-jar "$tmp/cookies" \
    ${here:+--connect-to ::127.0.0.1:} ${cacert:+--cacert "$cacert"} "$@" "$address" 2> "$tmp/error") || status="no answer ($(cat "$tmp/error"))"
}
json() { ask "$1" "$2" --header 'content-type: application/json' --header "origin: $base" --data "$3"; }

ok() { checks=$((checks + 1)); echo "ok      $1"; }
bad() { checks=$((checks + 1)); failed=$((failed + 1)); echo "FAILED  $1: $2"; }
# expect <what> <status> [text the body must contain]
expect() {
  if [ "$status" != "$2" ]; then
    bad "$1" "expected $2, got $status $(head -c 300 "$tmp/body" 2> /dev/null | tr '\n' ' ')"
  elif [ -n "${3:-}" ] && ! grep -qF -- "$3" "$tmp/body"; then
    bad "$1" "the answer does not contain '$3'"
  else
    ok "$1"
  fi
}
# First value of a field in a flat piece of JSON. Good enough here, and servers often have no jq.
field() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" "$tmp/body" | head -n 1; }

# ---- Does it answer at all ------------------------------------------------

started=$(date +%s)
while :; do
  ask GET /health
  if [ "$status" = 200 ] && grep -q '"status":"ok"' "$tmp/body"; then break; fi
  if [ $(($(date +%s) - started)) -ge "$wait_for" ]; then break; fi
  sleep 2
done
expect "the web app is up and reaches the API" 200 '"status":"ok"'
if [ "$failed" != 0 ]; then
  echo "$base is not working, so the other checks were not run."
  exit 1
fi

# ---- Without an account ---------------------------------------------------

ask GET /login
expect "the login page opens" 200 "Unsealed CRM"
ask GET /app/people
case $status in
  307 | 302) ok "pages send visitors without a session to the login page" ;;
  *) bad "pages send visitors without a session to the login page" "got $status" ;;
esac
ask GET /api/v1/auth/me
expect "the API asks for a login" 401 '"error"'
json POST /api/v1/auth/login '{"email":"nobody@example.com","password":"not-a-real-password"}'
expect "a wrong password is refused" 401

private=
for path in /ready /metrics /api/../metrics /api/%2e%2e/metrics /api/..%2fready /api/v1/%2e%2e/%2e%2e/metrics; do
  ask GET "$path" --path-as-is
  if [ "$status" = 200 ] || grep -q 'process_\|"redis"' "$tmp/body"; then private="$private $path"; fi
done
if [ -z "$private" ]; then ok "operating data is not public"; else bad "operating data is not public" "open:$private"; fi

case $base in
  https://*)
    ask GET /login
    if grep -qi '^strict-transport-security:' "$tmp/headers"; then
      ok "browsers are told to always use HTTPS"
    else
      bad "browsers are told to always use HTTPS" "no Strict-Transport-Security header"
    fi
    ;;
esac

# ---- With an account ------------------------------------------------------

if [ -n "$write" ]; then
  stamp=$(date +%s)-$$
  if [ -n "${SMOKE_EMAIL:-}" ]; then
    email=$SMOKE_EMAIL password=${SMOKE_PASSWORD:?is needed together with SMOKE_EMAIL}
  else
    email=smoke-$stamp@example.com
    password=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
    json POST /api/v1/auth/signup "{\"name\":\"Smoke test\",\"email\":\"$email\",\"password\":\"$password\",\"workspaceName\":\"Smoke test $stamp\"}"
    expect "sign up" 201
    json POST /api/v1/auth/logout '{}'
    expect "log out" 200
    ask GET /api/v1/auth/me
    expect "the old session is over" 401
  fi
  json POST /api/v1/auth/login "{\"email\":\"$email\",\"password\":\"$password\"}"
  expect "log in" 200
  ask GET /api/v1/auth/me
  expect "the session works" 200 "$email"
  ask GET /app/people
  expect "the people page opens" 200 "Unsealed CRM"

  json POST /api/v1/people "{\"firstName\":\"Smoke\",\"lastName\":\"$stamp\"}"
  expect "create a person" 201
  ask GET '/api/v1/people?limit=5'
  expect "the person is in the list" 200 "$stamp"

  # Straight to the storage and back, like a browser does it.
  printf 'smoke test %s\n' "$stamp" > "$tmp/file.txt"
  size=$(wc -c < "$tmp/file.txt" | tr -d ' ')
  json POST /api/v1/files/upload-url "{\"fileName\":\"smoke test $stamp.txt\",\"mimeType\":\"text/plain\",\"sizeBytes\":$size}"
  if [ "$status" = 501 ]; then
    echo "skipped the upload checks: this release cannot upload files yet"
    : > "$tmp/body"
  else
    expect "get permission to upload a file" 201 uploadUrl
  fi
  upload=$(field uploadUrl | sed 's/\\u0026/\&/g') key=$(field storageKey)
  if [ -n "$upload" ]; then
    ask OPTIONS "$upload" --header "origin: $base" --header 'access-control-request-method: PUT' --header 'access-control-request-headers: content-type'
    if grep -qiE "^access-control-allow-origin: *($base|\*)" "$tmp/headers"; then
      ok "the storage lets browsers on $base upload"
    else
      bad "the storage lets browsers on $base upload" "the bucket needs a CORS rule, see docs/deployment.md (got $status)"
    fi
    ask PUT "$upload" --header "origin: $base" --header 'content-type: text/plain' --data-binary "@$tmp/file.txt"
    expect "upload the file" 200
    json POST /api/v1/files "{\"fileName\":\"smoke test $stamp.txt\",\"mimeType\":\"text/plain\",\"sizeBytes\":$size,\"storageKey\":\"$key\"}"
    expect "save the file" 201
    ask GET "/api/v1/files/$(field id)/download-url"
    expect "get permission to download it" 200 downloadUrl
    ask GET "$(field downloadUrl | sed 's/\\u0026/\&/g')" --header "origin: $base"
    expect "download the file" 200 "smoke test $stamp"
    ask GET "${upload%%\?*}"
    case $status in
      40?) ok "files are closed without a signed link" ;;
      *) bad "files are closed without a signed link" "got $status" ;;
    esac
  fi
fi

echo
if [ "$failed" = 0 ]; then echo "All $checks checks passed on $base."; else echo "$failed of $checks checks failed on $base."; exit 1; fi
