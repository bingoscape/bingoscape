# Coolify setup

How production, staging and test run on Coolify (#270, #279): the resources, their
settings, deploys, backups and restores. CI and the GitHub workflows are in
[GITHUB-ACTIONS.md](./GITHUB-ACTIONS.md).

## Overview

|           | Production                                                | Staging                                    | Test                                                         |
| --------- | --------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------ |
| Domain    | `https://bingoscape.org` (www redirects)                  | `https://staging.bingoscape.org`           | `https://test.bingoscape.org`                                |
| Deploy    | _Deploy to Production (Coolify)_: by hand or on a release | automatic: CI after every push to `main`   | by hand: _CI/CD_ on a branch with **Deploy to test** ticked  |
| Image tag | `sha-<short>` or a release version, e.g. `1.2.3`          | `sha-<short>` of the pushed commit         | `sha-<short>` of the branch's commit                         |
| Database  | Coolify PostgreSQL 18, backups to R2                      | Coolify PostgreSQL 18, kept across deploys | Coolify PostgreSQL 18 `bingoscape_test`, reset by default    |
| Access    | public                                                    | public, not indexed (`NOINDEX=1`)          | public, not indexed (`NOINDEX=1`)                            |
| Secrets   | own                                                       | own Discord app, own secrets               | staging's Discord app (own redirect URL), own secrets        |
| Host data | `/data/bingoscape/prod/...`                               | `/data/bingoscape/staging/...`             | `/data/bingoscape/test/...`                                  |

Every environment is a Coolify **Docker Compose** resource reading
`docker-compose.coolify.yml` from this repository. Coolify builds nothing: CI
publishes the images to GHCR (public, so no registry login) and Coolify pulls
the tag in `IMAGE_TAG`. A deploy runs `migrate` first; `app` only starts when
it succeeded and is healthy once `/api/uptime` answers.

Coolify gives compose resources **no rolling update**: it removes the old
containers before it starts the new ones. Every deploy therefore has a short
downtime (the migrations plus the app's start), and **a failed migration
leaves the site down** until the previous tag is deployed again. This was a
deliberate choice over splitting `migrate` and `app` into separate resources.

Deploys always use an immutable tag. Coolify only pulls an image it does not
have, so `main` or `latest` would keep the old image; the deploy script refuses
them.

Staging is public on purpose. It has its own database, secrets and Discord
application, so nothing on it can be used against production, and real
players' data is never copied to it. `NOINDEX=1` keeps search engines out (see
below). Its database is a normal Coolify resource and keeps its data across
deploys.

## Per-environment resources

1. **PostgreSQL 18** database resource. Production: a scheduled backup to the
   R2 S3 storage, daily, keeping 14 (hourly if the pre-deploy backup is ever
   switched off). Note its UUID and the backup's UUID for the workflow.
2. **Docker Compose** resource from this repository, compose file
   `docker-compose.coolify.yml`:
   - Domain of the `app` service: `https://bingoscape.org:3000` (staging:
     `https://staging.bingoscape.org:3000`). Production: redirect www to
     non-www. No basic auth on either.
   - Turn on **Connect to Predefined Network** so the app reaches the database.
   - Environment variables below.
   - Scheduled tasks below.
3. Host directories, owned by uid 1001 (the `nextjs` user in the image):
   `sudo install -d -o 1001 -g 1001 /data/bingoscape/<env>/uploads /data/bingoscape/<env>/osrs-image-cache`

### Environment variables

| Variable                                     | Notes                                                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `IMAGE_TAG`                                  | set by the deploy script; set it by hand only for the very first deploy                                                                     |
| `DATABASE_URL`                               | the database resource's internal URL                                                                                                        |
| `NEXTAUTH_URL`                               | `https://bingoscape.org` / `https://staging.bingoscape.org`                                                                                 |
| `NEXTAUTH_SECRET`, `CRON_SECRET`             | different per environment                                                                                                                   |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | staging uses its own Discord application                                                                                                    |
| `HOST_UPLOADS_DIR`                           | `/data/bingoscape/<env>/uploads`                                                                                                            |
| `HOST_OSRS_IMAGE_CACHE_DIR`                  | `/data/bingoscape/<env>/osrs-image-cache`                                                                                                   |
| `SUPER_ADMIN_EMAILS`                         | staging: only the operator                                                                                                                  |
| `NOINDEX`                                    | staging and test: `1`. Every response then sends `X-Robots-Tag: noindex, nofollow` and `/robots.txt` disallows everything                       |
| `ENV_BANNER`                                 | test: `TEST`, staging: `STAGING`, production: unset. Shows a banner with the label, branch and commit (`GIT_REF`, `GIT_SHA`, baked into the image by CI) |
| `ALLOW_DB_RESET`                             | **test only**: `1`. Lets the migrator reset the database (see [Test environment](#test-environment)). Never set it on staging or production |
| `RESET_DB`                                   | test only; `0` at rest. A deploy to test with the reset sets it to `1` and back to `0` when it ends                                         |
| optional                                     | `GITHUB_*`, `GOOGLE_*`, `RBAC_READ_POLICY`, `CSP_MODE`, `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, `OSRS_WIKI_CONTACT_EMAIL`, `OSRS_IMAGE_PROXY`, `RUNELITE_MIN_PLUGIN_VERSION`, `RUNELITE_ENFORCE_MIN_PLUGIN_VERSION` |

What each variable does is in the Configuration section of the
[README](../README.md#configuration). `NOINDEX`, `ENV_BANNER`, `CSP_MODE`,
`RBAC_READ_POLICY`, `OSRS_IMAGE_PROXY` and the two `RUNELITE_*` plugin
version variables (see `.env.example`) are read at runtime: change them in
Coolify and restart the resource, no new image needed. Set
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (`openssl rand -base64 32`), or open
browser tabs break after every deploy.

If `HOST_UPLOADS_DIR` or `HOST_OSRS_IMAGE_CACHE_DIR` is missing, the app mounts
`/data/bingoscape/unset/...`, never another environment's data.

OAuth redirect URLs are `{NEXTAUTH_URL}/api/auth/callback/<provider>`
(`discord`, `github`, `google`), so each environment needs its own redirect URL
registered with the provider.

### Scheduled tasks (on the `app` service)

| Task           | Schedule      | Environments | Command                                                                                                         |
| -------------- | ------------- | ------------ | --------------------------------------------------------------------------------------------------------------- |
| unlock         | `* * * * *`   | all          | `sh -c 'wget -qO- --header "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3000/api/cron/unlock'`         |
| rbac-reconcile | `0 4 * * *`   | production   | `sh -c 'wget -qO- --header "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3000/api/cron/rbac-reconcile'` |
| tracker-sync   | `*/5 * * * *` | production   | `sh -c 'wget -qO- --header "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3000/api/cron/tracker-sync'`   |

The reconcile route answers non-2xx on findings, so the task fails and Coolify
notifies Discord.

`tracker-sync` is the scheduled Wise Old Man Tracker Sync (at most 10 Boards
per run). It answers non-2xx only when every WOM call of the run failed. Set
`WISEOLDMAN_API_KEY` where it runs: without a key WOM allows 20 requests a
minute per IP, and each environment keeps its own request budget, so add the
task to staging only with its own key.

## Reverse proxy and TLS

Coolify's proxy (Traefik) owns ports 80 and 443, routes each domain to the
`app` service and issues and renews the certificates. Nothing is published on
the host. The app sends its security headers itself (HSTS with
`includeSubDomains; preload`, `X-Frame-Options`, nosniff, Referrer-Policy and
the CSP), so they do not depend on the proxy. Because of `includeSubDomains`,
every `*.bingoscape.org` host must serve valid HTTPS.

Traefik does not buffer responses and does not limit request bodies by
default. The app relies on both:

- **Uploads** up to 25 MB (server action body limit in `next.config.mjs`).
- **Live team draft.** The draft room receives picks over Server-Sent Events,
  `GET /api/events/<event-id>/draft/stream`. A proxy that buffers responses or
  closes idle connections breaks it (the page then falls back to polling every
  3 s and shows "Polling"). The route sends `X-Accel-Buffering: no` and
  `Cache-Control: no-cache, no-transform`, a `:` heartbeat every 15 s, and
  closes each stream after about 5 minutes and on `SIGTERM`, so a deploy only
  costs a reconnect (the client resumes from `Last-Event-ID`).

  Check it through the proxy with the session cookie of an Event member
  (`since=0` replays the log first):

  ```bash
  curl -N -H "Cookie: <session cookie>" "https://bingoscape.org/api/events/<event-id>/draft/stream?since=0"
  ```

  You should see `retry: 2000`, the replayed `event: draft` frames at once and
  a `: heartbeat` line every 15 s, each as it happens. If everything arrives in
  one burst after a long wait, something buffers.

- **Live RuneLite feed.** The plugin keeps `GET /api/runelite/v1/stream` open
  (Server-Sent Events, same headers, heartbeat and 5-minute cap as the draft
  stream). If a proxy buffers it, the plugin falls back to polling
  `/api/runelite/v1/feed` after three failed streams. Check it with a plugin
  credential:

  ```bash
  curl -N -H "Authorization: Bearer <bsn_ key or bsa_ token>" "https://bingoscape.org/api/runelite/v1/stream"
  ```

  You should see `event: ready` at once and a `: heartbeat` every 15 s.

- **Client IP.** Rate limits trust only the last `X-Forwarded-For` entry, the
  address the proxy appended (`src/server/rate-limit.ts`). Putting another
  proxy or a CDN in front of Traefik changes that: anonymous limits would then
  apply per proxy address.

**Database connections.** The draft stream and the RuneLite stream each use
one extra, permanent connection per app process (`LISTEN draft_events`,
`LISTEN runelite_feed`; the latter is opened by the first RuneLite stream). `LISTEN` needs a
session: it does not work through PgBouncer in transaction pooling mode, so
`DATABASE_URL` points at Postgres directly.

**Rate limits.** The RuneLite API limits (and uploads) count in the
`rate_limit_counters` table, so they hold across restarts and instances.
`RATE_LIMIT_STORE=memory` keeps them in process memory instead (the tests set
it); the other limits are always in memory.

## Coolify settings

- Notifications: Discord, the existing alert webhook; deployment failure,
  backup failure, scheduled task failure, container status changes.
- Dashboard at `https://coolify.bingoscape.org`, 2FA on, registration off,
  ports 8000, 6001 and 6002 closed in the firewall, auto-update on.

To test the deploy-failure alert, set `IMAGE_TAG` on the staging resource to a
`sha-` tag that does not exist, deploy, check that Discord got the alert, then
set the real tag again and redeploy.

## GitHub settings

The workflows read these from the `staging`, `production` and `test`
environments (Settings > Environments):

| Name                  | Kind     | staging | production | test | Value                                                             |
| --------------------- | -------- | ------- | ---------- | ---- | ----------------------------------------------------------------- |
| `COOLIFY_URL`         | variable | yes     | yes        | yes  | `https://coolify.bingoscape.org`                                  |
| `COOLIFY_APP_UUID`    | variable | yes     | yes        | yes  | UUID of that environment's compose resource                       |
| `COOLIFY_DB_UUID`     | variable |         | yes        |      | UUID of the production database                                   |
| `COOLIFY_BACKUP_UUID` | variable |         | yes        |      | UUID of the production database's backup                          |
| `COOLIFY_TOKEN`       | secret   | yes     | yes        | yes  | Coolify API token, **read**, **write** and **deploy** permissions |

The token needs **read** to follow the deployment and the backup, **write**
to set `IMAGE_TAG` and **deploy** to start the deployment and the backup. It
does not need read:sensitive or root.

## Deploying

- **Staging:** merge to `main`. CI publishes the images, then the _Deploy to
  staging_ job deploys `sha-<short>` of that commit.
- **Production:** either run _Deploy to Production (Coolify)_ by hand with the
  `sha-<short>` that staging runs (or a release version), or publish a GitHub
  release: every published release that is not a pre-release deploys itself.
  A `sha-<short>` tag must be a commit on `main` (branch images deployed to
  test are refused); release versions are not checked.
  Release image tags carry no `v` (release `v1.2.3` deploys image `1.2.3`);
  the workflow strips it and waits until CI has published both images. The
  workflow takes a database backup, waits for it, then deploys. If the backup
  fails, nothing is deployed. If the deploy fails, the site is down: deploy
  the previous tag (see Rollback).
- **Rollback:** run the same workflow with an earlier tag (the previous one is
  in Coolify's deployment history and in the workflow's run history).
  Migrations are not reverted, so they must stay compatible with the previous
  app version: add first, remove in a later release.
- **Test:** see [Test environment](#test-environment).
- **Logs:** Coolify shows the logs of the deployment and of each container
  (`migrate` shows the migrator output).

## Test environment

`test.bingoscape.org` is one shared slot for trying a feature branch on a
real server (#279). Only one branch runs there at a time: the last deploy
wins.

**Deploy a branch:** **Actions -> CI/CD -> Run workflow**, pick the branch,
tick **Deploy to test**. The branch runs the usual checks and image build,
then the _Deploy to test_ job deploys its `sha-<short>`. Only branches of this
repository can be deployed (a manual run needs write access); deploys queue
behind each other. The repository's **Deployments** page (environment `test`)
shows which branch and commit was deployed last, and the banner at the top of
every page (`ENV_BANNER=TEST`) shows the branch and commit running now.

**Database:** **Reset the test database** is ticked by default. The migrator
then drops the `public` and `drizzle` schemas, runs every migration and seeds
the database. Untick it to keep the data of an earlier deploy of the same
branch. Switching to a branch with a different migration history without a
reset fails the migration or leaves the schema out of step with the code:
deploy again with the reset ticked.

The migrator resets only when all three hold, so production and staging can
never be wiped, even by a variable set by mistake:

1. `ALLOW_DB_RESET=1` on the resource (only the test resource sets it),
2. `RESET_DB=1` (the deploy script sets it on every deploy to test),
3. the database is named `bingoscape_test`.

The reset is one-shot: when a deploy with the reset ends, successful or not,
the _Deploy to test_ job sets `RESET_DB` back to `0`. A redeploy started any
other way (Coolify's **Redeploy** button, a re-run of `migrate`) only runs the
migrations and keeps the data. Auto-deploy is off on the test resource, so
only the workflow deploys it. Host directories (uploads, image cache) are not
wiped by a reset; leftover files do no harm. The test database is not backed
up.

**A failed migration or seed after a reset** leaves the database empty (or
half migrated): the reset is committed before the migrations run, and the
`migrate` log says so. Deploy again, with the reset ticked, a branch whose
migrations work (for example `main`).

**Seed:** after a reset the database holds a _Seed Clan_ and a public _Seed
Event_ of it (started yesterday, ends in 30 days) with a visible 5x5 _Seed
Board_ (codephrase `seed`) and two Teams of two Players each. The owner and
the Players are placeholders with no email, password or linked account, so
nobody can sign in as them (`scripts/seed-test-database.ts`).

**Testers** sign in with Discord. Put their emails in `SUPER_ADMIN_EMAILS` on
the test resource for full access. The companion plugin can be pointed at
`https://test.bingoscape.org` with its API base URL setting.

### One-time setup checklist

1. **DNS:** an `A` record for `test.bingoscape.org` pointing at the server.
2. **Database:** a Coolify PostgreSQL 18 resource with the database name
   `bingoscape_test`. No scheduled backup.
3. **Compose resource** from this repository, `docker-compose.coolify.yml`:
   - Domain of the `app` service: `https://test.bingoscape.org:3000`.
   - **Connect to Predefined Network** on.
   - Environment variables as in the table above, with
     `NEXTAUTH_URL=https://test.bingoscape.org`, `NOINDEX=1`, `ENV_BANNER=TEST`,
     `ALLOW_DB_RESET=1`, `RESET_DB=0` (each deploy with the reset sets it to
     `1` and back to `0`), staging's `DISCORD_CLIENT_ID` and
     `DISCORD_CLIENT_SECRET`, new `NEXTAUTH_SECRET`, `CRON_SECRET` and
     `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`,
     `HOST_UPLOADS_DIR=/data/bingoscape/test/uploads`,
     `HOST_OSRS_IMAGE_CACHE_DIR=/data/bingoscape/test/osrs-image-cache`,
     `SUPER_ADMIN_EMAILS` with the testers, and `IMAGE_TAG` set to the
     `sha-<short>` staging runs for the first deploy.
   - The `unlock` scheduled task (no `rbac-reconcile`).
   - **Auto-deploy off** (resource **Advanced** settings): only the
     _Deploy to test_ job deploys the test slot.
4. **Host directories:**
   `sudo install -d -o 1001 -g 1001 /data/bingoscape/test/uploads /data/bingoscape/test/osrs-image-cache`
5. **Discord:** add `https://test.bingoscape.org/api/auth/callback/discord`
   to the redirect URLs of staging's Discord application.
6. **GitHub:** create the environment `test` (any branch may deploy, no
   required reviewers) with `COOLIFY_URL`, `COOLIFY_APP_UUID` (the test
   resource) and `COOLIFY_TOKEN` ([GitHub settings](#github-settings)).
7. **Staging:** set `ENV_BANNER=STAGING` on the staging resource and restart
   it. Never set `ENV_BANNER` on production.
8. **Check it:** run _CI/CD_ on a branch with **Deploy to test** and the reset
   ticked. The `migrate` log shows `Resetting database "bingoscape_test"`,
   then the migrations and the seed; sign in with Discord. `RESET_DB` on the
   resource is `0` again. Run it again with the reset unticked: the log shows
   no reset and your data is still there.
   The banner at the top of every page shows `TEST · <branch> @ <commit>`.

## Backups

- **Production database:** the scheduled backup to R2, daily, keeping 14, plus
  one taken by the production deploy workflow right before every deploy (the
  same backup configuration, started on demand).
- **Staging database:** not backed up; it holds no real data.
- **Uploads** (`HOST_UPLOADS_DIR`): not backed up yet.
- **OSRS Wiki image cache:** regenerable and never backed up. A restored
  database refetches missing files on demand
  ([OSRS-IMAGE-CACHE.md](./OSRS-IMAGE-CACHE.md)).

### Restore

Restore a backup from the production database resource in Coolify (its
backups list, or import a backup file downloaded from R2). The app keeps
running against the database during a restore: stop the compose resource
first and start it again afterwards, so no write lands in a half-restored
database. A restore replaces all data written since the backup, so take a
fresh backup first.

### Restore test

Proves that the backups in R2 can be restored. Run it after changing the
backup settings, and from time to time.

1. In Coolify, create a throwaway **PostgreSQL 18** database resource in the
   production project (no domain, not public, no scheduled backup).
2. Restore the latest R2 backup of the production database into it.
3. Compare row counts of a few key tables with production, in the terminal of
   each database resource:

   ```sql
   SELECT 'user' AS t, count(*) FROM "bingoscape-next_user"
   UNION ALL SELECT 'events', count(*) FROM "bingoscape-next_events"
   UNION ALL SELECT 'teams', count(*) FROM "bingoscape-next_teams"
   UNION ALL SELECT 'submissions', count(*) FROM "bingoscape-next_submissions"
   UNION ALL SELECT 'migrations', count(*) FROM drizzle."__drizzle_migrations";
   ```

   The counts match, or differ only by what was written since the backup.
4. Delete the throwaway resource, including its volume.
