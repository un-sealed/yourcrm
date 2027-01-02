# Monitoring

Switched on with `monitoring` in `COMPOSE_PROFILES`. Four small services then watch the server and
tell you when something needs a person. Nothing of it is reachable from the internet.

| Service         | Job                                                                                  |
| --------------- | ------------------------------------------------------------------------------------ |
| `prometheus`    | Collects the numbers, keeps them for 15 days, checks [rules.yml](rules.yml)          |
| `blackbox`      | Opens the site every minute the way a visitor does, and reads the certificate's date |
| `node-exporter` | Free disk space, and the results of the backup job                                   |
| `alertmanager`  | Sends what Prometheus finds to `ALERT_EMAIL_TO` and `ALERT_WEBHOOK_URL`              |

## Alerts

| Alert                               | Meaning                                                           |
| ----------------------------------- | ----------------------------------------------------------------- |
| `SiteDown`                          | Visitors cannot open the site                                     |
| `CertificateExpires`                | Less than 7 days left, although Caddy renews weeks earlier        |
| `ApiDown`                           | The API does not answer                                           |
| `DependencyDown`                    | The API cannot reach the database, Redis or the storage           |
| `WorkerDown`                        | Nothing happens in the background: mails, imports, automations    |
| `ManyErrors`, `SlowAnswers`         | More than 5% errors on a route; 1 in 20 requests takes over 2 s   |
| `QueueBacklog`                      | More than 1000 jobs are waiting                                   |
| `DiskAlmostFull`, `DiskFull`        | Less than 15% or 5% free                                          |
| `BackupFailed`, `RestoreTestFailed` | No good backup for 26 hours; the newest one could not be restored |
| `BackupSilent`                      | The backup service does not run                                   |

Alerts arrive once, again every 12 hours while the problem lasts, and when it is over. Mail goes
through `SMTP_*`; with only `RESEND_API_KEY` set, through Resend. The webhook gets Alertmanager's
JSON, which Slack does not accept directly: use its email address or a small bridge.

Monitoring on the same server cannot report that the whole server is down. Let a free outside
service, such as an uptime checker, open `https://<your domain>/health` every few minutes too. It has
to look for `"status":"ok"` in the answer: when only the API is down, the page still answers, with
`degraded`.

## Looking at the numbers

```bash
# What is wrong right now
./infrastructure/deploy/compose.sh exec prometheus promtool query instant http://127.0.0.1:9090 'ALERTS{alertstate="firing"}'
```

For the web page of Prometheus, forward its port over SSH, then open http://localhost:9090:

```bash
ssh -L 9090:$(ssh you@server docker inspect -f '{{.NetworkSettings.Networks.unsealed-crm_frontend.IPAddress}}' unsealed-crm-prometheus-1):9090 you@server
```

`grafana-dashboard.json` is a dashboard for a Grafana of your own. What the API itself offers:
`/health` says that it runs, `/ready` answers 503 when the database or Redis is unreachable and 200
with `degraded` when only the worker or the storage is missing, `/metrics` has the numbers. Caddy
passes only `/health` on, and that is the web app's.
