# Putting Unsealed CRM on a server

From an empty server and a domain to a running site, for production and for staging. Everything runs in
containers on one server: the web app, the API, the worker, Postgres, Redis, the uploaded files,
backups and, if you want it, monitoring. [Caddy](https://caddyserver.com) stands in front, gets the
HTTPS certificate by itself and is the only part that can be reached from outside.

The examples use `app.example.com`. Put your own domain in its place.

## What only you can supply

| What                        | Notes                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| A server                    | Ubuntu 24.04 or newer, Intel or AMD (not ARM), 2 processors, 4 GB memory, 40 GB disk. 8 GB is comfortable with monitoring       |
| A domain                    | You must be able to add DNS records                                                                                             |
| An account for sending mail | Any mail server (SMTP) or [Resend](https://resend.com). Without it nobody can be invited or reset a password                    |
| A decision about files      | Either on this server, which is the simplest, or at Amazon S3, Cloudflare R2, Backblaze B2 or similar                           |
| A place for backup copies   | A bucket at a **different** provider than the server's. Without it, losing the server means losing the backups                  |
| An address for alerts       | An email address that somebody reads                                                                                            |
| An uptime checker           | A free outside service that looks for `"status":"ok"` at `https://app.example.com/health`. A server cannot report its own death |
| A password manager          | For a copy of the settings file. Two of the keys in it cannot be replaced                                                       |

## 1. DNS

Add an `A` record for `app.example.com` with the server's address, and an `AAAA` record if it has an IPv6
address. Keep files on this server? Then do the same for `files.app.example.com`.

Check from your own computer, and go on when it shows the server's address:

```bash
dig +short app.example.com
```

## 2. Prepare the server

In a checkout of this repository on your own computer. The first line makes a key that is used for
nothing else, the second one installs Docker, creates the account `deploy` and sets up the firewall:

```bash
ssh-keygen -t ed25519 -N '' -C unsealed-crm-deploy -f ~/.ssh/unsealed-crm-deploy
ssh root@app.example.com "bash -s -- $(cat ~/.ssh/unsealed-crm-deploy.pub)" < infrastructure/deploy/bootstrap.sh
```

## 3. Settings

Copy the files over and log in:

```bash
git archive HEAD docker-compose.prod.yml infrastructure | ssh -i ~/.ssh/unsealed-crm-deploy deploy@app.example.com tar -x -C /opt/unsealed-crm
ssh -i ~/.ssh/unsealed-crm-deploy deploy@app.example.com
```

On the server, let the script write the settings with new secrets. Leave out `--storage` if files go to
a provider, and `--monitoring` if you want no alerts:

```bash
cd /opt/unsealed-crm
./infrastructure/deploy/create-env.sh app.example.com --storage --monitoring
nano infrastructure/env.production
```

Fill in what it asks for; each line is explained in the file. Then **save a copy of the file in your
password manager**. Without `ENCRYPTION_KEY` the stored passwords of connected services are lost, and
without `BACKUP_ENCRYPTION_KEY` every backup is.

Files at a provider need [one more setting](#files-at-a-provider).

## 4. Connect GitHub and deploy

In the repository on GitHub, under Settings > Environments, create `production`. Add these secrets to it:

| Secret               | Value                                                                       |
| -------------------- | --------------------------------------------------------------------------- |
| `DEPLOY_HOST`        | `app.example.com`                                                           |
| `DEPLOY_USER`        | `deploy`                                                                    |
| `DEPLOY_SSH_KEY`     | The whole file `~/.ssh/unsealed-crm-deploy`, the one without `.pub`         |
| `DEPLOY_KNOWN_HOSTS` | What `ssh-keyscan -t ed25519 app.example.com` prints, without the `#` lines |

The last one tells GitHub how to recognise your server. Make sure it is the right one: these two must show
the same `SHA256:` text, the first on your computer and the second on the server.

```bash
ssh-keyscan -t ed25519 app.example.com | ssh-keygen -lf -
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

While you are there, add yourself as a required reviewer and allow only the branch `main`. Now open
Actions > Deploy > Run workflow and choose `production`. The first time takes about ten minutes. It
builds the three images, stores them in the repository's package registry and puts them into service.

<details>
<summary>Without GitHub</summary>

Build on the server itself, which needs 4 GB of free memory, in a clone of this repository with the
settings in `infrastructure/env.production`:

```bash
version=$(git rev-parse --short=12 HEAD)
RELEASE_VERSION=$version docker buildx bake -f infrastructure/docker/bake.hcl --load
./infrastructure/deploy/deploy.sh "$version"
```

</details>

## 5. Check it

1. Open `https://app.example.com` and create your account.
2. Make yourself a system admin, who sees every workspace's usage and sets up the assistant:
   `./infrastructure/deploy/compose.sh run --rm admin grant you@example.com`
3. Log out and use "Forgot password?". The email must arrive.
4. With monitoring, send a test alert. It arrives after half a minute:
   `./infrastructure/deploy/compose.sh exec alertmanager amtool alert add Test --annotation='summary="This is a test"' --alertmanager.url=http://127.0.0.1:9093`
5. Look at the backups: `./infrastructure/deploy/compose.sh run --rm backup status`
6. Should strangers not be able to sign up? Set `SIGNUP_MODE=invite_only`, then run
   `./infrastructure/deploy/compose.sh up -d`.

## Staging

A second, smaller server with its own domain, its own settings file and its own GitHub environment
`staging`. Follow the same steps. Deploy every change there first: production then gets the very same
images, not new ones. Check it with everything switched on, which leaves a small test workspace behind:

```bash
./infrastructure/deploy/smoke.sh https://staging.example.com
```

Do not copy customer data to staging.

## Day to day

All commands run in `/opt/unsealed-crm` on the server.

| To                             | Do this                                                                                |
| ------------------------------ | -------------------------------------------------------------------------------------- |
| Put a new version into service | Actions > Deploy > Run workflow                                                        |
| Go back to the last version    | The same with "Go back" ticked, or `./infrastructure/deploy/deploy.sh --rollback`      |
| See what is running            | `./infrastructure/deploy/compose.sh ps`                                                |
| Read the logs                  | `./infrastructure/deploy/compose.sh logs --since 1h api` (or `web`, `worker`, `caddy`) |
| Change a setting               | Edit `infrastructure/env.production`, then `./infrastructure/deploy/compose.sh up -d`  |
| Backups and restoring          | [infrastructure/backup/README.md](../infrastructure/backup/README.md)                  |
| Alerts and numbers             | [infrastructure/observability/README.md](../infrastructure/observability/README.md)    |

Ubuntu installs security updates by itself. Docker comes from its own source: update it now and then with
`apt-get update && apt-get upgrade`. After a reboot everything starts again without help.

## What a deploy does

It makes a backup, downloads the images, updates the database and only then restarts the programs.
Visitors notice a pause of a few seconds at most, because Caddy holds their requests meanwhile. Then it
checks the site from outside. If anything fails, the previous version comes back by itself. Only a new
version of Caddy itself, which is rare, closes the door for about a second.

Going back changes the programs, not the data. Changes to the database only ever add things, so the
version before works with a newer database. To get deleted data back you need a backup.

### When a deploy goes wrong

- **"The site was not touched"** or **"runs ... again"**: customers are fine. The lines above say why.
- **The connection broke off**: the server finishes by itself. See the newest file in `.deploy/log`.
- **"The site needs help"**: the version before did not come back either, usually because the disk is
  full or the server is out of memory. Look at `df -h`, `free -h`, `compose.sh ps` and
  `compose.sh logs --tail 50 api`, repair that, then run `deploy.sh --rollback`.

## A new server from the backups

For when the old server is gone. You need your copy of the settings file and the second place for backups.

1. Steps 1 and 2 above, with the new server's address in DNS.
2. Copy the files over as in step 3, but put your saved settings file into
   `infrastructure/env.production` instead of creating a new one.
3. Deploy, so that an empty site runs. It ends with a warning that the backup was refused. That is right:
   this server adds nothing to the old backups before it has their data. Now bring that back:

```bash
./infrastructure/deploy/compose.sh stop api worker backup
./infrastructure/deploy/compose.sh run --rm backup fetch
./infrastructure/deploy/compose.sh run --rm backup restore database latest
./infrastructure/deploy/compose.sh run --rm backup restore files latest
./infrastructure/deploy/compose.sh up -d
```

The server has a new key of its own, so renew `DEPLOY_KNOWN_HOSTS` too.

## Files at a provider

Leave `FILES_URL` empty and `storage` out of `COMPOSE_PROFILES`. Create a **private** bucket and a key
that may only use this bucket, and fill in the `STORAGE_*` lines:

| Provider      | `STORAGE_ENDPOINT`                              | `STORAGE_REGION` |
| ------------- | ----------------------------------------------- | ---------------- |
| Amazon S3     | `https://s3.eu-central-1.amazonaws.com`         | `eu-central-1`   |
| Cloudflare R2 | `https://<account id>.r2.cloudflarestorage.com` | `auto`           |
| Backblaze B2  | `https://s3.eu-central-003.backblazeb2.com`     | `eu-central-003` |

Browsers upload straight to the bucket, which it has to allow. Save this as `cors.json`:

```json
{
  "CORSRules": [
    {
      "AllowedOrigins": ["https://app.example.com"],
      "AllowedMethods": ["GET", "PUT"],
      "AllowedHeaders": ["content-type"],
      "MaxAgeSeconds": 3600
    }
  ]
}
```

```bash
aws s3api put-bucket-cors --bucket unsealed-crm --cors-configuration file://cors.json --endpoint-url <STORAGE_ENDPOINT>
```

## Changing passwords and keys

Edit `infrastructure/env.production`, run `./infrastructure/deploy/compose.sh up -d`, and renew the copy in
your password manager. A few need more than that:

| Setting                      | What else                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `POSTGRES_PASSWORD`          | Tell the database first: `./infrastructure/deploy/compose.sh exec postgres psql -c '\password unsealed_crm'`                         |
| `POSTGRES_ADMIN_PASSWORD`    | The same with `\password postgres`                                                                                                   |
| `BACKUP_ENCRYPTION_KEY`      | New backups start in a new folder. Keep the old key as long as you may need the old backups                                          |
| `ENCRYPTION_KEY`             | **Do not change it** unless it leaked. Connected mailboxes and AI keys become unreadable and must be entered again                   |
| The key in the GitHub secret | Make a new one as in step 2 and run that command again with it. Then delete the old line from `~/.ssh/authorized_keys` on the server |

## Settings in GitHub

Once, by an owner of the repository:

1. Settings > Branches: protect `main` and require the checks "Format, types, lint, build", "Migrations and
   tests", "Browser tests", "Build and run the production stack" and "Scope and shortcuts".
2. Create the two labels that let a larger pull request through:

```bash
gh label create several-modules --description "May change more than one app or package"
gh label create dependencies --description "May change package.json and bun.lock"
```

## Updating the parts we did not write

Every image is pinned to a version and a digest, so nothing changes by surprise, and nothing updates by
itself either. Every few months, look up newer versions with
`docker buildx imagetools inspect <image>:<version>` and change the version and the digest in `Dockerfile`,
`docker-compose.yml` and `docker-compose.prod.yml` together. The pull request's checks start the whole
stack with them.

- **Postgres** stays at version 16 this way. A new major version cannot read the old files and needs a
  backup and a restore.
- **The vector extension** also needs this once, after the new image runs:
  `./infrastructure/deploy/compose.sh exec postgres psql unsealed_crm -c 'alter extension vector update'`

## Not tried yet

Written from the official documentation, but not run so far: `bootstrap.sh` on a real Ubuntu server, a
certificate from Let's Encrypt, storage at a real provider, and the push to GitHub's package registry.
Everything else here was tested with the real images on one machine.
