# Handoff: Phase 2 (data quality and load)

Branch `claude/vibrant-hypatia-hivqp5-phase2` in both repos, stacked on the phase 1 branch
(`claude/vibrant-hypatia-hivqp5-phase1`). Phase 3 branches from this tip: `claude/vibrant-hypatia-hivqp5-phase3`.

## What was built

### Web (`bingoscape`)

- **Shared rate limiter.** `src/server/rate-limit-postgres.ts` (`PostgresRateLimitStore`, table
  `rate_limit_counters`, migration 0053): fixed windows aligned to the window length, one atomic upsert per hit,
  blocked hits not counted, expired rows swept on ~1/500 hits. Policies with `shared: true`
  (`src/lib/rate-limit-policies.ts`) go to it: `upload`, `runeliteAuth`, `runeliteDeviceCode`, `runeliteDeviceToken`,
  new `runeliteTeamFeed`, `runeliteTeamCompletions`, `runeliteBoard`, `runeliteStream`, `runeliteLinkCode`. The others
  stay in memory. `RATE_LIMIT_STORE=memory` keeps shared policies in memory (set by `jest.global-setup.ts`);
  `resetRateLimits()` resets both stores; `setSharedRateLimitStore` swaps the shared one. The ad-hoc limiters
  (`teamDropsRateLimiter`, `teamTileCompletionsRateLimiter`, `bingoBoardRateLimiter`) are gone; their 429 body is now
  the standard `{ error, code: "RATE_LIMITED" }` + `Retry-After`.
- **Link code guessing (phase 1 gap).** `lookupDeviceLinkForUser` (`src/server/device-link.ts`) and the
  approve/deny actions count against `runeliteLinkCode` (20 per 15 min per user); the page shows "Too many codes tried".
- **Game accounts.** Table `plugin_accounts` (migration 0054): user, account_hash, last_rsn, linked_at, first/last
  seen; unique (user, hash) and a partial unique index on hash where linked (one owner per account).
  `src/server/plugin-accounts.ts`: `recordPluginAccount` (links when asked and nobody else linked it, follows renames:
  a linked account reporting a new name updates the profile RSN if that was its old name), `listPluginAccountsForUser`.
  Linked by: approving a device link that reported a hash (`decideDeviceLink`, in a savepoint), and any auto-submission
  sent with a device token (`key.kind === "device"`). Legacy `bsn_` keys only record (unlinked).
- **Auto-approval gating** (`autoApprovalDecision` in `src/lib/auto-submission.ts`): duplicate screenshot → pending
  `duplicate_image`; account linked to someone else → `account_of_other_user`; linked to the submitter → approve
  (RSN not needed); the user linked any account but this one isn't → `account_not_linked`; users who never linked →
  phase 0 RSN rule. Every auto-submission stores `submissions.account_link_status` (`linked|unlinked|other_user|missing`).
  `/profile/runelite` lists "Game accounts" (`GameAccountsList`).
- **Image hashes.** `images.content_hash` (SHA-256 hex, indexed) and `submissions.duplicate_of_submission_id`
  (migration 0055). `src/server/submission-images.ts` (`imageContentHash`, `findSubmissionWithImage(eventId, hash)`:
  same event, any team). Used by the auto-submission route, the RuneLite manual submission route and the web
  `submitImage` action. Auto-submission responses carry `duplicateImageOf`. Reviewers see `DuplicateImageNotice`
  in `submissions-tab.tsx`.
- **`/events` N+1**: one `teams.findMany` for all events (`src/app/api/runelite/events/route.ts`). `/v1/me` already
  had ETag/304 (phase 1). `formatBingoData` still runs per bingo.
- **Unified feed** `GET /api/runelite/v1/feed` (`src/lib/runelite-feed.ts`): drops + completions, one cursor
  (base64url `{d, c}` of the two single-feed cursors), same `since/eventId/limit/hasMore/resync/pollIntervalMs` rules.
- **Live stream** `GET /api/runelite/v1/stream` (`src/server/runelite-stream.ts`, protocol in `src/lib/runelite-stream.ts`):
  - Migration 0056 (hand written) adds triggers that `pg_notify('runelite_feed', {"t": team} / {"b": bingo})` on
    submissions (insert, status), team_tile_submissions (insert, status/completed_at change), tiles (any change),
    bingos (update). One LISTEN connection per process; streams are indexed by team and bingo.
  - Events: `ready` (first; id = cursor; `{resync}`), `feed` (`{drops, completions}`; id = cursor), `board`
    (`{bingoId}`; team-level changes only reach that team), `bye` (`{reason: cap|shutdown|error}`). Resume with
    `Last-Event-ID` or `?since=`. Rows show ~2 s after commit (feed LAG), so a wake re-reads after 2.5 s; a safety read
    every 30 s. 5 min cap + jitter, heartbeat 15 s, 3 streams per user (429 `STREAM_LIMIT`), `runeliteStream` limit.
  - `SseFrame.id` (`src/lib/draft/sse.ts`) now accepts strings.
- `/v1/meta` features: `{ deviceLink, feed: true, stream: true }`. API docs → 3.3.0. `docs/COOLIFY.md`: stream check,
  LISTEN connection, rate limit store.

### Plugin (`bingoscape-companion`)

- `BingoScapeApiService`: `fetchMeta` (`models/ServerMeta`), `fetchTeamFeed` (`models/TeamFeedResponse`),
  `openTeamStream(lastEventId, TeamStreamListener)` → `StreamHandle` (OkHttp client copy with 45 s read timeout,
  `SseParser`, refresh-on-`token_expired` like `send()`), `readJson`.
- `TeamDropPoller`: asks `/v1/meta` once per start → mode `STREAM` (stream; reconnect on close with the last cursor;
  3 failed streams in a row → poll `/v1/feed` until the next start), `FEED` (one poll), `LEGACY` (two polls; also on
  meta 401/403/404). `board` events reload the shown board. `configureActivity`: while no event runs (or starts within
  an hour, `EventActivity`) no stream and polls at most once a minute (`IDLE_INTERVAL_MS`). Unified feed batches go
  through the same seen/popup rules (`applyFeed`). `PluginVersion.VERSION` = 1.3.0. README updated.

## Tests and results

- Web: `npm test` full run 226 suites, 4082 tests: 4081 passed, 1 failed — `draft-discord.test.ts` "the pick stands
  when the webhook throws synchronously" (timing; 14/14 green on 3 isolated reruns and green in the previous full
  run of this phase; not touched here). A first full run also caught the `/v1/meta` expectation, fixed.
  New: `src/server/__tests__/rate-limit-postgres.test.ts` (6), `src/app/api/__tests__/plugin-accounts.test.ts` (9),
  `submission-image-hash.test.ts` (6), `runelite-feed.test.ts` (9), `runelite-stream.test.ts` (11, real LISTEN/NOTIFY),
  `src/components/__tests__/duplicate-image-notice.test.tsx` (2); additions in `rate-limit.test.ts`,
  `auto-submission.test.ts`, `runelite-device-flow.test.ts`, `runelite-connection-routes.test.ts`, `runelite-link.test.tsx`.
  Existing runelite route tests now send distinct screenshot bytes and a `key` in their `requireApiKey` mocks.
  `npx tsc --noEmit` clean; `npm run lint` 0 errors (2 old warnings in `use-draft-stream.ts`). `next build` not run.
- Plugin: `./gradlew clean build` green, 296 tests (268 before). New: `SseParserTest` (6), `TeamFeedApiTest` (8),
  `TeamFeedModeTest` (10, real executor + `FakeHttp`), `EventActivityTest` (4).
- Docker was running; migrations generated with
  `DATABASE_URL=postgres://x:x@localhost/x SKIP_ENV_VALIDATION=1 npx drizzle-kit generate --name ...` (0056 with `--custom`).

## Deviations from the plan

- Seams chosen by the agent (no user to confirm): route handlers/actions on the real DB, `PostgresRateLimitStore`,
  `autoApprovalDecision`, components; plugin `BingoScapeApiService` via `FakeHttp`, `TeamDropPoller` (pure apply +
  mode tests with a real executor), `SseParser`, `EventActivity`.
- "Gate auto-approval on linked hash" is soft for users who never linked anything (legacy keys keep the RSN rule), so
  old clients are not all pushed into review. Accounts played on a linked device are linked automatically.
- A renamed linked account rewrites the profile RSN only when the profile RSN was its old name.
- The draft hub was not generalised; `runelite-stream.ts` mirrors it. `SseReader` test helper was copied to
  `src/app/api/__tests__/helpers/sse-reader.ts` (the draft test keeps its own copy).
- Fixed windows in PostgreSQL allow up to 2× the limit across a window boundary.

## Known gaps

- Every trigger NOTIFY takes Postgres' global notify lock at commit; fine at current volume, watch under load.
  Bulk tile edits in one transaction send one notification per bingo (deduplicated).
- The stream's team/bingo set is fixed at open (refreshed on reconnect, ≤5.5 min).
- `findSubmissionWithImage` reads outside the insert transaction: two identical screenshots at the same moment can
  both pass. Old images have no hash (no backfill).
- Plugin: still no `POST /v1/device/revoke`; `minPluginVersion` not enforced; Swing wiring of `configureActivity` not
  unit tested. The legacy board window still polls boards on its own.
- `plugin_accounts` has no UI to unlink a game account or resolve an `other_user` conflict (admin SQL only).

## Pointers for Phase 3

- Legacy deprecation: `account_link_status = 'unlinked'` with an `api_key` credential marks legacy usage; the
  "legacy key in use" warning can key off `AuthenticatedApiKey.kind` and `/v1/me.credential.kind`.
- `minPluginVersion`: plugin already fetches `/v1/meta` in `TeamDropPoller.fetchMeta`; move it to `connect()` so the
  panel can show "update required". `PluginVersion.VERSION` is 1.3.0.
- Metrics: `submissions.auto_match_reason`, `account_link_status`, `duplicate_of_submission_id`, `plugin_accounts`
  (linked_at, first_seen_at), `device_authorizations` (created_at → decided_at) and `api_keys`/`plugin_devices`
  `last_plugin_version` hold what the plan's measurements need. Requests per user per hour: `rate_limit_counters`
  only keeps the current window — add a telemetry table if needed.
