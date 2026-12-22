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

Production and staging run on Coolify; the runbooks are in `docs/COOLIFY.md`.

- **Backups:** Coolify backs up the production PostgreSQL to Cloudflare R2 on a schedule (daily, keeps 14). The production deploy workflow also takes a backup right before every deploy and does not deploy if it fails. Staging is not backed up (no real data)
- **Restore:** from the production database resource in Coolify (stop the app first). `docs/COOLIFY.md` "Restore test" restores the latest backup into a throwaway database and compares row counts with production
- Backups hold the database only: uploads are not backed up yet, and the OSRS Wiki image cache is regenerable and **not backed up** (a restored database refetches missing files on demand, `docs/OSRS-IMAGE-CACHE.md`)

**Important Notes:**

- ⚠️ **ALWAYS use `db:migrate`**; there is no `db:push` script (`drizzle-kit push` can drop data and fails on a migrated database)
- CHECK constraints are SQL-only: write them by hand in the migration, do not model them with `check()` in `schema.ts`
- Only return error messages that are written for the user (`UserFacingError`, `AuthzError`); a driver error (`DrizzleQueryError`) carries the SQL text and parameters, so log it and answer with a generic message (`actionFailure`)

## CI/CD & Deployment

Workflows are in `.github/workflows/`; details in `docs/GITHUB-ACTIONS.md`, GitHub secrets and variables in `docs/GITHUB-SECRETS.md`, the Coolify setup in `docs/COOLIFY.md`.

- **CI (`ci-cd.yml`)**: on pull requests, pushes to `main` and `v*.*.*` tags it runs lint, `npx tsc --noEmit`, `npm test` and a Docker build of both targets (`runner` = app, `migrator` = migrations). PRs only build; pushes to `main` publish `:main` and `:sha-<short>`; release tags publish semver tags without the `v` (`1.2.3`, `1.2`, `1`) and `:latest`. Both images (`ghcr.io/bingoscape/bingoscape`, `ghcr.io/bingoscape/bingoscape-migrator`) always get the same tags, so one `IMAGE_TAG` selects both.
- **Staging** (`staging.bingoscape.org`): the `deploy-staging` job of `ci-cd.yml` deploys `sha-<short>` of every push to `main` through `scripts/coolify-deploy.sh`. Staging is public, sets `NOINDEX=1` (no search indexing) and has its own database (kept across deploys), secrets and Discord app.
- **Production** (`bingoscape.org`): `deploy-coolify.yml` runs by hand (`image_tag` = `sha-<short>` of a commit on `main`, checked before deploying, or a release version such as `1.2.3`, never `main`/`latest`) and on every published non-pre-release (release `v1.2.3` deploys image `1.2.3`). It takes a database backup, sets `IMAGE_TAG` on the Coolify resource and deploys. Rollback = deploy an earlier tag.
- **Test** (`test.bingoscape.org`): one shared slot for feature branches. A manual run of `ci-cd.yml` with `deploy_to_test` ticked runs the `deploy-test` job, which deploys the branch's `sha-<short>` and sets `RESET_DB` (`reset_db` input, default on), then sets it back to `0` (one-shot reset, `COOLIFY_ONLY_SET_ENVS=1`). The migrator (`scripts/prepare-database.ts` -> `src/server/db/prepare-database.ts`) wipes, migrates and seeds the database only when `ALLOW_DB_RESET=1` (test resource only), `RESET_DB=1` and the database is named `bingoscape_test`; everywhere else it only runs the migrations. **Never set `ALLOW_DB_RESET` on staging or production.** `ENV_BANNER` (`TEST`, `STAGING`; unset on production) shows a banner with the image's `GIT_REF` and `GIT_SHA`, which CI passes as build arguments.
- All environments are Coolify Docker Compose resources reading `docker-compose.coolify.yml`; Coolify pulls the CI images and builds nothing. App configuration lives in the Coolify environment variables, not in GitHub.
- **Migrations run during every deploy**, before the new app starts (`migrate` must exit successfully before `app` starts). A rollback does not revert the database, so migrations must stay compatible with the previous app version (add first, remove in a later release).
- Coolify compose deploys have **no rolling update**: every deploy has a short downtime, and a failed migration or unhealthy app leaves the site down until the previous tag is deployed.
- Scheduled jobs (`/api/cron/unlock` every minute, `/api/cron/rbac-reconcile` daily in production, `/api/cron/tracker-sync` every 5 minutes in production) are Coolify scheduled tasks; failures alert Discord.
- TLS and the reverse proxy are Coolify's Traefik; the app sends its own security headers (HSTS, `X-Frame-Options`, CSP).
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
- Goals and groups of a Tile share one mixed order: read them through `childrenOf` / `buildGoalTree` (`src/lib/goal-tree.ts`) and never sort them again. Before changing the Goal canvas, read `docs/GOAL-CANVAS.md`
- Console removed in production builds

## Agent skills

### Issue tracker

GitHub issues (using the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. See `docs/agents/domain.md`.
