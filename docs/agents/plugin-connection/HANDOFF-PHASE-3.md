# Handoff: Phase 3 (legacy deprecation and measurement) — closing summary

Phase 3 is the **last phase** of the plugin connection work. Phase 4 (KC/XP tracking) was dropped (see PLAN.md).
This file is for maintainers: what each phase delivered, how to merge and roll out, what is still open, and
when legacy `bsn_` keys can be switched off.

## State of all phases

| Phase | Web PR | Plugin PR | Delivered |
|---|---|---|---|
| 0 | #277 | #21 | Key rejection codes, plugin version header, RSN-gated auto-approval, `clientEventId` idempotency, trusted-server check, friendly errors, "Connected as" panel |
| 1 | #278 | #22 | Device link (`/v1/device/code|token|refresh`), rotating `bsa_`/`bsr_` tokens, `/v1/meta`, `/v1/me`, `/v1` aliases, `/profile/runelite` |
| 2 | #283 | #23 | `plugin_accounts` (hash-gated auto-approval), image content hash + duplicate flag, `/v1/feed`, SSE `/v1/stream`, PostgreSQL rate limits, `/events` N+1 fix |
| 3 | this PR | this PR | Plugin-side unlink revokes on the server, min plugin version (advertised, enforcement flag), legacy key deprecation, metrics |

Branches: `claude/vibrant-hypatia-hivqp5[-phase1|-phase2|-phase3]` in both repos, each stacked on the previous one.

## What Phase 3 built

### Web (`bingoscape`)

- **`POST /api/runelite/v1/device/revoke`** (public, `runeliteDeviceToken` limit): body `{ refreshToken }` or an access
  token in `Authorization` (expired is fine). Revokes the owning device with `revoked_reason = 'plugin'`; answers
  `{ revoked: true|false }` (200 for unknown tokens, RFC 7009 style), 400 without a token. `revokeDeviceByToken` in
  `src/server/device-link.ts`. `/v1/meta` advertises `features.deviceRevoke`.
- **Minimum plugin version** (`src/lib/runelite-api.ts`): `runeliteVersionPolicy()` reads `RUNELITE_MIN_PLUGIN_VERSION`
  (default `1.0.0`) and `RUNELITE_ENFORCE_MIN_PLUGIN_VERSION` (`on|true|1`, default off) per request (restart, no
  rebuild). `/v1/meta` returns `minPluginVersion` and `minPluginVersionEnforced`. When enforced, `requireApiKey` and
  `/auth` answer **426** `{ error, code: 'plugin_update_required', minPluginVersion }` to a plugin whose
  `X-BingoScape-Plugin` is older; requests without the header (scripts) are served. Documented in `src/env.js`,
  `.env.example`, `docs/COOLIFY.md`.
- **Legacy key deprecation** (keys are NOT disabled): `/auth` returns `credential { kind, deprecated }`, `/v1/me`
  `credential.deprecated`. `/profile/api-keys`: one-click key removed, primary button "Link RuneLite", "API keys are
  deprecated" notice, "Create legacy key" dialog still creates keys, every key shows a "Legacy" badge.
  `/profile/runelite` shows `LegacyKeyNotice` while the user has active keys (`legacyKeyUsage` in `src/server/api-keys.ts`).
  `POST /api/runelite/keys` is unchanged.
- **Metrics**: migration `drizzle/0057_runelite_metrics.sql` (additive): table `runelite_usage_hourly` (hour, user,
  credential kind, plugin version, requests; written by `recordRuneliteUsage` on every request that passes
  `requireApiKey`, one upsert, failures only logged) and `submissions.auto_approved_at` (set by the auto-submission route).
  `getRuneliteMetrics({ since, until, eventId? })` in `src/server/runelite-metrics.ts`: linking (started/linked/denied,
  median/p90 time to link), participants (linked device / legacy key only / not connected), accounts (link status,
  RSN match), approvals (auto, reversed, manual, review reasons), duplicates, requests per user-hour (avg/p95/max, by
  credential and plugin version). Super-admin page **`/super-admin/runelite?days=7|30|90&event=<id>`** (nav "RuneLite").
- API docs `/api/runelite/docs` → 3.4.0.

### Plugin (`bingoscape-companion`)

- `BingoScapeApiService.revokeLink(onDone)`: forgets the tokens and POSTs the refresh token to `/v1/device/revoke`;
  the panel's "Unlink" uses it (falls back to "unlink on the website" when the server can't be told).
- `connect()` fetches `/v1/meta` first; `ServerMeta.requiresUpdate(PluginVersion.VERSION)` → `ConnectionStatus.updateRequired`
  ("Update required"), no key check, no events, poller stopped. A 426 / `plugin_update_required` from any call maps to the
  same state (`ApiResponses.fromHttp`, `ApiError.CODE_UPDATE_REQUIRED`). `PluginVersions.isOutdated` mirrors the server.
- Legacy key in use: `ConnectionStatus.legacyKeyWarning()` in the panel and once per session in chat.
- `PluginVersion.VERSION` = 1.4.0. README updated.

## Tests and results (Phase 3)

- Web: full `npm test`: **230 suites, 4121 tests, all passed** (`draft-discord.test.ts` passed this time). New:
  `src/server/__tests__/runelite-metrics.test.ts` (6, real routes + DB), `src/app/api/__tests__/runelite-plugin-version.test.ts` (6),
  `src/lib/__tests__/runelite-api.test.ts` (11), `src/components/super-admin/__tests__/runelite-metrics-report.test.tsx` (5);
  additions in `runelite-device-flow.test.ts` (+5 revoke), `runelite-v1-routes.test.ts`, `runelite-connection-routes.test.ts`,
  `api-key-manager.test.tsx`, `runelite-link.test.tsx`. `npx tsc --noEmit` clean; `npm run lint` 0 errors (3 warnings,
  one new `react(purity)` for `new Date()` in the super-admin server page). `next build` not run.
- Plugin: `./gradlew clean build` green, **306 tests** (296 before). New `ServerMetaTest` (3); additions in
  `DeviceLinkApiTest` (+3 revoke) and `ConnectionStatusTest` (+4).
- Docker had to be started (`dockerd &`). Migration generated with
  `DATABASE_URL=postgres://x:x@localhost/x SKIP_ENV_VALIDATION=1 npx drizzle-kit generate --name runelite_metrics`.

## Merge and rollout order

1. Merge bottom-up in each repo: **#277 → #278 → #283 → phase 3** (web) and **#21 → #22 → #23 → phase 3** (plugin).
   After each merge, retarget the next PR to `main`/`master` (GitHub does it when the merged branch is deleted).
   Every web migration is additive, so each step is safe to deploy alone.
2. Deploy the web app before releasing the plugin: the plugin only uses `/v1/*` features the server advertises and
   falls back otherwise, but the Phase 3 plugin's server-side unlink needs `/v1/device/revoke`.
3. Release the plugin (1.4.0) on the Plugin Hub; leave `RUNELITE_ENFORCE_MIN_PLUGIN_VERSION` unset.

## Legacy key cut-over criteria

Read them on `/super-admin/runelite?days=30`. Switch legacy keys off only when **all** hold for 30 days in a row:

1. **Linked share of traffic ≥ 95%**: `requests.byCredential.device / requests.total`.
2. **Few legacy-only participants**: `legacyKeyOnly ≤ 5%` of (`linkedDevice + legacyKeyOnly`) across running events.
3. **Plugin versions**: ≥ 95% of requests from plugin ≥ 1.2.0 (device link capable); requests without a version are
   understood (scripts known and told).
4. **Linking works**: links completed (`linked/started`) ≥ 80%, median time to link < 2 minutes.
5. **Trust holds**: auto-approval reversals (`autoReversed/autoApproved`) ≤ 2%.

Then: (a) set `RUNELITE_MIN_PLUGIN_VERSION=1.2.0` (advertise only) for two weeks, then
`RUNELITE_ENFORCE_MIN_PLUGIN_VERSION=on`; (b) announce a date on `/profile/api-keys`; (c) in a later release make
`checkApiKey` refuse `bsn_` keys with a new rejection code (e.g. `key_deprecated`) and remove key creation; keep the
`api_keys` table and columns for one more release (migrations add first, remove later).

## Open gaps (all phases)

- Usage telemetry costs one upsert per authenticated RuneLite request (hot row per user-hour); buffer in memory if load
  shows it. Rows are never pruned (one per user/hour/version; prune after ~90 days with a cron if needed).
- Metrics: `auto_approved_at` only exists from this release (older auto-approvals count as neither auto nor reversal);
  a reversal is "auto-approved, now not approved" (deleted submissions are not counted). Event-scoped linking counts
  only decided authorizations (pending ones have no user).
- Plugin: an update-required plugin whose poller is restarted on login may still poll (it backs off on 426). Swing
  wiring (panel buttons, `connect()`, `unlink()`) is not unit tested; verify in RuneLite.
- From earlier phases: orphan image file on a `clientEventId` race; duplicate-image check outside the insert transaction
  and no hash backfill; NOTIFY lock under load; stream team set fixed per connection; no UI to unlink a game account or
  resolve `other_user` conflicts; spent device tokens / old authorizations cleaned lazily; refresh reuse has no grace window;
  Plugin Hub URL is a best guess; `PluginVersion.VERSION` is hand-maintained; the legacy board window polls on its own.
