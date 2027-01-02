#!/bin/sh
# Writes the settings of Alertmanager and starts it. Its own file format has no variables.
# Settings: ALERT_EMAIL_TO (sent through SMTP_*, or Resend) and ALERT_WEBHOOK_URL.
set -eu
umask 077

if [ -z "$ALERT_EMAIL_TO$ALERT_WEBHOOK_URL" ]; then
  echo "Nobody would get the alerts. Set ALERT_EMAIL_TO or ALERT_WEBHOOK_URL." >&2
  exit 1
fi
# Resend takes mail from programs that only speak SMTP, with the API key as password.
if [ -z "$SMTP_HOST" ] && [ -n "$RESEND_API_KEY" ]; then
  SMTP_HOST=smtp.resend.com SMTP_PORT=465 SMTP_USER=resend SMTP_PASS=$RESEND_API_KEY
fi
# A single quote inside a single-quoted YAML text is written twice.
quote() { printf "'%s'" "$(printf %s "$1" | sed "s/'/''/g")"; }

{
  cat <<'YAML'
route:
  receiver: owner
  group_by: [alertname]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 12h
# One cause, one message: when the database is down, its consequences stay quiet.
inhibit_rules:
  - source_matchers: [alertname="DependencyDown"]
    target_matchers: [alertname=~"SiteDown|ManyErrors|SlowAnswers"]
receivers:
  - name: owner
YAML
  if [ -n "$ALERT_EMAIL_TO" ]; then
    [ -n "$SMTP_HOST" ] || { echo "ALERT_EMAIL_TO needs a mail server: set SMTP_HOST or RESEND_API_KEY." >&2; exit 1; }
    cat <<YAML
    email_configs:
      - to: $(quote "$ALERT_EMAIL_TO")
        from: $(quote "$EMAIL_FROM")
        smarthost: $(quote "$SMTP_HOST:${SMTP_PORT:-587}")
        auth_username: $(quote "$SMTP_USER")
        auth_password: $(quote "$SMTP_PASS")
        require_tls: ${ALERT_REQUIRE_TLS:-true}
        send_resolved: true
        headers:
          Subject: '[{{ .Status | toUpper }}] {{ (index .Alerts 0).Annotations.summary }}'
YAML
  fi
  if [ -n "$ALERT_WEBHOOK_URL" ]; then
    printf '    webhook_configs:\n      - url: %s\n        send_resolved: true\n' "$(quote "$ALERT_WEBHOOK_URL")"
  fi
} > /tmp/alertmanager.yml

exec alertmanager --config.file=/tmp/alertmanager.yml --storage.path=/alertmanager
