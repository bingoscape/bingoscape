# Handoff: Phase 0 (quick fixes and safety)

Branch `claude/vibrant-hypatia-hivqp5` in both repos (PR bases `main` / `master`). Phase 1 branches
from this tip: `claude/vibrant-hypatia-hivqp5-phase1` in both repos.

## What was built

### Web (`bingoscape`)

- **Key rejection codes.** `src/lib/api-auth.ts`: `authenticateApiRequest(req, scope)` returns
  `{ ok: false, reason: "missing" | "unknown" | "revoked" | "expired" | "scope" }`; `requireApiKey(req, scope)`
  returns `{ userId }` or `{ response }`; `apiKeyRejectionResponse(reason)` answers 401 (403 for `scope`) with
  `{ error, code }`, code one of `key_missing | key_unknown | key_revoked | key_expired | key_missing_scope`
  (`API_KEY_REJECTION_CODES`). All RuneLite routes use `requireApiKey`. `validateApiKey` still exists
  (used by `src/server/authz/api.ts` and as the mock seam in older route tests).
- **`POST /api/runelite/auth`** returns `{ valid: false, reason, code }` on 401; trims the key.
- **Plugin version.** `X-BingoScape-Plugin` header (max 32 chars) is stored on `api_keys.last_plugin_version`
  by `checkApiKey(..., { pluginVersion })`; written immediately when it changes, otherwise with the
  throttled `lastUsed` write. Migration `drizzle/0050_api_key_plugin_version.sql`.
- **RSN.** `src/lib/rsn.ts`: `normalizeRsn`, `rsnMatches`, `isValidRsn`, `RSN_PATTERN` (letters, digits,
  space, `-`, `_`, max 12). Used by `src/app/actions/profile.ts` and `update-rsn-form.tsx`.
- **Auto-submission trust** (`src/app/api/runelite/tiles/[tileId]/auto-submissions/route.ts`,
  `src/lib/auto-submission.ts`):
  - A goal-matched item is auto-approved only when `metadata.accountName` matches the user's
    `runescapeName` (`autoApprovalDecision`). Otherwise the submission is `pending` with the goal
    pre-assigned and `submissions.auto_match_reason` = `rsn_mismatch | no_profile_rsn | no_plugin_rsn`.
    The review UI (`submissions-tab.tsx`) shows "Needs review: ..." for it.
  - `metadata.accountHash` (string, `/^-?\d{1,20}$/`) stored in `submissions.plugin_account_hash`.
  - `metadata.clientEventId` (`/^[A-Za-z0-9_.:-]{1,64}$/`, else 400) stored in `submissions.client_event_id`,
    unique index `(submitted_by, client_event_id)`. A repeat returns the board payload of the first
    submission with `duplicate: true` (checked before the 423 "already approved" check; a concurrent race is
    caught via unique violation).
  - Response adds `submissionId`, `autoMatchReason`, `duplicate`.
  - Migration `drizzle/0051_submission_plugin_trust.sql` (additive, three nullable columns + unique index).
- **`POST /api/runelite/keys`** accepts `scopes` (subset of `read`/`submit`) and `expiresInDays` (1–3650),
  same as the profile action.
- **API docs** `/api/runelite/docs` bumped to 3.1.0 (codes, header, new fields).
- **UX.** `api-key-manager.tsx`: one-click "Create RuneLite key", "Custom key" dialog with shadcn
  `Select`/`Checkbox`, created-key card with next steps (Plugin Hub link, "RuneLite → Configuration →
  BingoScape → API Key"), read-only warning, honest copy feedback. Nav tab "API Keys" → "RuneLite" (URL
  unchanged: `/profile/api-keys`). `src/components/connect-runelite-callout.tsx` (neutral) replaces the red
  banner on `/profile` and is shown on the event workspace to team members without an active key
  (`hasActiveApiKey` in `src/server/api-keys.ts`).

### Plugin (`bingoscape-companion`)

- `services/BingoScapeApiService.java`: one `send()` for every call: trims the key (`ApiKeys`), refuses to
  send it unless the base URL is `https://bingoscape.org`, `https://staging.bingoscape.org` or localhost
  (`ServerTrust`) or the developer override `allowCustomServer` is on, adds `Authorization` and
  `X-BingoScape-Plugin: PluginVersion.VERSION`, maps outcomes via `ApiResponses` (401 by code, read-only
  key, 429 with Retry-After, 5xx, network, non-JSON, empty/malformed JSON). Raw responses only go to the log.
  New `verifyKey()` (POST /auth). `submitTileAutomatic` now returns `AutoSubmissionResult`
  (bingo + autoApproved/autoMatchReason/duplicate/submissionId).
- `models/ApiError` has `getCode()`, `isKeyRejected()` and `CODE_*` constants.
- `BingoScapeConfig`: "Connection" section (API Key, Server URL, Allow Custom Server with a warning dialog).
  Config key names are unchanged.
- `BingoScapePlugin.connect()`: verify key → status → load events (+ pinned bingo, invalid pin ids dropped).
  Runs on startup, on `apiKey`/`apiBaseUrl`/`allowCustomServer` change and from the panel reload button.
  Key is trimmed on change; a key without `bsn_` prefix gets a chat warning.
- `ui/ConnectionStatus` (pure): headline "Connected as {name} (RSN {rsn}) · Team {team}" or not connected /
  key not recognised / revoked / expired / server URL not trusted / unreachable; the empty-events text;
  a warning when the game account is not the profile RSN. Rendered by `BingoScapePanel.updateConnection`.
- Auto-submissions send `accountHash` (`client.getAccountHash()` as string) and
  `clientEventId = ClientEventIds.forDrop(hash, tileId, itemId, tick)`; outcome in chat via
  `AutoSubmissionMessages` (failures always shown). The premature "Tile auto-submitted" message is gone.
- Panel uses the injected `ScheduledExecutorService` (no own thread).

## Tests and results

- Web: `npm test` full run: 217 suites, 3988 tests; 1 failure (`rbac-contract-migration.test.ts` shape test,
  needed migration 0050 applied) fixed and re-run green (17/17). New files:
  `src/app/api/__tests__/runelite-connection-routes.test.ts` (/auth, /events, /keys; real keys),
  `src/app/api/__tests__/auto-submission-trust.test.ts` (gating, hash, idempotency),
  `src/lib/__tests__/rsn.test.ts`, `src/lib/__tests__/auto-submission.test.ts`,
  `src/components/__tests__/api-key-manager.test.tsx`, `src/components/__tests__/connect-runelite-callout.test.tsx`,
  plus additions in `src/lib/__tests__/api-auth.test.ts`. `npm run lint` 0 errors; `npx tsc --noEmit` clean.
- Plugin: `./gradlew build` green, 241 tests (201 before). New: `BingoScapeApiServiceTest` (17),
  `ServerTrustTest`, `ApiKeysTest`, `ConnectionStatusTest`, `ClientEventIdsTest`, `AutoSubmissionMessagesTest`.
- Environment notes: Docker was not running; `dockerd &` started it and testcontainers worked.
  `repo.runelite.net` was blocked by the network proxy; it was added to the cloud environment's allowed
  hosts so Gradle can resolve the RuneLite client. `npm run db:generate` needs a `.env`; migrations were
  generated with `DATABASE_URL=postgres://x:x@localhost/x SKIP_ENV_VALIDATION=1 npx drizzle-kit generate --name ...`.

## Deviations from the plan

- "or the event override" for auto-approval: no such event setting exists, none was added. Only the RSN
  match gates auto-approval. Events whose players use alts now get pending submissions (documented in API docs).
- MockWebServer was not added; `FakeHttp` (an OkHttp interceptor in `src/test/.../services`) plays the
  server, avoiding a new test dependency.
- `/auth` does not return the team; the plugin takes it from the selected event's `userTeam`.
- `PluginVersion.VERSION` ("1.1.0") is a hand-maintained constant; nothing derives it from the build.
- Plugin Hub URL `https://runelite.net/plugin-hub/show/bingoscape-companion` is a best guess; verify.
- Existing progression/battleship route tests now set a profile RSN and send `accountName` to keep their
  auto-approval expectations.
- A few pure helpers (ConnectionStatus) had test and implementation written in one step rather than a
  strict red run first.

## Known gaps

- On a `clientEventId` race the losing request's image file is already written (orphan file, no DB row).
- `plugin_account_hash` is stored but not compared with anything (Phase 2: `plugin_accounts`).
- Panel/plugin Swing wiring is not unit-tested (no seam); verify manually in RuneLite.
- The legacy board window and other chat errors still say what the server said for 4xx (now `error` text,
  never raw responses).
- `/events` N+1 and the in-memory rate limiter are untouched (Phase 2).

## Pointers for Phase 1

- Add `bsa_` access tokens in `checkApiKey`/`authenticateApiRequest` (`src/lib/api-auth.ts`) by prefix;
  `requireApiKey` already gives every route the right 401 codes. Add a `token_expired`-style code there.
- Plugin: `BingoScapeApiService.send()` is the single place that sets `Authorization`; add refresh-on-401
  there. `ConnectionStatus` can gain LINKING/WAITING states for the device flow; `connect()` in the plugin
  is the entry point. The manual key field already lives in the "Connection" config section ("Advanced").
- Web UI: `/profile/api-keys` page (`api-key-manager.tsx`) and `ConnectRuneLiteCallout` link targets
  should move to the new connect page.
