# Changelog

All notable changes to BingoScape Next will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.6.0] - 2026-12-22

### Added

- **Goal canvas (#301).** People who manage a Board can edit one Tile's Goal tree as nested boxes on a surface that pans and zooms, opened from the Tile's Goals tab. They can move, add, edit, delete and group Goals and groups there, by pointer or keyboard, also several at once. The layout is automatic and nothing extra is stored. The list stays the default, and both edit the same tree. The canvas needs a window at least 1024 px wide. See `docs/GOAL-CANVAS.md`

### Changed

- **Goals and groups share one order (#301).** Under one parent, a group can now stand between two Goals, and every view, export and API shows that same order. Some existing Tiles that mix loose Goals and groups will show them in a different order. Completion is not affected
- **Dragging in the Goal list (#301).** The row under the pointer is highlighted and rows no longer slide aside. An item lands below that row when dragged down and above it when dragged up. A move is saved completely or not at all

## [1.5.0] - 2026-12-22

### Added

- **Scheduled Tracker Sync (#297).** Boards with a linked WiseOldMan competition now sync on their own. A new Coolify task (`/api/cron/tracker-sync`, every 5 minutes) syncs up to 10 Boards per run, those synced longest ago first, each at most every 15 minutes. It only runs between the competition's start and 24 hours after its end, and only for Boards with a metric goal. It asks WiseOldMan to refresh outdated players every 6 hours, and once more in the last 6 hours before the end, following WiseOldMan's API guidance. A scheduled sync has the same effects as a manual one: it updates progress, can complete tiles and posts Discord notifications. Boards linked before this release get one scheduled read to store their competition's dates (#299). If that competition is not running, the read writes no progress, so old Events get no new tile completions or Discord posts. Each Board has a "Scheduled sync" switch, on by default. If WiseOldMan reports the competition gone or rejects the verification code, scheduled sync turns off and managers see why, until they turn it back on. Migration 0059 (additive)
- **Sync status on the board (#297).** The board header shows "Last synced …" (scheduled or manual) to everyone who can view the Board. Managers also see "Scheduled sync stopped: <reason>", which opens Tracker settings. Tracker settings show when the Board last synced and when players were last refreshed. They also gain a "Refresh Players" button that asks WiseOldMan to update outdated participants, at most once an hour per Board

### Changed

- **WiseOldMan requests are paced (#297).** All WiseOldMan calls share one client and request budget. Requests go out at least a second apart, and after a `429` all of them pause until `Retry-After`. Requests carry a User-Agent with contact details, as WiseOldMan asks. Set `WISEOLDMAN_API_KEY` in production

## [1.4.0] - 2026-12-14

### Added

- **Link tracker teams to WiseOldMan teams (#294).** The tracker settings modal has a dropdown per team to choose its WiseOldMan team, or "Automatic". Each sync links unlinked teams to the WiseOldMan team that shares the most member RSNs (case, spaces, `_` and `-` alike) and saves the link; a link that still names a team in the competition is kept. Ties, conflicts and teams with no shared RSNs are skipped and named in the sync result, as are WiseOldMan teams with no Bingoscape team

### Fixed

- **Tracker sync counts every player of a WiseOldMan team (#294).** In a linked competition whose team names differ from the Bingoscape teams, players who were not Bingoscape members were left out. A team's players are now exactly its WiseOldMan team's players; in individual competitions players are matched by RSN. The sync makes one competition request for all goal metrics (`@wise-old-man/utils` 4.0.28) instead of one per player, and stops without writing if WiseOldMan fails, where a failed player used to count as 0. Progress is always written, also when lower; completions are kept

### Changed

- **Metric goals take only WiseOldMan metric names (#294).** Checked when a goal is saved; at sync time unknown names are skipped with a warning. WiseOldMan dropped `league_points`, so goals using it are skipped
- **RuneLite boards name wiki header images by their cached route (#293).** The RuneLite API sends OSRS Wiki header images as `/api/osrs-image/<key>` (relative) instead of the wiki URL, whatever `OSRS_IMAGE_PROXY` says, because the plugin hub lets the plugin download images only from bingoscape.org. Other header images are sent unchanged; plugins from this change on skip hosts other than the BingoScape server. Older plugins resolve the relative path against their Server URL, so they keep showing the images

## [1.3.0] - 2026-12-05

### Added

- **Link RuneLite with a code (#278).** The plugin's "Link account" shows a short code and opens `bingoscape.org/link`; the Player approves it on the new RuneLite page (`/profile/runelite`), which shows the device, game account and what the plugin may do, then "RuneLite is connected" once the plugin picked up its tokens. Uses the OAuth 2.0 device flow: `/api/runelite/v1/device/code`, `/token` and `/refresh`, a 1-hour access token (`bsa_`) and a 90-day rotating refresh token (`bsr_`, reuse revokes the device), all stored hashed. The page lists linked RuneLite clients with "Unlink"; pasting an API key moved under "Advanced". Migration 0052 (additive)
- **RuneLite API `/v1` (#278, #283).** `/api/runelite/v1/*` aliases every RuneLite route and adds `/v1/meta` (features, minimum plugin version), `/v1/me` (identity, events and teams, ETag), `/v1/feed` (drops and completions with one cursor) and `/v1/stream` (server-sent events driven by PostgreSQL NOTIFY, migration 0056). Older plugins keep polling the old routes. API docs 3.4.0
- **Game accounts (#283).** `plugin_accounts` records the OSRS accounts (RuneLite account hash) each Player played with the plugin and follows name changes; automatic approval goes by the linked account. Migration 0054 (additive)
- **Reused screenshots are flagged (#283).** Every submission image gets a SHA-256 content hash; a screenshot already used in the same Event is never auto-approved and reviewers see a notice. Migration 0055 (additive); older images have no hash
- **Unlink from the plugin revokes the device (#284).** `POST /api/runelite/v1/device/revoke` takes the refresh token (or an expired access token)
- **Minimum plugin version (#284).** `RUNELITE_MIN_PLUGIN_VERSION` (default `1.0.0`) is advertised in `/v1/meta`; with `RUNELITE_ENFORCE_MIN_PLUGIN_VERSION=on` (off by default) older plugins get `426 plugin_update_required`. Requests without the `X-BingoScape-Plugin` header are always served
- **RuneLite metrics (#284).** `/super-admin/runelite` shows linking (started, linked, time to link), connected participants, game account match rate, auto vs manual approvals and reversals, duplicates and requests per user-hour by credential and plugin version. Migration 0057 (additive): `runelite_usage_hourly` and `submissions.auto_approved_at`
- **Connect RuneLite on the website (#277).** One-click "Create RuneLite key" (since #284 the primary action is "Link RuneLite"), next steps after creating a key, honest copy feedback, a read-only warning, the profile tab renamed "RuneLite", and a neutral "Connect RuneLite" callout on `/profile` and the Event workspace
- **`NOINDEX` for staging (#270).** With `NOINDEX=1` every response through the proxy sends `X-Robots-Tag: noindex, nofollow` and `/robots.txt` disallows all crawlers; without it `/robots.txt` allows everything. Read per request (proxy and a dynamic `src/app/robots.ts`), not at build time, because staging and production run the same image.

### Changed

- **Automatic approval checks the game account (#277, #283, #290).** A matched drop is auto-approved only when it comes from a game account linked to the Player, or, for Players with a pasted API key and no linked account, when the plugin's account name matches the profile RSN (case, spaces, `_` and `-` alike). Every other matched drop waits for a reviewer, who sees why (`auto_match_reason`, migration 0051). **Existing plugin installs see more drops go to review**: before, any matching item was approved. Players with no RSN on their profile should set it
- **RuneLite errors say why a key was refused (#277).** RuneLite routes answer 401 with a `code` (`key_missing`, `key_unknown`, `key_revoked`, `key_expired`) and 403 `key_missing_scope` for a read-only key that submits; `/api/runelite/auth` returns the `reason`. The plugin version header is stored on the key (migration 0050)
- **Auto-submissions are idempotent (#277).** An optional `clientEventId` per drop; sending it again returns the first submission with `duplicate: true` (migration 0051)
- **RSNs may contain `-` and `_` (#277)**
- **`POST /api/runelite/keys` accepts scopes and an expiry (#277)**, like the profile page
- **Legacy API keys are deprecated, not disabled (#284).** `/auth` and `/v1/me` mark `bsn_` keys as deprecated; the API keys page shows a notice and "Legacy" badges and still creates them under "Create legacy key". Cut-over criteria are in `docs/agents/plugin-connection/HANDOFF-PHASE-3.md`
- **Rate limits are stored in PostgreSQL (#283).** RuneLite routes and uploads count in `rate_limit_counters` (migration 0053), so the limits hold across instances. Code lookup and approval on the RuneLite page are limited per user
- **`/api/runelite/events` loads teams in one query (#283)** instead of one per event
- **Game accounts are trusted only for a reason (#290).** A linked RuneLite plugin no longer links every game account it reports. An account becomes linked when the plugin reported it with the link code the Player approved, when a linked plugin reports it under the Player's profile RSN, or when the Player links it on the RuneLite page; any other account is only recorded as seen, and its matched drops wait for a reviewer (`account_not_linked`). The RuneLite page lists every game account the Player played with link/unlink buttons, and shows an account linked to another Player as claimed. Unlinking keeps the row and past submissions; an unlinked account is not linked again by an RSN match. A super admin can look up an account hash on `/super-admin/runelite` and unlink it from a Player (audited as `user.unlink_game_account`). After Approve or Deny the RuneLite page keeps showing the code's outcome ("Approved. Waiting for RuneLite…", "RuneLite is connected", "RuneLite was not linked") instead of "not found or expired", also on reload. Migration 0058 (additive): `plugin_accounts.unlinked_at` and `unlinked_by`. The plugin API is unchanged
- **`POST /api/runelite/auth` answers 400 for a missing JSON body** (was 500)

### Removed

- **Old deploy stack (#270).** After the move to Coolify: the SSH deploy and migrate workflows (`deploy.yml`, `migrate.yml`), `docker-compose.yml`, and the host scripts for deploys, backups, restores, backup verification and the unlock and RBAC reconcile crons. `docs/PRODUCTION-SETUP.md` is folded into `docs/COOLIFY.md` (proxy, live draft check, backups, restore and a restore-test runbook); `docs/DEBIAN-USER-SETUP.md` is gone. `docs/GITHUB-ACTIONS.md`, `docs/GITHUB-SECRETS.md`, `README.md` and `AGENTS.md` describe the Coolify workflows.

## [1.2.0] - 2026-12-03

### Added

- **Deploys on Coolify (#270).** `docker-compose.coolify.yml` runs `migrate` (must exit successfully) before `app` for production and staging; Coolify pulls the CI images, Traefik serves the domains and TLS, database backups go to Cloudflare R2. Staging (`staging.bingoscape.org`) deploys `sha-<short>` after every green push to `main`; production deploys by hand with _Deploy to Production (Coolify)_, which takes a database backup first. Coolify gives compose resources no rolling update: a deploy has a short downtime, and a failed migration leaves the site down until the previous tag is deployed again. The API token needs the read, write and deploy permissions. See `docs/COOLIFY.md`; the SSH deploy (`deploy.yml`, `scripts/deploy.sh`) stays until the cleanup
- **Staff access (#268): a super-admin can join any Event as admin from the console.** "Join as admin" on `/super-admin/events/[id]` and in the events table row menu opens a confirm dialog (notify the owner, admins and management, on by default; optional reason kept in the audit log) and then opens the Event. It is a real `admin` membership through the membership helper (no bypass in the Event policy): approval, registration window, lock, end date, privacy and clan rules are skipped, the super-admin does not become the owner, and an existing participant or management member is promoted with their role kept for later. Leaving (the banner on the Event page, or "Active staff access" on the console dashboard, where any super-admin can revoke anyone's) restores that role or removes the membership; it is refused while the staff admin is the last admin. Any other role change turns staff access into an ordinary membership. Everyone who sees the member sees a "Staff" badge (participants table, team roster, console). Each join and leave writes an `admin_audit_log` row (`event.join_as_admin` / `event.leave_staff_access`), a `role_change_log` row and an `event_audit_log` row. Migration 0047 (expand only, rollback-safe): `event_participants.elevated_by_super_admin_at` and `previous_role` with a CHECK constraint, and `notifications.tile_id` / `team_id` become nullable for Event-level notifications (the previous app version does not show those, because it inner-joins Team and Tile). The console events list gets a "Staff access" filter. No automatic expiry yet
- **Drizzle upgrade (#27): drizzle-orm 0.33 -> 0.45.4, drizzle-kit 0.24 -> 0.31.11.** No schema change (`drizzle-kit generate` reports none), no migration, the `migrator` image applies all migrations. `esbuild` is now a declared devDependency (three npm scripts use it). Driver errors arrive as `DrizzleQueryError` and their message holds the SQL text and parameters, so `actionClient` (`src/lib/safe-action.ts`) and the submission, import, buy-in and profile actions only send messages of `UserFacingError` / `AuthzError` to the client and log everything else; new `UserFacingError` in `src/lib/user-facing-error.ts`. Removed the `db:push` script (`drizzle-kit push` fails on a migrated database, use `db:migrate`)
- **RBAC 8/8 (#191): contract phase and guard rails.** **Do not deploy before RBAC 2/8 to 7/8 (migrations 0038 to 0040) have been live for at least one release**; see `docs/DATABASE-MIGRATION.md`, "RBAC 8/8 rollout". Migration 0045 (idempotent, defensive):
  - `team_members.event_id` is `NOT NULL` (the backfill runs again first; a Player the old app put on two Teams of one Event is moved to `team_members_quarantine`)
  - The legacy plaintext `api_keys.key` column is dropped (keys without a hash are hashed first) together with the dual-read in `checkApiKey`; the unused `user_role` enum is dropped
  - Creators get an `admin` participant row if missing and are promoted if they hold a lower role, because the policy no longer treats the creator as admin by itself
  - `clan_invites.created_by` is nullable (it was `NOT NULL` with `ON DELETE SET NULL`, so deleting the user who created an invite failed); the invite now outlives its creator. `discord_webhooks.created_by` is nullable with `ON DELETE SET NULL` too (it was `ON DELETE CASCADE`, so deleting the user who created a webhook silently removed the Event's webhook); the webhook now outlives its creator
  - Lint guard rails, the oxlint plugin `tools/oxlint/rbac-plugin.mjs` configured in `.oxlintrc.json` (oxlint has no `no-restricted-syntax`): no `=== "admin"`, `!== "management"`, `case "admin":`, `.includes("admin")` or `["admin", "management"]` outside `src/lib/authz` and `src/server/authz` (tests and `schema.ts` excepted), and every `user` / `creator` / `reviewer` / `author` relation in a Drizzle `with:` needs explicit `columns`. `src/server/__tests__/lint-guard-rails.test.ts` pins the behaviour. The grep test `role-comparisons.test.ts` and its allowlist are gone
  - `docs/adr/0002-rbac-roles-and-ownership.md` records the final role and ownership model; `CONTEXT.md` is updated
  - Decision 4 (uploads) is decided: `READ_DECISIONS.uploads` is `follow-event-visibility`. `/api/uploads` serves a Submission image only to those who may see the Submission (404 otherwise, cached privately for an hour). Submission images are rendered `unoptimized` because `/_next/image` fetches without the session cookie; Discord posts attach the bytes and are not affected. Previously cached public copies are not recalled: Discord and browsers keep what they already fetched
  - Decision 10 (audit retention) is decided: `event_audit_log` 365 days with the purge job tracked in #242, `role_change_log` kept (its replay must give the live roles)
  - Decision 9 (deployment) is decided: one instance, in-memory rate limits
  - Decision 8 (Teams) is decided: one Team per Player per Event, no exceptions
  - Decision 3 (non-public Events) is decided: `link-holders`, a non-public Event is unlisted and its link shows the join card
  - Decision 5 (codephrase) is decided: it stays visible to participants (`players`); players need it for the screenshot check and the plugin API returns it
- **Team draft 4/4 (#218, epic #214): Discord, spectator view, analytics, docs.** Every active Event webhook gets the draft start, each pick (player, team, round, rating, who picked), an undo, the completion and the applied teams, sent only after the transaction that wrote them committed (`src/server/draft/discord.ts`; errors are logged and swallowed, so a webhook can never block or roll back a pick; `draft.discord_posted_seq` makes each post happen at most once). Members: their own row is marked "You", ratings are visible with "Unrated" for players without data, a live balance panel (standard deviation and spread of the teams' rating sums and means, top players per team, time zones per team), "Team Draft" in the command palette, and a recap page (`/events/[id]/draft/recap`: final rosters, pick history, "Share as image" via `GET /api/events/[id]/draft/recap-image`, a PNG drawn with `next/og`). Managers also get post-draft analytics: reach and steal picks, time per pick, auto-pick rate and the balance gap to the simulated annealing optimum (the annealing moved unchanged to `src/lib/team-balancing/annealing.ts`). One `event_audit_log` row per manager action (start, pause, resume, skip, force pick, undo, apply, cancel); draft logs follow `EVENT_AUDIT_RETENTION_DAYS` (finished drafts only, the `started` event stays) and `draft_event.actor_user_id` can be anonymised. Migration 0043 (add-first, see `docs/DATABASE-MIGRATION.md`, "Team draft Discord rollout"). New guide `docs/TEAM-DRAFT.md` (setup, roles, timeout modes, SSE and nginx, troubleshooting). No feature flag was introduced; the draft is available in every Event
- **Team draft 2/4 (#216, epic #214): live updates over SSE.** The draft room now receives picks as they happen: `GET /api/events/[id]/draft/stream` (Server-Sent Events, Node runtime, authorized with `draft:view`, rate limited, 3 streams per user) replays the log after `Last-Event-ID` / `?since=` and then pushes every event. Behind it a hub keeps one Postgres `LISTEN` connection per process; `appendDraftEvent` issues `pg_notify` (payload `{ draftId, seq }` only) in the same transaction, so rolled back work never notifies. Streams are closed after about 5 minutes and on SIGTERM; a client too far behind gets a `reset` snapshot. The client (`use-draft-stream`) feeds the shared reducer, drops duplicates, refetches the snapshot on a gap and falls back to ETag polling when the stream is blocked. UI: connection indicator (Live / Reconnecting / Polling), optimistic picks with rollback, turn cues (toast, tab title, optional sound and browser notification), highlighted new picks (static with reduced motion), live regions and keyboard picking. No migration. Ops: nginx block, `curl -N` check and the PgBouncer note in `docs/PRODUCTION-SETUP.md` ("Live team draft")
- **Team draft 1/4 (#215, epic #214): schema, lifecycle, picking and permissions (not live yet).** A manager sets up a draft (`/events/[id]/draft/setup`: snake, linear or random snake order, rounds, captains from the participants without a Team), starts it (Teams and captain memberships are created, the pool is frozen and rated), captains pick in turn in the draft room (`/events/[id]/draft`), a manager can force a pick, undo, pause, cancel, and finally apply the teams. Clients stay current through `router.refresh()` plus 3 s ETag polling of `GET /api/events/[id]/draft/state`; there is no live stream yet and no nginx change. Migration 0041 (add-first, see `docs/DATABASE-MIGRATION.md`, "Team draft rollout"). New permissions `draft:view` (members), `draft:pick` (the leader of the on-turn Team) and `draft:manage` (managers). Drafted players reach `team_members` only after the manager confirms, through the new `src/server/authz/team-membership.ts`. The pure scoring helpers of team balancing moved unchanged to `src/lib/team-balancing/scoring.ts` and the draft rates players with them. The pick timer and its timeout behaviour are stored but not enforced until phase 3
- **RBAC 7/8 (#190): credential and session hygiene.** Migration 0040 (add-first, see `docs/DATABASE-MIGRATION.md`, "RBAC 7/8 rollout"):
  - API keys are stored as a SHA-256 hash plus an 8 character prefix and shown once at creation; they gain `expires_at`, `revoked_at` and scopes (`read`, `submit`). Lookup is by hash, then by the legacy plaintext column (a legacy hit backfills the hash), for one release. The key format and the RuneLite `Bearer` header are unchanged, existing keys keep working. The API keys page lists the prefix, status, expiry and scope, can set an expiry and a read-only key at creation, and revokes instead of deleting active keys (`revokeApiKey`)
  - Sessions: explicit JWT lifetime (30 days), the user row is checked on every request so a deleted account or a revoked session stops working, `runescapeName` is read from the database instead of the token, "Sign out everywhere" on the settings page (`revokeAllSessions`, `users.session_revoked_at`)
  - Rate limits behind a swappable `RateLimitStore` (single instance, in memory): sign-in, sign-up, invite creation and redemption, Event creation, uploads (manual and RuneLite), Wise Old Man actions and `POST /api/runelite/auth`. Actions answer `{ success: false, code: "RATE_LIMITED" }`, routes `429` with `Retry-After`
  - `X-Content-Type-Options: nosniff`, `Referrer-Policy` and a Content-Security-Policy (`CSP_MODE=report-only|enforce|off`, default report-only)
  - Super-admin allowlist entries only count when the OAuth provider verified the email (`users.provider_verified_email`)
  - One `assertCanSubmit()` (locked Board, image type, size) for the manual submit action and both RuneLite submission routes
  - `PublicUser` / `publicUserSelect` (`src/server/db/public-user.ts`) for user fields that reach clients
- One read policy for Event data (`src/lib/authz/read-policy.ts`, `src/server/authz/read.ts`): `canReadEvent`, `canReadBoard`, `canReadTile`, `canReadGoal` and `canReadTeam` decide what a viewer (manager, participant, member of another Team, outsider, anonymous) may read, for public and private Events alike. Optional `RBAC_READ_POLICY=enforce|relaxed` (default `enforce`, read per request) relaxes the membership gates without a rebuild; see `.env.example` and `docs/GITHUB-SECRETS.md`
- `docs/adr/0001-read-visibility-defaults.md` records decisions 3-5 of the RBAC epic (#183) with today's behaviour as the default, pending maintainer confirmation: link holders of a non-public Event get the join card only, uploads are served by public URL, the codephrase is visible to participants. Each is a one-line constant (`READ_DECISIONS`)
- Transfer Event ownership (`transferEventOwnership` server action, owner-only): the new owner must be a participant, becomes the creator and an admin; the previous owner stays an admin
- Migration 0039: safety-net trigger on `event_participants` / `clan_members` that logs writes outside the membership helper to `role_change_log` with source `trigger`, plus a catch-up of ledger entries missing since 0038. See `docs/DATABASE-MIGRATION.md`, "RBAC 3/8 rollout"
- Daily RBAC reconciliation: `GET /api/cron/rbac-reconcile` (bearer `CRON_SECRET`) runs the verification queries and answers 500 on findings; `scripts/rbac-reconcile.sh` and `scripts/setup-rbac-reconcile-cron.sh` run it from host cron and alert via the backup Discord webhook
- **RuneLite API 2.1 (progression and battleship boards)** - All changes are additive
  - `apiVersion: "2.1"` on every board payload
  - `/api/runelite/events` lists boards of every type (standard, progression, battleship); hidden boards stay excluded
  - `progression.tiers[]` (per-tier unlock state, earned XP and XP required) and stub tiles (`tierLocked`) for locked tiers
  - `battleship` block with the team's hit/miss/sunk marks, ship rules and opponent ship counts, plus `tiles[].isBlind`
  - `tierUnlocked` on submission, auto-submission and item-check responses, and `shot` on battleship (auto-)submission responses
  - Error codes `TIER_LOCKED`, `BOARD_BLIND` and `EVENT_NOT_STARTED`
  - `ETag` / `If-None-Match` (`304`) on `GET /api/runelite/bingos/{bingoId}`, with a rate limit of 60 requests per minute per user
- Battleship boards: after the event has started, players can draw their own team's ships on the board with a "My ships" toggle (off by default, remembered per device). The hull is shown as placed and never shows damage; tiles also announce "your ship (length N)" to screen readers, and the legend and tile panel explain it. Only the viewer's own team is shown, the layout comes from the server, and nothing is exposed before the event starts
- Battleship boards: managers (also those on no team) get a "View fleets" link to the read-only fleet page once the event has started
- Comprehensive project documentation overhaul
- Detailed API documentation for RuneLite plugin integration
- Architecture documentation with technical specifications
- Development setup and deployment guides

### Changed

- **Test databases are built from the migrations (#270).** Jest and Playwright run the migration files on `postgres:18` (like production) instead of `drizzle-kit push` on 15. `migrations-match-schema.test.ts` compares a migrated database with the latest snapshot, and CI fails when `schema.ts` changes without a generated migration. HSTS and `X-Frame-Options` are now sent by the app (they were added by the host nginx)
- **RBAC 8/8 (#191) behaviour changes:**
  - `buildEventActor` no longer turns the creator into an implicit admin: the role is the participant row, `isOwner` is the owner pointer. The creator always has an admin row (Event creation inserts it, migrations 0038 and 0045 backfill it, `creator_without_participant_row` and `creator_role_conflicts` report any fault), so nothing changes for healthy data
  - Dashboard, Clan Event and manageable-Event queries no longer treat `creator_id` as a role shortcut; they read the participant row
  - `src/server/authz/compat.ts` is now `team-guards.ts` (same exports). `getUserRole` (a shim over `getEventRole`), the duplicate `getEvents` server action and the unused `getEventSummary` action are removed; `getEvents` lives in `@/server/queries/events`
  - Clan role helpers (`isClanManager`, `canChangeRoles`, `validateRoleChange`) and the UI role badges use `isManagerRole`, `isAdminRole`, `isLastAdmin` (`@/lib/authz/roles`) and `roleBadgeVariant` (`@/lib/authz/role-display`) instead of comparing role strings
- **RBAC 7/8 (#190) behaviour changes:**
  - Super admins have to sign in through Discord, GitHub or Google once after the deploy; until then `/super-admin` denies them. Credentials accounts can no longer be super admins
  - `getUserClans` no longer returns the Clan owner's whole user row (it carried the password hash) but id, name, image and RuneScape name
  - The manual submit action now enforces the image types (JPEG, PNG, GIF, WebP) and the size limit the RuneLite routes already had, and refuses submissions on a locked Board (managers may still submit); the upload form only offers those types
  - A key revoked in the new app works again if the previous app image is deployed (it does not know `revoked_at`); keys created by the new app do not work in the previous image (they have no plaintext value)
  - `POST /api/runelite/keys` returns `keyPrefix`, `scopes` and `expiresAt` in addition to the one-time `key`; `GET` lists `keyPrefix`, `scopes`, `expiresAt` and `revokedAt` instead of nothing about the key itself
- **Behaviour change (reads):** the read paths now apply the same rules. Before, several server-side reads answered any caller who had an id, even a non-member or an anonymous one. Now:
  - `getEventById` gives non-members only the Event row (the join card the Event page showed anyway), not Boards, Teams, Submissions or secrets. An Event that does not exist, or (with `members-only`) one hidden from the viewer, answers 404.
  - `getMiniBoardTiles`, `getBingoById`, the Goal / Tile readers (`getTileGoalsAndProgress`, `getGoalTree`, `getGoalValues`, `getGoalWithItemData`, `getItemGoalsForTile`), event and Board statistics, item statistics, pattern completion, `getTeamsByEventId` and `calculateEventPrizePool` need membership of the Event, or a public Event for the content a public page shows (Boards, Tiles, leaderboard, Teams, prize pool). Per player statistics, item statistics and pattern completion are for participants and managers only.
  - Boards that are not visible (drafts) are for managers on every read path; before, statistics and `getBingoById` listed them to everybody.
  - `getBingoById` no longer hands the tracker verification code and the codephrase to every caller: the verification code is for managers, the codephrase for participants and managers.
  - A Team's goal progress on a battleship Board is for that Team and managers only (`getTileGoalsAndProgress`, `getGoalTree`, `getGoalTreeWithProgress`), as `getEventById` already did. Titles and item names of hidden Tiles are left out of the statistics for non-managers.
- **RBAC 6/8 (#189): the UI gets server computed capabilities.** `EventCapabilities` (`src/lib/authz/capabilities.ts`, `getEventCapabilities` in `src/server/authz`) is computed once per request from the cached actor and passed to components as props; components no longer receive a `userRole` string or compare roles (the grep gate allowlist lost every UI entry). The participants page and the Board submissions page are Server Components that fetch their data and render a client child, so the made-up `"participant"` role shown while a client fetch failed is gone. The `(manage)` pages (participants, Board submissions, admin, teams, new Board) are gated once in their layout: a member without the manager capability is sent back to the Event page. Pages every member may open (statistics, Board statistics, ship placement, registration status, old Board links) moved to a new `(member)` route group; their URLs are unchanged.
  - Participants table: the controls follow the permission map. Management no longer sees "Change role" (only admins may change roles), and the role select offers only the roles the user may grant (a non-owner admin cannot grant admin). Event delete in the menu is shown to the owner only. The server already refused these; the buttons are gone instead of failing.
  - Board submissions page: after a status change or a delete the list reloads.
- **RBAC 5/8 (#188): every call site asks the policy.** Server actions, route handlers and server pages no longer compare role strings; they use `authorize`, `requirePermission`, `hasPermission` or the `requirePermissionFor<Resource>` resolvers (`src/server/authz`), backed by the permission map. Who may do what is unchanged, except for the holes closed under "Fixed". New permissions reproduce today's rules: `stats:read`, `player-metadata:read` / `:write` / `:write-own`, `submission:create-on-behalf`, `event:override-registration`
- **Return shapes (behaviour change for callers):** mutations return `{ success: true, ... }` or `{ success: false, error, code? }` (`code`: `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID`, `CONFLICT`, `FAILED`) instead of throwing. Changed: `updateEvent`, `assignEventToClan`, `generateEventInviteLink` (`{ success, invite }`), `joinEventViaInvite` (`{ success, event, pendingApproval }`), `requestToJoinEvent`, `updateParticipantRole`, `assignParticipantToTeam`, `approve` / `rejectRegistrationRequest`, `add` / `update` / `removeParticipantDonation`, `updatePlayerMetadata` / `updateOwnPlayerMetadata` (`{ success, metadata }`), `deletePlayerMetadata`, `getClanMembersForEvent` (`{ success, members }`), `markNotificationAsRead`. Reads that return data keep their type and answer the empty value when the caller may not see the data instead of throwing (`getEventParticipants`, `getRegistrationRequests`, `getDiscordWebhooks`, `getTierXpRequirements`, `getAllSubmissionsForTeam`, `getUserClans`, `getEventTeamStatistics` now `null`). The convention is written down in `src/server/authz/guards.ts`. All callers (client components, toasts) were updated; the participants table, buy-in, remove and bulk remove now show the server's error instead of reporting success
- Denial messages are the policy's ("Forbidden: insufficient permissions") instead of per-action strings such as "Unauthorized" or "Only admins can manage rules"; `error` strings that carried database messages (`deleteEventByAdmin`, `joinEvent`) are replaced by a fixed message
- `src/app/actions/bingo/core.ts` (an unused duplicate of `createBingo` / `updateBingo` / `deleteBingo`, one of which returned the codephrase without any check) and `src/app/actions/checkCircularReference.ts` (unused, no authorization) are deleted; so are the unused, unauthenticated `getTotalBuyInsForEvent` and `getUserCreatedEvents`, and the unused `getEventParticipantsWithTeams`
- RuneLite routes load the caller's standing in the Event with `getApiActor(req, eventId)` (one actor loader for the web app and the API) instead of four copies of the participant / creator lookup. A creator without a participant row is treated as admin on every route, as on the web
- Registry test (`src/server/__tests__/registry.test.ts`): every export of a `"use server"` file and every route handler method must be registered with its policy in `src/server/authz/registry.ts`, found by scanning the source. Cross-Event test (`cross-event.test.ts`) calls every id-taking action with a resource of another Event. A temporary grep test (`role-comparisons.test.ts`) fails on inline `"admin"` / `"management"` comparisons outside `src/lib/authz` and `src/server/authz` until the lint rule of phase 8 replaces it; UI components that still branch on a role prop are on its allowlist (phase 6)
- Query and helper functions moved out of `"use server"` modules, so they are no longer client-callable endpoints: `getEventById` / `getEvents` (`src/server/queries/events.ts`), the tile completion rules (`src/server/tile-completion.ts`), `recalculateGoalProgress` (`src/server/goal-progress.ts`), the pattern bonus maths (`src/server/pattern-completion.ts`), and the statistics, item statistics and event pattern completion queries (`src/server/queries/`). `getMiniBoardTiles`, `getBingoById`, `getTeamsByEventId`, `calculateEventPrizePool` and the Goal readers stay in `src/app/actions/` as entry points that check the policy
- **Behaviour change (owner-only actions):** deleting an Event, granting the admin role (by changing a role or adding a participant) and the new ownership transfer are now reserved to the Event owner (the creator). Before, every admin could do these. Other admins keep all other admin permissions. If the creator account no longer exists, the Event's oldest admin counts as the owner. Super-admin actions are unchanged.
- Event and Clan memberships are written in one place (`src/server/authz/membership.ts`): joining, invites, registration approval, adding Clan members, role changes, removal, leaving a Clan, creating an Event or Clan, and the super-admin member actions. The Event or Clan row is locked while a role changes, so two simultaneous demotions can no longer remove the last admin; an Event and a Clan always keep an admin, and the owner cannot be demoted or removed. Every change is recorded in `role_change_log` (and refusals in `event_audit_log`).
- Removing an Event participant as super admin now also removes their Team place, buy-ins and donations, and refuses to remove or demote the Event creator (transfer ownership first). Setting a Clan owner as super admin requires the new owner to be a Clan member and makes them an admin.
- Database: event participants and team memberships are now unique per Event (duplicates are removed into quarantine tables by migration 0038), `team_members` gets an `event_id`, creators always have an admin participant row, and `role_change_log` / `event_audit_log` tables are added (not written yet). See `docs/DATABASE-MIGRATION.md`, "RBAC 2/8 rollout"
- Adding a Player to a Team now fails with "User is already on a team in this event" when they are on another Team of that Event
- `GET /api/runelite/bingos/{bingoId}` now serves battleship boards and requires the caller to be a participant or manager of the event (hidden boards: managers only); every other case answers `404`
- `apiKeys.lastUsed` is written at most once a minute per key
- Updated README.md to accurately reflect application capabilities
- Rewrote README.md against the current code: Next.js 16 / React 19 / Node 24 / PostgreSQL 18, all three board types, the full environment variable reference, the Docker, CI and backup flow, testing, the RuneLite API 2.1 endpoints and the BSD 2-Clause license. Local database name is now `bingoscape` in `.env.example`, `start-database.sh` and the docs; `.env.example` no longer lists `?pgbouncer=true` or the unused `GE_PRICE_CACHE_TTL_MINUTES` and documents `WISEOLDMAN_API_KEY`
- Enhanced project structure documentation
- Reworked `docs/CONTRIBUTING.md`: current commands (`npm run lint -- --fix`, `npx tsc --noEmit`), the real Prettier style, the server action and authorization rules from AGENTS.md, migration compatibility rules, what CI runs and test setup (Docker required)
- Improved contributing guidelines with code standards

### Fixed

- **Schema drift between production and the migrations (#270).** Migration 0048 adds `events.timezone`, which was in the schema but in no migration (a database built from the migrations failed every Event query). Migration 0049 converts `events.start_date` / `end_date` / `registration_deadline` and `bingos.scheduled_unlock_date` from `timestamp` to `timestamptz` `AT TIME ZONE 'UTC'` where they are still without time zone (production); reads no longer depend on the app running in UTC. Both are no-ops where already applied. Removed the unused `drizzle/0019_enhance_clan_invites.sql`
- Holes closed by the migration (each a deliberate behaviour change):
  - `fetchPlayerDataFromWOM`, `updatePlayerOnWOM` and `fetchCompetitionFromWOM` answered anonymous callers and spent the server's WiseOldMan quota; they now need a signed-in user
  - `getTotalBuyInsForEvent` (any Event's buy-in total, anonymous) is gone
  - `getSelectableUsersForSubmission` listed the members of any Team id to any caller; non-managers now get their own Team only
  - `initializeTeamTierProgress` / `checkAndUnlockNextTier` accepted a Board of a different Event than the Team's; the Board must belong to the Team's Event
  - `removeParticipantDonation` reported success for a donation of another Event; it now answers "Donation not found"
- Progression boards: tier 0 is always unlocked, so a fresh team no longer gets an empty board from the RuneLite API
- Progression boards: completions through the RuneLite plugin, trackers and goal progress now unlock the next tier(s)
- Progression boards: submitting to a locked tier is refused on every submit path (`TIER_LOCKED`)
- Battleship boards: the RuneLite board payload redacts blind tiles, and submissions respect the event start

## [1.1.0] - 2025-08-04

### Added

- **Progression Bingo Export/Import Support** - Full export/import functionality for progression bingo boards
  - Added `bingoType` field to exported data ("standard" | "progression")
  - Added `tiersUnlockRequirement` field for progression boards
  - Added `tier` field to tile exports for multi-tier boards
  - Added `tierXpRequirements` array for tier progression data
- **Enhanced Bingo Import System** - Improved import functionality with backwards compatibility
  - Support for both v1.0 (standard) and v1.1 (progression) export formats
  - Automatic detection and handling of progression vs standard bingo types
  - Comprehensive validation for progression-specific fields
  - Transactional imports to ensure data integrity

### Changed

- **Export Format Version** - Bumped export format from v1.0 to v1.1
  - Maintains full backwards compatibility with v1.0 exports
  - Default values ensure smooth upgrades (tier: 0, bingoType: "standard")
- **Import Validation** - Enhanced validation system for bingo imports
  - Specific error messages for invalid progression configurations
  - Proper handling of tier XP requirements and bingo type validation

### Fixed

- **ESLint Warnings** - Resolved ESLint warnings in submission comments route
  - Added proper eslint-disable comments for necessary any type usage
  - Fixed non-null assertion warnings
  - Resolved formatting and trailing whitespace issues

## [1.0.0] - 2025-07-XX

### Added

- **Core Bingo Management System**
  - Full-featured bingo board creation and management
  - Standard 5x5 bingo grids with customizable tiles and goals
  - Real-time progress tracking and submission system
  - Comprehensive team management with role-based permissions

- **RuneLite Plugin Integration**
  - Direct screenshot submission from OSRS game client
  - API key authentication system for secure plugin access
  - Real-time synchronization between game and web platform
  - Multi-event support for concurrent bingo competitions

- **Advanced User Management**
  - Discord OAuth authentication integration
  - Role-based access control (admin, management, participant)
  - Comprehensive user profiles with RuneScape name linking
  - API key management for external application access

- **Team & Event Management**
  - Dynamic team formation with flexible member assignment
  - Event creation with customizable parameters and deadlines
  - Registration approval system for event participation
  - Auto team generator with intelligent balancing algorithms

- **Clan System**
  - Hierarchical clan structure with multiple role levels
  - Clan-based event organization and management
  - Secure invitation system for clan and event joining
  - Member activity tracking and participation history

- **Submission & Review System**
  - Image upload handling with secure file management
  - Multi-stage approval workflow for submissions
  - Comment system for submission reviews and feedback
  - Discord webhook integration for real-time notifications

- **Progressive Bingo System**
  - Tiered progression system with XP-based unlocking
  - Configurable tier requirements and progression paths
  - Team tier progress tracking and visualization
  - Advanced progression analytics and reporting

- **Template System**
  - Bingo board template creation and sharing
  - Template gallery with public/private visibility options
  - Import/export functionality for template portability
  - Template categorization and search functionality

- **Modern UI/UX**
  - Dark-first design optimized for gaming sessions
  - Fully responsive mobile-first design approach
  - Comprehensive accessibility features and ARIA support
  - Real-time UI updates without page refreshes

- **Analytics & Reporting**
  - Comprehensive event statistics and performance metrics
  - Interactive progress visualization and charts
  - Team performance analysis and comparison tools
  - Export capabilities for data analysis

### Technical Implementation

- **Next.js 14 App Router** - Modern React framework with server components
- **TypeScript** - Full type safety throughout application stack
- **PostgreSQL + Drizzle ORM** - Robust database with 19+ tables and relations
- **shadcn/ui + Tailwind CSS** - Modern component library and utility-first styling
- **NextAuth.js** - Secure authentication with Discord OAuth integration
- **Server Actions** - Type-safe data mutations without REST API overhead
- **Comprehensive Testing** - Jest unit tests and Playwright E2E testing
- **Error Monitoring** - Sentry integration for production error tracking

### Security

- **API Key Authentication** - Secure bearer token system for external access
- **Input Validation** - Comprehensive Zod schema validation throughout
- **File Upload Security** - Secure file handling with proper sanitization
- **Role-based Authorization** - Granular permission system for all operations

### Developer Experience

- **TypeScript Strict Mode** - Maximum type safety and developer confidence
- **ESLint + Prettier** - Consistent code formatting and quality standards
- **Comprehensive Documentation** - Full API documentation and developer guides
- **Database Migrations** - Versioned schema changes with Drizzle migrations

## Migration Guide

### From v1.0 to v1.1

The v1.1 update introduces progression bingo support while maintaining full backwards compatibility:

**Database Changes:**

- No manual migration required - all changes are handled automatically
- Existing standard bingo boards continue to work unchanged
- New progression features are opt-in and don't affect existing functionality

**Export/Import Changes:**

- v1.0 exports continue to work with v1.1 import system
- v1.1 exports include additional progression fields but maintain compatibility
- No action required for existing templates or saved exports

**API Changes:**

- All existing API endpoints remain unchanged
- New optional fields added to responses (backwards compatible)
- RuneLite plugin continues to work without updates

## Support

For questions, issues, or feature requests:

- **GitHub Issues**: [Report bugs or request features](https://github.com/bingoscape/bingoscape/issues)
- **GitHub Discussions**: [Community discussions and support](https://github.com/bingoscape/bingoscape/discussions)
- **Discord**: [Join our community server](https://discord.gg/bingoscape)
