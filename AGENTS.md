# AGENTS.md - Bingoscape Next

## Development Commands

### Build & Quality

- `npm run build` - Build Next.js application for production
- `npm run lint` - Run oxlint (`.oxlintrc.json`; auto-fix with `npm run lint -- --fix`). Warnings are allowed, errors fail
- `npm run dev` - Start development server (port 3000)
- `npm run dbg` - Start dev server with Node.js inspector for debugging
- `npm start` - Start production server on port 3344
- `npm run start:prod` - Start production server on port 3333

### Type checking

- `npx tsc --noEmit` - Type check (also runs in CI; must pass)
- TypeScript 7 (native compiler) is the single `typescript` dependency; `next build` uses it too. It has no JS compiler API, so do not add tools that need it (typescript-eslint, ts-node)

### Testing

- `npm test` - Run all Jest unit tests (starts a PostgreSQL container via testcontainers, so Docker must be running)
- `npm run test:watch` - Run Jest in watch mode
- `npm test -- <path-to-test>` - Run a specific test file
- `npm test -- --testNamePattern="<pattern>"` - Run tests matching a pattern
- `npm run test:e2e` - Run Playwright end-to-end tests
- `npm run test:e2e:ui` - Run Playwright with UI
- `npm run test:e2e:headed` - Run Playwright in headed mode

### Database

- `npm run db:generate` - Generate Drizzle migrations
- `npm run db:migrate` - Run database migrations - **✅ the only supported way to change a database** (`drizzle-kit push` is not supported: it fails on a migrated database)
- `npm run db:studio` - Open Drizzle Studio
- `npm run images:warm` - Optional: front-load the OSRS Wiki image cache (`-- --dry-run` prints counts only). Writes to the database and cache directory its env points at; see `docs/OSRS-IMAGE-CACHE.md`

### Database Backups & Recovery

**Backup Commands:**

- `./scripts/backup-db.sh daily` - Create daily backup manually
- `./scripts/backup-db.sh weekly` - Create weekly backup manually
- `./scripts/backup-db.sh monthly` - Create monthly backup manually
- `./scripts/backup-db.sh pre-deploy <label>` - Create pre-deployment backup (the deploy passes the image tag as label)
- `./scripts/setup-backup-cron.sh` - Setup automated backups (run once on server)

**Restore Commands:**

- `./scripts/restore-db.sh <backup-file>` - Restore database from backup
  - Example: `./scripts/restore-db.sh backups/daily/daily-2026-03-12.sql.gz`
  - Creates safety backup automatically before restore
  - Interactive confirmation required

**Verification:**

- `./scripts/verify-backup.sh [backup-file]` - Verify backup is restorable
  - Runs monthly via cron automatically
  - Restores backup to temporary container and validates data

**Backup Schedule (Automated via Cron):**

- Daily: 3:00 AM (keep last 7)
- Weekly: 2:00 AM Sunday (keep last 4)
- Monthly: 1:00 AM on 1st (keep last 6)
- Pre-deploy: Before each deployment (keep last 10)
- Verification: 5:00 AM first Sunday of month

**Backup Locations:**

- Daily: `~/bingoscape/backups/daily/`
- Weekly: `~/bingoscape/backups/weekly/`
- Monthly: `~/bingoscape/backups/monthly/`
- Pre-deploy: `~/bingoscape/backups/pre-deploy/`
- Pre-restore: `~/bingoscape/backups/pre-restore/` (safety backups)

**Logs:**

- Backup logs: `~/bingoscape/backups/backup.log`
- Verification logs: `~/bingoscape/backups/verification.log`

**Important Notes:**

- ⚠️ **ALWAYS use `db:migrate`**; there is no `db:push` script (`drizzle-kit push` can drop data and fails on a migrated database)
- CHECK constraints are SQL-only: write them by hand in the migration, do not model them with `check()` in `schema.ts`
- Only return error messages that are written for the user (`UserFacingError`, `AuthzError`); a driver error (`DrizzleQueryError`) carries the SQL text and parameters, so log it and answer with a generic message (`actionFailure`)
- ✅ Pre-deployment backups are **automatic** via the Deploy workflow (skipped only when the PostgreSQL container is not running yet)
- ✅ Backup/restore scripts read `DB_NAME`/`DB_USER` from the server's `.env` (defaults match `docker-compose.yml`: `bingoscape` / `postgres`)
- ✅ All backups are compressed SQL dumps (`.sql.gz` format)
- ℹ️ The OSRS Wiki image cache (`~/bingoscape/osrs-image-cache`) is regenerable and **not backed up**; a restored database refetches missing files on demand (`docs/OSRS-IMAGE-CACHE.md`)
- ✅ Backups are validated automatically (file size and gzip integrity)
- ✅ Restore creates safety backup before overwriting data
- 📊 Monitor logs regularly to ensure backups complete successfully

## CI/CD & Deployment

Workflows are in `.github/workflows/`; details in `docs/GITHUB-ACTIONS.md`, secrets in `docs/GITHUB-SECRETS.md`.

- **CI (`ci-cd.yml`)**: on pull requests, pushes to `main` and `v*.*.*` tags it runs lint, `npx tsc --noEmit`, `npm test` and a Docker build of both targets (`runner` = app, `migrator` = migrations). PRs only build; pushes to `main` publish `:main` and `:sha-<short>`; release tags publish semver tags and `:latest`. Both images (`ghcr.io/bingoscape/bingoscape`, `ghcr.io/bingoscape/bingoscape-migrator`) always get the same tags, so one `IMAGE_TAG` selects both.
- **Deploys are manual** (`deploy.yml`, `workflow_dispatch`, single `production` environment, no staging). Input `image_tag` is `main`, `sha-<short>` or a release tag. The workflow renders `.env` from GitHub secrets and runs `scripts/deploy.sh` on the server: pull -> pre-deploy backup -> migrations -> replace only the app container -> health check on `http://127.0.0.1:3000/api/uptime`. A failure after the app was replaced rolls back to the previous image automatically. The last good tag is in `~/bingoscape/.deployed-tag`.
- **Migrations run during every deploy**, before the new app starts. A rollback does not revert the database, so migrations must stay compatible with the previous app version (add first, remove in a later release).
- `migrate.yml` runs migrations without a deploy (manual, requires typing `MIGRATE`).
- Secrets: GitHub reserves the `GITHUB_` prefix, so the GitHub OAuth secrets are `GH_OAUTH_CLIENT_ID` / `GH_OAUTH_CLIENT_SECRET`; the server `.env` (and the app) still use `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`.
- TLS and the reverse proxy are host nginx + certbot (not in this repo); the app listens on `127.0.0.1:3000` only.
- Dependabot (`.github/dependabot.yml`) opens weekly PRs for GitHub Actions, Docker base images (Node major stays at 24) and npm (minor/patch grouped).

## Code Style Guidelines

### Imports

- Use `"use server"` directive for server actions, `"use client"` for client components
- Type-only imports: `import type { Foo } from "./bar"`
- Import order: external libraries, internal `@/*` imports, type imports
- Use `@/` alias for all internal imports (configured in tsconfig.json)

### Formatting & Linter

- Prettier with tailwindcss plugin auto-formats on save
- Tailwind classes are auto-sorted by the plugin
- Agents must run `npm run lint -- --fix` after making changes
- **NEVER** bypass oxlint errors (e.g., no `// oxlint-disable` / `// eslint-disable` or `@ts-ignore`) unless it is a known false positive, which requires a justification comment next to the suppression (oxlint honors both `oxlint-disable` and `eslint-disable` comments)

### TypeScript

- Strict mode enabled with `noUncheckedIndexedAccess`
- Use Drizzle type inference: `typeof table.$inferInsert` / `typeof table.$inferSelect`
- Monetary values in database: use `bigint` type for precision
- Non-null assertions allowed only where necessary (add oxlint-disable comment)

### Naming Conventions

- Components: PascalCase (`EventCard`, `BingoGrid`)
- Functions/variables: camelCase (`updateTile`, `handleTileClick`)
- Files: kebab-case (`event-card.tsx`, `bingo-grid.tsx`)
- Server actions: camelCase with async (`createBingo`, `updateTile`)
- Test files: `<name>.test.tsx` in `__tests__` directories or co-located

### Error Handling

- Server actions: Return `{ success: boolean, error?: string }` objects
- Client components: Wrap async calls in try-catch, display toast with `variant: "destructive"`
- Database operations: Always include try-catch blocks with error logging
- Validation: Return early with error objects for invalid inputs
- Use `toast()` from `@/hooks/use-toast` for user notifications

### Data Fetching

- All data fetching must occur in Server Components via direct Drizzle queries
- Pass fetched data as props to Client Components
- Client-side data fetching (e.g., `useEffect` fetches) is strictly prohibited unless continuous polling or real-time updating is required

### Database

- All mutations wrapped in database transactions (use `db.transaction()`)
- Revalidate paths after mutations: `revalidatePath("/")`
- Financial operations (buy-ins, donations): Always use transactions

### Client State Management

- Keep client state to an absolute minimum
- Use standard React hooks (`useState`, `useReducer`) for transient UI state
- Use URL search parameters for any state that needs to be shared or bookmarked
- **Global state managers (Redux, Zustand, etc.) are explicitly forbidden**
- Use `useEffect` sparingly for side effects; memoize with `useCallback` for event handlers/dependencies
- Optimistic UI updates preferred for better UX

### Server Actions

- Export functions from `src/app/actions/` with `"use server"` directive
- Return typed success/error objects, never throw (unless critical)
- Validate inputs at the beginning of functions
- Use `getServerAuthSession()` for authentication
- Check permissions with `authorize()` / `requirePermission()` (`@/server/authz`) before mutations; never compare a role string (the oxlint rule `rbac/no-role-comparison` enforces it outside `src/lib/authz` and `src/server/authz`)

### Component Patterns

- Use shadcn/ui components from `@/components/ui/` for UI elements
- Business logic components in `src/components/` without `ui/` subfolder
- Props interface: `interface ComponentNameProps { ... }`
- Use `cn()` utility from `@/lib/utils` for conditional className merging
- Use forwardRef for components that need ref forwarding

### Testing

- Unit tests: Jest + React Testing Library
- E2E tests: Playwright in `tests/` directory
- Test file pattern: `**/__tests__/**/*.test.[jt]s?(x)`
- Mock dependencies with `jest.mock()`
- Use `screen.getBy*` for selecting elements (avoid `screen.queryBy*` for positive assertions)
- Describe blocks for component/context, `it` for specific test cases
- Mock current date for consistent testing

### Additional Notes

- React 19.3.0 with Next.js 16.4.0 App Router
- PostgreSQL database with Drizzle ORM
- NextAuth for authentication (Discord OAuth + Credentials)
- Use `nanoid()` for ID generation
- Images stored in `public/uploads/` with absolute paths in DB
- **Do not store wiki images in `public/uploads`.** OSRS Wiki images live in their own cache volume (`OSRS_IMAGE_CACHE_DIR`, table `osrs_image_cache`) and are served by `/api/osrs-image/...`. The uploads route applies a submission-image access policy that would 404 them. Render wiki URLs through `getOptimizedImageUrl` / `toProxyUrl` and never hotlink them in new components. See `docs/OSRS-IMAGE-CACHE.md`
- Console removed in production builds

## Agent skills

### Issue tracker

GitHub issues (using the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. See `docs/agents/domain.md`.
