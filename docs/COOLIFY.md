# Coolify setup

How production and staging run on Coolify (#270). The cutover from the old
stack (`docker-compose.yml`, `scripts/deploy.sh`, host nginx) is a separate
runbook; this page is the reference for the resources and settings it creates.

## Overview

|           | Production                                 | Staging                                  |
| --------- | ------------------------------------------ | ---------------------------------------- |
| Domain    | `https://bingoscape.org` (www redirects)   | `https://staging.bingoscape.org`         |
| Deploy    | manual: _Deploy to Production (Coolify)_   | automatic: CI after every push to `main` |
| Image tag | `sha-<short>` or a release, chosen by hand | `sha-<short>` of the pushed commit       |
| Database  | Coolify PostgreSQL 18, backups to R2       | Coolify PostgreSQL 18, seeded data       |
| Access    | public                                     | basic auth, own Discord app and secrets  |
| Host data | `/data/bingoscape/prod/...`                | `/data/bingoscape/staging/...`           |

Both environments are a Coolify **Docker Compose** resource reading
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

## Per-environment resources

1. **PostgreSQL 18** database resource. Production: a scheduled backup to the
   R2 S3 storage, daily, keeping 14 (hourly if the pre-deploy backup is ever
   switched off). Note its UUID and the backup's UUID for the workflow.
2. **Docker Compose** resource from this repository, compose file
   `docker-compose.coolify.yml`:
   - Domain of the `app` service: `https://bingoscape.org:3000` (staging:
     `https://staging.bingoscape.org:3000`). Production: redirect www to
     non-www. Staging: basic auth on.
   - Turn on **Connect to Predefined Network** so the app reaches the database.
   - Environment variables below.
   - Scheduled tasks below.
3. Host directories, owned by uid 1001:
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
| optional                                     | `GITHUB_*`, `GOOGLE_*`, `RBAC_READ_POLICY`, `CSP_MODE`, `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, `OSRS_WIKI_CONTACT_EMAIL`, `OSRS_IMAGE_PROXY` |

If `HOST_UPLOADS_DIR` or `HOST_OSRS_IMAGE_CACHE_DIR` is missing, the app mounts
`/data/bingoscape/unset/...`, never another environment's data.

### Scheduled tasks (on the `app` service)

| Task           | Schedule    | Environments | Command                                                                                                         |
| -------------- | ----------- | ------------ | --------------------------------------------------------------------------------------------------------------- |
| unlock         | `* * * * *` | both         | `sh -c 'wget -qO- --header "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3000/api/cron/unlock'`         |
| rbac-reconcile | `0 4 * * *` | production   | `sh -c 'wget -qO- --header "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3000/api/cron/rbac-reconcile'` |

The reconcile route answers non-2xx on findings, so the task fails and Coolify
notifies Discord.

## Coolify settings

- Notifications: Discord, the existing alert webhook; deployment failure,
  backup failure, scheduled task failure, container status changes.
- Dashboard at `https://coolify.bingoscape.org`, 2FA on, registration off,
  ports 8000, 6001 and 6002 closed in the firewall, auto-update on.

## GitHub settings

The workflows read these from the `staging` and `production` environments
(Settings > Environments):

| Name                  | Kind     | staging | production | Value                                                             |
| --------------------- | -------- | ------- | ---------- | ----------------------------------------------------------------- |
| `COOLIFY_URL`         | variable | yes     | yes        | `https://coolify.bingoscape.org`                                  |
| `COOLIFY_APP_UUID`    | variable | yes     | yes        | UUID of that environment's compose resource                       |
| `COOLIFY_DB_UUID`     | variable |         | yes        | UUID of the production database                                   |
| `COOLIFY_BACKUP_UUID` | variable |         | yes        | UUID of the production database's backup                          |
| `COOLIFY_TOKEN`       | secret   | yes     | yes        | Coolify API token, **read**, **write** and **deploy** permissions |

The token needs **read** to follow the deployment and the backup, **write**
to set `IMAGE_TAG` and **deploy** to start the deployment and the backup. It
does not need read:sensitive or root.

## Deploying

- **Staging:** merge to `main`. CI publishes the images, then the _Deploy to
  staging_ job deploys `sha-<short>` of that commit.
- **Production:** run _Deploy to Production (Coolify)_ with the `sha-<short>`
  that staging runs (or a release version such as `1.3.0`). It takes a database backup, waits for
  it, then deploys. If the backup fails, nothing is deployed. If the deploy
  fails, the site is down: deploy the previous tag (see Rollback).
- **Rollback:** run the same workflow with an earlier tag (the previous one is
  in Coolify's deployment history and in the workflow's run history). Migrations are not
  reverted, so they must stay compatible with the previous app version.

## Releasing

1. Run _Prepare release_ with the version (e.g. `1.3.0`, no `v`, newer than
   the latest in `CHANGELOG.md`). It moves the `[Unreleased]` entries into a
   dated section, bumps `package.json`, and pushes `release/v1.3.0`.
2. Open the pull request from the link in the run summary and merge it once
   CI is green. (A pull request created by the workflow would not run CI.)
3. _Publish release_ then tags `v1.3.0`, creates the GitHub release with the
   changelog section, and runs CI/CD on the tag, which publishes the images as
   `1.3.0`, `1.3`, `1` and `latest`.
4. Deploy production with _Deploy to Production (Coolify)_, `image_tag` `1.3.0`.
