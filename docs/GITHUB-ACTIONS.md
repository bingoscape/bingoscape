# GitHub Actions - CI/CD Documentation

How Bingoscape Next is checked, built and deployed. All workflows live in `.github/workflows/`. The Coolify side (resources, environment variables, backups) is in [COOLIFY.md](./COOLIFY.md).

## Overview

```
pull request ──► check (lint, tsc, tests) + test build of both images     (nothing is published)

push to main ──► check ──► build + push :main and :sha-<short> ──► deploy sha-<short> to staging
tag v1.2.3   ──► check ──► build + push :1.2.3 :1.2 :1 :latest :sha-<short>
manual run   ──► check ──► build + push :sha-<short> ──► (Deploy to test ticked) deploy it to test

Deploy to Production (Coolify) ──► backup ──► set IMAGE_TAG ──► Coolify deploy (migrate, then app)
   by hand: pick sha-<short> or 1.2.3
   on every published non-pre release v1.2.3: deploys 1.2.3 once CI published it
```

| Workflow                       | File                                   | Trigger                                                         |
| ------------------------------ | -------------------------------------- | --------------------------------------------------------------- |
| CI/CD                          | `.github/workflows/ci-cd.yml`          | PR to `main`, push to `main`, `v*.*.*` tags, manual             |
| Deploy to Production (Coolify) | `.github/workflows/deploy-coolify.yml` | manual (`workflow_dispatch`), published release (not pre-release) |

Dependency updates come from Dependabot (`.github/dependabot.yml`): weekly PRs for GitHub Actions, the Dockerfile base image (Node stays on major 24) and npm (minor/patch grouped into one PR).

## CI/CD (`ci-cd.yml`)

### Jobs

1. **`check`** - runs on every trigger: `npm run lint`, `npx tsc --noEmit`, a check that `src/server/db/schema.ts` has a migration (`drizzle-kit generate` must produce nothing), and `npm test` (the Jest suite starts a throwaway PostgreSQL container through testcontainers, which works on `ubuntu-latest`). The compose contract of `docker-compose.coolify.yml` is covered by `src/lib/__tests__/coolify-compose.test.ts`.
2. **`build`** - runs after `check`, once per image (matrix: `runner` = the app, `migrator` = the migration image):
   - on pull requests: builds the image but does not push it,
   - otherwise: pushes the image to GHCR, using the registry build cache (`:buildcache` tags),
   - the app image additionally gets a build provenance attestation.
3. **`deploy-staging`** - only on a push to `main`, after both `build` jobs. Runs in the GitHub environment `staging` and calls `scripts/coolify-deploy.sh` with `IMAGE_TAG=sha-<short>` of the pushed commit. Deploys never overlap (`deploy-staging` concurrency group) and are never cancelled halfway.
4. **`deploy-test`** - only on a manual run with **Deploy to test** ticked, after both `build` jobs (#279). Runs in the GitHub environment `test` and calls `scripts/coolify-deploy.sh` with `IMAGE_TAG=sha-<short>` of the branch's commit and `COOLIFY_SET_ENVS=RESET_DB=1` (or `0` when **Reset the test database** is unticked). With the reset, a last step (`if: always()`) sets `RESET_DB` back to `0` through the same script (`COOLIFY_ONLY_SET_ENVS=1`: set the variables, do not deploy), so the reset is one-shot and a redeploy started in Coolify keeps the data. Deploys queue in the `deploy-test` concurrency group and are never cancelled halfway. See [COOLIFY.md](./COOLIFY.md#test-environment).

Runs of the same event on the same ref share a concurrency group (`CI/CD-<event>-<ref>`): a newer pull request run cancels the older one, other runs queue. The event is part of the group, so a manual run on `main` never cancels a queued push run (and its staging deploy).

#### Manual run inputs

| Input            | Default | Effect                                                                                  |
| ---------------- | ------- | --------------------------------------------------------------------------------------- |
| `deploy_to_test` | off     | deploy the branch to `test.bingoscape.org` after the checks and the build               |
| `reset_db`       | on      | with `deploy_to_test`: wipe, migrate and seed the test database. Untick to keep its data |

### Image tags

Both images get identical tag sets, so a single tag selects a matching app and migrator.

| Trigger           | Tags (both images)                           |
| ----------------- | -------------------------------------------- |
| Push to `main`    | `main`, `sha-<short>`                        |
| Tag `v1.2.3`      | `1.2.3`, `1.2`, `1`, `latest`, `sha-<short>` |
| Tag `v1.2.3-rc.1` | `1.2.3-rc.1`, `sha-<short>` (no `latest`)    |
| Manual run        | `sha-<short>` (plus `main` if run on `main`) |

Images (public):

- `ghcr.io/bingoscape/bingoscape` (app)
- `ghcr.io/bingoscape/bingoscape-migrator` (migrations)

Release tags carry no `v`: git tag `v1.2.3` publishes image tag `1.2.3`. `main` and `latest` move, so deploys never use them: Coolify only pulls an image it does not have, and `scripts/coolify-deploy.sh` refuses both.

Branch protection: make the `check` job (and the two `build` jobs) required status checks for `main`.

## Deploy to Production (`deploy-coolify.yml`)

Runs in the GitHub environment `production`. Two ways to start it:

- **By hand:** **Actions -> Deploy to Production (Coolify) -> Run workflow** with `image_tag` = `sha-<short>` (one commit, as deployed to staging) or a release version such as `1.2.3`.
- **On a release:** publishing a GitHub release that is not a pre-release deploys its tag without the `v`.

### What it does

1. picks the image tag (the input, or the release tag without its `v`),
2. for a `sha-<short>` tag, checks that the commit is on `main` (`git merge-base --is-ancestor`), and fails with an error otherwise: manual runs on any branch publish `sha-<short>` images too (for the test environment), and those must never reach production. Release versions (`1.2.3`) skip this check,
3. waits until both images exist in GHCR (up to 30 minutes; a release is published while CI is still building its images),
4. runs `scripts/coolify-deploy.sh`, which
   1. starts a backup of the production database in Coolify and waits for it; if it fails, nothing is deployed,
   2. sets `IMAGE_TAG` on the production compose resource,
   3. starts a Coolify deployment and waits until it finished: `migrate` runs first, `app` starts only when it succeeded and must become healthy on `/api/uptime`.

Production deploys never overlap and are never cancelled halfway (`deploy-production-coolify` concurrency group).

### Failures and rollback

Coolify removes the old containers before it starts the new ones, so a deploy has a short downtime, and a failed migration or an unhealthy app leaves the site down. Recover by running the workflow again with the previous tag (Coolify's deployment history and the workflow's run history show it). The workflow log and Coolify's deployment log show the migrator and app output.

A rollback restores the **app only**. Migrations are not reverted. Write migrations so the previous app version keeps working with the new schema (add columns/tables first, remove old ones in a later release). To undo data changes, restore the pre-deploy backup ([COOLIFY.md](./COOLIFY.md), "Restore").

## Setup requirements

### GitHub environments, variables and secrets

Create the environments `staging`, `production` and `test` (**Settings -> Environments**). Their variables and the `COOLIFY_TOKEN` secret are listed in [GITHUB-SECRETS.md](./GITHUB-SECRETS.md). Protection rules (required reviewers, deployment branches) can be added to `production`.

The app's own configuration (database URL, auth secrets, OAuth apps, ...) is not stored in GitHub. It lives in the environment variables of each Coolify resource ([COOLIFY.md](./COOLIFY.md)).

### GHCR packages

Packages are published by CI under the repository and are public, so Coolify pulls them without a registry login. After the first CI run, check **Packages -> bingoscape / bingoscape-migrator -> Package settings** that the repository has write access.

### Workflow permissions

The workflows declare the permissions they need (`packages: write`, `attestations: write` and `id-token: write` for the build, `contents: read` otherwise). If a push still fails with `permission_denied`, check **Settings -> Actions -> General -> Workflow permissions** (see Troubleshooting).

## Using the images by hand

```bash
docker pull ghcr.io/bingoscape/bingoscape:main
docker pull ghcr.io/bingoscape/bingoscape:sha-abc1234
docker pull ghcr.io/bingoscape/bingoscape-migrator:1.2.3
```

## Troubleshooting

### Image push fails with `permission_denied: write_package`

Repository **Settings -> Actions -> General -> Workflow permissions** -> "Read and write permissions", then re-run.

### Deploy waits for the images, then fails

The tag does not exist. Check **Packages** and that the CI run for that commit or tag finished (both `build` jobs). Release versions have no `v` (`1.2.3`, not `v1.2.3`).

### `Coolify refused the token`

`COOLIFY_TOKEN` is missing, expired or lacks one of the read, write and deploy permissions. Create a new token in Coolify and update the secret in the environment.

### The backup fails, nothing is deployed

Check the backup's log in Coolify (S3 credentials, disk space). Fix it and run the workflow again.

### Migration fails or the app is unhealthy

The site is down. Deploy the previous tag right away, then read the `migrate` or `app` log in Coolify, fix the problem, publish a new image (merge to `main`, which also deploys it to staging) and deploy it.

### `check` fails

Reproduce locally:

```bash
npm run lint -- --fix
npx tsc --noEmit
npm test        # needs Docker for the PostgreSQL testcontainer
```

## Useful commands

```bash
gh run list --workflow=ci-cd.yml
gh run list --workflow=deploy-coolify.yml
gh workflow run deploy-coolify.yml -f image_tag=sha-abc1234
gh attestation verify oci://ghcr.io/bingoscape/bingoscape:main --owner bingoscape
```
