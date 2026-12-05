# GitHub Secrets and Variables

What the workflows read from GitHub (see [GITHUB-ACTIONS.md](./GITHUB-ACTIONS.md)). GitHub only holds what it takes to talk to Coolify. The app's own configuration (database URL, auth secrets, OAuth apps, `CRON_SECRET`, ...) lives in the environment variables of each Coolify resource: see [COOLIFY.md](./COOLIFY.md) and the Configuration section of the [README](../README.md#configuration).

## Environments

Every deploy job runs in a GitHub environment (**Settings -> Environments**):

| Environment  | Used by                                              |
| ------------ | ---------------------------------------------------- |
| `staging`    | the `deploy-staging` job of `ci-cd.yml`              |
| `production` | `deploy-coolify.yml` (Deploy to Production (Coolify)) |
| `test`       | the `deploy-test` job of `ci-cd.yml` (any branch, no required reviewers) |

Store the values below in the environment, not as repository secrets, so a staging value can never reach production. Protection rules (required reviewers, deployment branches) can be added to `production`.

## Variables and secrets

| Name                  | Kind     | staging | production | test | Value                                                             |
| --------------------- | -------- | ------- | ---------- | ---- | ----------------------------------------------------------------- |
| `COOLIFY_URL`         | variable | yes     | yes        | yes  | `https://coolify.bingoscape.org`                                  |
| `COOLIFY_APP_UUID`    | variable | yes     | yes        | yes  | UUID of that environment's compose resource                       |
| `COOLIFY_DB_UUID`     | variable |         | yes        |      | UUID of the production database                                   |
| `COOLIFY_BACKUP_UUID` | variable |         | yes        |      | UUID of the production database's backup                          |
| `COOLIFY_TOKEN`       | secret   | yes     | yes        | yes  | Coolify API token, **read**, **write** and **deploy** permissions |

The token needs **read** to follow the deployment and the backup, **write** to set `IMAGE_TAG` and **deploy** to start the deployment and the backup. It does not need read:sensitive or root. Use one token per environment if you want to revoke them separately.

`COOLIFY_DB_UUID` and `COOLIFY_BACKUP_UUID` make the production deploy take a backup first. Set both or neither; staging and test set neither.

## Provided by GitHub

| Name                | Used for                                         |
| ------------------- | ------------------------------------------------ |
| `GITHUB_TOKEN`      | pushing images to GHCR and the build attestation |
| `github.repository` | image names                                      |
| `github.sha`        | the `sha-<short>` tag staging deploys            |

## Checking and setting them

```bash
gh variable list --env staging
gh variable list --env production
gh secret list --env staging
gh secret list --env production

gh variable set COOLIFY_APP_UUID --env staging --body "<uuid>"
gh secret set COOLIFY_TOKEN --env production   # prompts for the value
```

## Troubleshooting

- **`Coolify refused the token`**: the token is missing, expired or lacks read, write or deploy. Create a new one in Coolify (**Keys & Tokens -> API tokens**) and update the secret.
- **`COOLIFY_URL` / `COOLIFY_APP_UUID` empty**: the variable is set on the wrong environment or as a secret instead of a variable.
- **`set both COOLIFY_DB_UUID and COOLIFY_BACKUP_UUID`**: only one of the two is set on `production`.

## Security notes

- Never commit secrets; the repository is public.
- Rotate `COOLIFY_TOKEN` when someone with access leaves or it may have leaked. A leaked token can deploy and change environment variables, but cannot administer the server (no root permission).
- Keep 2FA on for GitHub and the Coolify dashboard.
