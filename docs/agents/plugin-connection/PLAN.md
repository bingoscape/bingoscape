# Plugin ↔ BingoScape connection: phased plan

Source: a review by four agents (data analyst, architect, developer, frontend designer) of
`bingoscape` (Next.js web app) and `bingoscape-companion` (RuneLite plugin). Each phase is built
by a fresh agent, test-first (tdd skill), and ends with a handoff file in this folder for the next agent.

## Process rules for every phase agent

1. Read this PLAN.md, then the previous phase's `HANDOFF-PHASE-<n-1>.md` (none for phase 0).
2. Work test-first (red → green → refactor) using the `mattpocock-skills:tdd` skill.
3. Branches (stacked; both repos use the same names):
   | Phase | Branch | PR base (bingoscape / companion) |
   |---|---|---|
   | 0 | `claude/vibrant-hypatia-hivqp5` | `main` / `master` |
   | 1 | `claude/vibrant-hypatia-hivqp5-phase1` | phase 0 branch |
   | 2 | `claude/vibrant-hypatia-hivqp5-phase2` | phase 1 branch |
   | 3 | `claude/vibrant-hypatia-hivqp5-phase3` | phase 2 branch |
   | 4 | ~~`claude/vibrant-hypatia-hivqp5-phase4`~~ (dropped) | - |
   Create your branch from the previous phase's branch tip. Only touch a repo if the phase needs it;
   if a phase has no changes in a repo, say so in the handoff and the next phase stacks on the last branch that exists.
4. Before pushing: web `npm run lint`, `npx tsc --noEmit`, `npm test` (relevant files at least);
   plugin `./gradlew test` (and `build`). Report honestly what passed, failed or could not run.
   Jest uses testcontainers (Docker). If Docker isn't running, try to start it (`dockerd &`), otherwise
   find another way (local PostgreSQL) and record it in the handoff.
5. Migrations: generate with `npm run db:generate`, additive only (AGENTS.md: must stay compatible
   with the previous app version).
6. Commit in small logical commits, push with `git push -u origin <branch>`, then open a PR per repo with
   `gh api repos/bingoscape/<repo>/pulls -f title=... -f head=<branch> -f base=<base> -f body=...`
   (check for a PR template first). Title prefix `[Plugin connection · Phase N]`. Body: summary, test
   evidence, link to the sibling PR in the other repo and to the previous phase's PR, and end with:

   ```
   🤖 Generated with [Claude Code](https://claude.com/claude-code)

   https://claude.ai/code/session_01RtNwWJUbu9fPbBiy7jsbue
   ```
   Commit messages end with:
   ```
   Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
   Claude-Session: https://claude.ai/code/session_01RtNwWJUbu9fPbBiy7jsbue
   ```
   Never put model names in commits, PRs or code.
7. Write `HANDOFF-PHASE-<n>.md` in this folder (commit it to the bingoscape branch): what was built,
   files, API/contract changes, test commands and results, deviations from plan, known gaps, and
   concrete pointers for the next phase. Keep it under ~150 lines.
8. Do not merge PRs. Do not force-push.

## Key findings (with file references)

- Plugin never calls `POST /api/runelite/auth` (`src/app/api/runelite/auth/route.ts`), never shows who it is connected as.
- `onConfigChanged("apiKey")` only restarts TeamDropPoller (`BingoScapePlugin.java:277-279`); events aren't refetched.
- Errors reach chat as raw `Response{...}` text (`BingoScapeApiService.java:59,204,255,316,354`); auto-submission failures are log-only.
- `validateApiKey` throws away the `ApiKeyRejection` reason (`src/lib/api-auth.ts:24,102-115`); routes return generic 401.
- **Auto-approval trusts client `itemId`** (`src/app/api/runelite/tiles/[tileId]/auto-submissions/route.ts:274-292`).
- `accountName` from the plugin is stored (`submissions.plugin_account_name`) but never compared with `users.runescapeName`; no account hash used. RSN validation rejects `-`/`_` (`src/app/actions/profile.ts:13-15`).
- `apiBaseUrl` is user-editable (`BingoScapeConfig.java:23-26`) → key-exfiltration phishing risk.
- Dedup only client-side 5s in-memory (`AutoSubmissionHandler.java:36-37,221-227`); no image hash.
- `/api/runelite/keys` POST duplicates key creation, ignores scopes/expiry.
- `/events` N+1 per-event team query; 2 feed polls every 5–10s per client; in-memory rate limiter (`src/server/rate-limit.ts`).
- No API version / plugin version header. Existing SSE infra for drafts: `src/server/draft/stream.ts`, `src/app/api/events/[id]/draft/stream/route.ts`.
- UX: `api-key-manager.tsx` key-created card has no next steps, "Copied" shown even on failure (:123-129), native select/checkbox; red destructive "No API Key" banner on `/profile` (`page.tsx:91-102`); nav tab "API Keys"; no plugin CTA on event pages. Plugin panel shows "No active events found" for every failure state.
- No tests for `/api/runelite/auth`, `/events`, `/keys`; no plugin tests for `BingoScapeApiService`.

## Phase 0 — Quick fixes and safety (no breaking changes)

Plugin (`bingoscape-companion`):
- Trim key; warn if not `bsn_` prefix. On `apiKey` change: verify via `/api/runelite/auth` and refetch events.
- `verifyKey()` in ApiService; panel header shows "Connected as {name} (RSN {rsn}) · Team {team}" and distinct states: not connected / invalid-revoked-expired key / no events / not logged in.
- Centralise request/response handling: map 401/403/429/network/non-JSON to friendly messages; never show raw responses; guard null bodies, `JsonSyntaxException`, `UUID.fromString`.
- Show auto-submission failures to the user (chat or existing overlay), not log-only.
- Config: "Connection" `@ConfigSection` for API key + base URL; warn (and don't send the key) when base URL host isn't `bingoscape.org`/`staging.bingoscape.org`/localhost — keep an explicit developer override.
- Send `X-BingoScape-Plugin: <version>` header on all calls; send `client.getAccountHash()` as `accountHash` with submissions metadata.
- Use injected `ScheduledExecutorService` instead of panel-owned executor.
- Tests: MockWebServer (or equivalent) tests for ApiService status handling and key verification.

Web (`bingoscape`):
- `validateApiKey` returns the rejection reason; 401/403 bodies include `code: key_unknown|key_revoked|key_expired|key_missing_scope`; `/auth` returns `reason`.
- Record plugin version (header) — at minimum store/log it on the api key (e.g. `lastPluginVersion`).
- Auto-submissions: accept `accountHash`; store it. Auto-approve only when the submitting RSN matches the user's `runescapeName` (normalised: case-insensitive, `_`/`-`/spaces equal) or the event override; otherwise create as `pending` with an "auto-matched" flag/reason visible in review UI.
- RSN validation: allow `-` and `_`; add a shared `normalizeRsn` helper.
- Server-side idempotency: optional `clientEventId` on auto-submissions with unique `(submitted_by, client_event_id)`; return the existing submission on repeat.
- Remove or align duplicate `/api/runelite/keys` POST with `createApiKeyForUser` (scopes/expiry).
- UX: key-created card shows next steps ("RuneLite → Configuration → BingoScape → API Key") + Plugin Hub link, honest Copy feedback, read-only warning, shadcn `Select`/`Checkbox`; one-click default key ("RuneLite"); rename nav tab "API Keys" → "RuneLite"; neutral (non-destructive) profile CTA; "Connect RuneLite" CTA on event workspace for participants.
- Tests: route tests for `/api/runelite/auth`, `/events`, `/keys`, auto-submission approval gating, idempotency, rsn normalisation.

## Phase 1 — Device pairing (OAuth 2.0 Device Authorization Grant style)

- Web: `device_authorizations` table (hashed device code, user code like `K7Q-4MX`, TTL 10 min, status, requested RSN/accountHash/plugin version, approving user). Endpoints under `/api/runelite/v1/device/code` and `/v1/device/token` (`authorization_pending`, `slow_down`, `expired_token`, `access_denied`), rate-limited.
- Tokens: short-lived access token (~1h, prefix `bsa_`) + rotating refresh token (~90d, prefix `bsr_`) with reuse detection revoking the device; per-device rows (device name, last used, plugin version). `validateApiKey` accepts legacy `bsn_` keys and new access tokens by prefix. `/v1/device/refresh`.
- Bind linked account hash/RSN on approval; offer "use this RSN on my profile".
- Web UI: `/profile/runelite` (or `/connect`) page: steps, code entry (prefill `?code=`), approval screen showing device/RSN/scopes, live "waiting… connected as" state; list linked devices with revoke; legacy keys under "Advanced".
- `/api/runelite/v1/*` namespace: alias existing routes; add `/v1/meta` (`minPluginVersion`, feature flags) and `/v1/me` (identity + events/teams, ETag).
- Plugin: "Link account" onboarding card (code, Open browser via `LinkBrowser`, waiting state), polling token endpoint per `interval`, store tokens (secret config), refresh on 401, clear legacy key after link; manual key paste stays as "Advanced".

## Phase 2 — Data quality and load

- `plugin_accounts(user_id, account_hash, last_rsn, first_seen, last_seen)`; auto-track RSN changes; flag submissions whose hash isn't linked; gate auto-approval on linked hash.
- Image content hash (SHA-256) on `images`; duplicate detection on submissions.
- Unified team feed and SSE `/api/runelite/v1/stream` (drops, completions, board-changed) reusing draft stream infra; plugin uses stream when `/v1/meta` advertises it, falls back to polling; backoff when no active event.
- Fix `/events` N+1 (batch team lookup), ETag on `/v1/me`.
- Shared rate-limit store (PostgreSQL-backed) replacing in-memory limiter for runelite routes.

## Phase 3 — Legacy deprecation and measurement

- Stop creating new `bsn_` keys from the default UI (still available under Advanced with a deprecation notice); show "legacy key in use — link with the new flow" warnings in web and plugin.
- Enforce `minPluginVersion` from `/v1/meta`: plugin shows an "update required" state; server can return `426`-style error code for too-old clients (feature-flagged, default off).
- Metrics: queryable admin/report (or SQL views) for time-to-link, % participants linked, RSN/hash match rate, auto vs manual approvals and reversals, duplicate rate, requests per user per hour (from version/usage telemetry).
- Do NOT disable legacy keys; document the cut-over criteria in the handoff.

## Phase 4 — Automatic KC / XP (and collection log) tile tracking

**Dropped — not planned.** Phase 3 is the final phase of this work; the text below is kept for reference only.

- Goal: tiles that aren't drops (kill count, XP gained, collection log slots) progress automatically from plugin data instead of screenshots.
- Plugin: capture KC from chat messages (boss/raid "Your X kill count is: N"), XP from `StatChanged`, collection-log unlock chat messages, and pets/clue/raid completions; send them as typed progress events (with `clientEventId`, accountHash, RSN) to a new `/api/runelite/v1/progress` endpoint; batch and debounce; respect the linked account.
- Web: model goal types for KC / XP / collection log in the tile requirement schema (check existing `team_goal_progress` and goal structures first); store a per-participant baseline at event start (from the first plugin report and/or `player_metadata.wom_player_data` from WiseOldMan); compute progress as delta from baseline; attribute to team; idempotent on `clientEventId`.
- Trust: only count progress from linked account hashes; cross-check against WiseOldMan where available and flag large divergences for review instead of auto-completing.
- UI: show automatic progress on the board/tile (source "RuneLite"), with manager override; plugin panel shows the tracked goals and current progress.
- Tests: chat-message parsers (plugin), baseline/delta computation, attribution, idempotency and trust gating (web).
