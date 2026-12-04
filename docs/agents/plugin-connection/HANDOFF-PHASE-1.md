# Handoff: Phase 1 (device pairing, rotating tokens, /v1)

Branch `claude/vibrant-hypatia-hivqp5-phase1` in both repos, stacked on the phase 0 branch
(`claude/vibrant-hypatia-hivqp5`). Phase 2 branches from this tip: `claude/vibrant-hypatia-hivqp5-phase2`.

## What was built

### Web (`bingoscape`)

- **Tables** (migration `drizzle/0052_runelite_device_link.sql`, additive): `plugin_devices` (user, name, rsn,
  account_hash, scopes, last_plugin_version, last_used_at, revoked_at, revoked_reason `user|refresh_reuse`),
  `device_tokens` (device, kind `access|refresh`, token_hash unique, expires_at, used_at), `device_authorizations`
  (device_code_hash unique, user_code unique `K7Q-4MX`, status `pending|approved|denied|consumed`, expires_at,
  interval_seconds, last_polled_at, requested rsn/hash/plugin version, approving user, device).
- **Pure helpers** `src/lib/device-link.ts`: TTLs (code 600 s, poll 5 s, slow_down +5 s, access 1 h, refresh 90 d),
  `bsa_`/`bsr_` prefixes, `generateUserCode` (no 0/O/1/I), `normalizeUserCode`, `hashSecret` (= SHA-256 like keys).
- **DB module** `src/server/device-link.ts` (the seam for everything below): `startDeviceAuthorization`,
  `pollDeviceToken`, `findPendingDeviceLink`, `decideDeviceLink` (approve creates the device bound to the
  plugin's RSN/hash; `useRsn` writes the RSN to the profile), `refreshDeviceTokens` (rotation; a spent refresh
  token presented again revokes the device), `checkAccessToken`, `deviceLinkStatusFor`, `listDevicesForUser`,
  `revokeDeviceForUser`. `src/server/device-link-response.ts` renders token answers.
- **Auth.** `checkApiKey` (`src/lib/api-auth.ts`) dispatches `bsa_` to `checkAccessToken`; new rejection
  `token_expired` (401, code `token_expired`). A revoked device answers `key_revoked`, unknown `key_unknown`.
  `AuthenticatedApiKey.kind` is `api_key | device`; `requireApiKey` now returns `{ userId, key }`.
  `hasActiveApiKey` also counts an unrevoked device (hides the Connect RuneLite callout).
- **Routes** (all registered in `src/server/authz/registry.ts`):
  - `POST /api/runelite/v1/device/code` (public, `runeliteDeviceCode` 10/min/IP): body `deviceName?, rsn?,
    accountHash?`, header `X-BingoScape-Plugin`; answers `deviceCode, userCode, verificationUri
    (<NEXTAUTH_URL>/link), verificationUriComplete (?code=), expiresIn, interval`.
  - `POST /v1/device/token` (`runeliteDeviceToken` 60/min/IP): 400 `{ error }` = `authorization_pending |
    slow_down (+interval) | expired_token | access_denied | invalid_grant`; 200 once: `tokenType, accessToken,
    refreshToken, expiresIn, refreshExpiresIn, user{id,name,runescapeName}, device{id,name}`.
  - `POST /v1/device/refresh`: same 200 shape; 400 `invalid_grant` = link again.
  - `GET /v1/meta` (public): `{ apiVersion: 1, minPluginVersion: "1.0.0", features: { deviceLink: true,
    stream: false } }` from `src/lib/runelite-api.ts`.
  - `GET /v1/me`: `{ user, credential{kind,id,name}, events[{id,title,startDate,endDate,locked,role,team}] }`,
    ETag + 304 (two queries, no N+1).
  - `/v1` aliases (re-exports) of `auth, events, bingos/[bingoId], team-drops, team-tile-completions,
    tiles/[tileId]/submissions, tiles/[tileId]/auto-submissions`. `/keys` and `/docs` are not aliased.
- **Actions** `src/app/actions/runelite-link.ts`: `approveDeviceLink`, `denyDeviceLink`, `deviceLinkStatus`
  (polled by the page), `revokeDevice`. Plain `{ success, error? }` results.
- **UI.** `/profile/runelite` (`src/app/profile/runelite/page.tsx`): steps, `DeviceCodeForm` (GET form,
  prefilled from `?code=`), `DeviceLinkApproval` (device, game account, plugin version, what it may do, "Use
  {rsn} as my RSN" checkbox, Approve/Deny, then "Waiting for RuneLite…" → "RuneLite is connected"),
  `LinkedDevicesList` (unlink with confirm), "Advanced" link to the legacy `/profile/api-keys`. `/link` redirects
  there keeping `code` (sign-in keeps the query, `src/proxy.ts`). Nav tab "RuneLite" and
  `ConnectRuneLiteCallout` point to `/profile/runelite`. Components in `src/components/runelite-link.tsx`.
- API docs `/api/runelite/docs` → 3.2.0.

### Plugin (`bingoscape-companion`)

- Config: hidden secret `accessToken`, `refreshToken`; `apiKey` renamed in the UI to "API Key (advanced)".
- `BingoScapeApiService`: `requestDeviceCode`, `pollDeviceToken` (stores tokens, clears the legacy key),
  `isLinked`, `hasCredential`, `unlink`. `send()` uses the access token when linked; on 401 `token_expired` it
  refreshes once (single-flight: concurrent requests wait for one refresh, or retry at once if the token already
  changed) and retries; refused refresh or a revoked/unknown device clears the tokens and fails with
  `ApiError.CODE_LINK_ENDED`. `verifyKey` uses `GET /v1/me` when linked, `/auth` otherwise. Device endpoints
  still go through the `ServerTrust` check.
- `DeviceLinkFlow` (pure, injected `Scheduler`): code → listener → polls per `interval`, slow_down, network
  errors keep polling, LINKED/EXPIRED/DENIED/FAILED end it; `cancel()` and restarting drop the older link.
- `ConnectionStatus`: `LINKING` state (`linking(code)`, "Link code K7Q-4MX"), `connected(user, linked)`,
  `canLink()`, `canUnlink()`, "Link ended" headline.
- Panel: "Link account" / "Open browser" + "Cancel" / "Unlink" buttons under the status. Plugin
  `startLink()` sends `deviceName = "RuneLite on <os.name>"`, the logged-in RSN and account hash, opens the
  verification page with `LinkBrowser`. Pasting an API key while linked drops the link. `TeamDropPoller`
  runs for linked accounts. `PluginVersion.VERSION` = 1.2.0. README updated.

## Tests and results

- Web: `npm test` full run 220 suites, 4026 tests, all green (after fixing the registry entries and one
  `requireApiKey` expectation found by the first full run). New: `src/app/api/__tests__/runelite-device-flow.test.ts`
  (24: code, polling etiquette, approve/deny/RSN, token use, expiry, rotation + reuse, status, list/revoke,
  hasActiveApiKey), `src/app/api/__tests__/runelite-v1-routes.test.ts` (6), `src/components/__tests__/runelite-link.test.tsx`
  (8). `npx tsc --noEmit` clean; `npm run lint` 0 errors.
- Plugin: `./gradlew clean build` green, 268 tests (241 before). New: `DeviceLinkApiTest` (14),
  `DeviceLinkFlowTest` (9), 4 in `ConnectionStatusTest`, 1 in `TeamDropPollerTest`. `FakeHttp` gained
  per-path `enqueue` and a `responder` function.
- Docker was already running; migrations generated with
  `DATABASE_URL=postgres://x:x@localhost/x SKIP_ENV_VALIDATION=1 npx drizzle-kit generate --name ...`.

## Deviations from the plan

- Seams were chosen by the agent (no user to confirm): route handlers + server actions against the real DB,
  the React components, `BingoScapeApiService` via `FakeHttp`, `DeviceLinkFlow`, `ConnectionStatus`.
- Plugin "store tokens (secret config)": hidden `secret` config items, not a separate store.
- "Clear legacy key after link": done on the token answer (the `apiKey` config change then reconnects).
- Plugin does not call `/v1/meta` yet and still uses the unversioned routes except `/v1/me` and `/v1/device/*`.
- Reuse detection is strict: a lost refresh response followed by a retry with the old token revokes the
  device (user must link again). No grace window.
- A few plugin implementations were written right after their tests without a separate red run (the red was
  a compile failure).

## Known gaps

- No server endpoint to revoke a device from the plugin; "Unlink" in the panel is local only (the message tells
  the user to unlink on the website). Phase 2/3 could add `POST /v1/device/revoke`.
- `findPendingDeviceLink` on `/profile/runelite?code=` and `approveDeviceLink` are not rate limited (signed-in
  users only; codes live 10 min). A guessing user could see a pending device's RSN or link someone's plugin to
  their own account.
- Expired/consumed `device_authorizations` are deleted lazily (older than a day, on the next code request);
  spent `device_tokens` refresh rows are kept until their expiry; no cron cleanup.
- `pluginDevices.accountHash`/`rsn` are stored but not used for auto-approval (Phase 2 `plugin_accounts`).
- Swing wiring (panel buttons, `startLink`, `LinkBrowser`) is not unit tested; verify in RuneLite.
- `minPluginVersion` is a constant, not enforced (Phase 3).

## Pointers for Phase 2

- `plugin_accounts`: bind on `decideDeviceLink` (it already has the requested RSN/hash) and on auto-submissions
  (`submissions.plugin_account_hash`). `checkAccessToken` returns `kind: "device"` and the device id as `keyId`.
- `/v1/me` already batches the team lookup; reuse that pattern to fix the `/events` N+1. ETag helpers:
  `src/lib/etag.ts`.
- Advertise the stream with `RUNELITE_FEATURES.stream` in `src/lib/runelite-api.ts`; the plugin needs a
  `/v1/meta` call first (none yet).
- Rate limits: new policies `runeliteDeviceCode`, `runeliteDeviceToken` in `src/lib/rate-limit-policies.ts`
  use the same in-memory store you are replacing.
- Plugin: all requests go through `BingoScapeApiService.send()/execute()`; add the stream client next to it so
  it gets the credential and refresh handling (`afterRefresh`).
