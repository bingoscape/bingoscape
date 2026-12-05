import "server-only"

import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm"

import {
  ACCESS_TOKEN_TTL_SECONDS,
  DEVICE_CODE_TTL_SECONDS,
  DEVICE_POLL_INTERVAL_SECONDS,
  DEVICE_SLOW_DOWN_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  generateAccessToken,
  generateDeviceCode,
  generateRefreshToken,
  generateUserCode,
  hashSecret,
  normalizeUserCode,
} from "@/lib/device-link"
import { hasApiKeyScope, type ApiKeyScope } from "@/lib/api-key"
import type { ApiKeyCheck } from "@/lib/api-auth"
import { logger } from "@/lib/logger"
import { isValidRsn } from "@/lib/rsn"
import { db } from "@/server/db"
import { recordPluginAccount } from "@/server/plugin-accounts"
import { checkRateLimit } from "@/server/rate-limit"
import {
  deviceAuthorizations,
  deviceTokens,
  pluginDevices,
  users,
} from "@/server/db/schema"

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * The database side of the RuneLite device link flow: pending authorizations,
 * linked devices and their rotating tokens. Routes in
 * `src/app/api/runelite/v1/device/*` and the link page call this.
 */

export interface DeviceCodeRequest {
  deviceName?: string | null
  rsn?: string | null
  accountHash?: string | null
  pluginVersion?: string | null
}

export interface StartedDeviceAuthorization {
  deviceCode: string
  userCode: string
  expiresIn: number
  interval: number
}

const UNIQUE_VIOLATION = "23505"

function isUniqueViolation(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } })?.cause
  return (
    (error as { code?: string })?.code === UNIQUE_VIOLATION ||
    cause?.code === UNIQUE_VIOLATION
  )
}

/** Starts a link: a secret device code for the plugin and a user code to type. */
export async function startDeviceAuthorization(
  request: DeviceCodeRequest,
  now: Date = new Date()
): Promise<StartedDeviceAuthorization> {
  // Old rows only matter for a while after they expired (the plugin's last poll).
  await db
    .delete(deviceAuthorizations)
    .where(
      and(
        lt(
          deviceAuthorizations.expiresAt,
          new Date(now.getTime() - 24 * 60 * 60 * 1000)
        )
      )
    )

  for (let attempt = 0; ; attempt++) {
    const deviceCode = generateDeviceCode()
    const userCode = generateUserCode()
    try {
      await db.insert(deviceAuthorizations).values({
        deviceCodeHash: hashSecret(deviceCode),
        userCode,
        expiresAt: new Date(now.getTime() + DEVICE_CODE_TTL_SECONDS * 1000),
        intervalSeconds: DEVICE_POLL_INTERVAL_SECONDS,
        deviceName: request.deviceName ?? null,
        requestedRsn: request.rsn ?? null,
        requestedAccountHash: request.accountHash ?? null,
        pluginVersion: request.pluginVersion ?? null,
      })
      return {
        deviceCode,
        userCode,
        expiresIn: DEVICE_CODE_TTL_SECONDS,
        interval: DEVICE_POLL_INTERVAL_SECONDS,
      }
    } catch (error) {
      // A user code collision; try another one a few times.
      if (!isUniqueViolation(error) || attempt >= 4) throw error
    }
  }
}

/** RFC 8628 error codes the token endpoint answers with. */
export type DeviceTokenError =
  | "authorization_pending"
  | "slow_down"
  | "expired_token"
  | "access_denied"
  | "invalid_grant"

export type DeviceTokenResult =
  | { ok: true; tokens: IssuedTokens }
  | { ok: false; error: DeviceTokenError; interval?: number }

export interface IssuedTokens {
  accessToken: string
  refreshToken: string
  expiresIn: number
  refreshExpiresIn: number
  deviceId: string
  userId: string
}

/**
 * One poll of the plugin. Pending links answer `authorization_pending`
 * (or `slow_down` when polled faster than the interval, which then grows);
 * an approved link answers tokens once and is consumed.
 */
export async function pollDeviceToken(
  deviceCode: string,
  now: Date = new Date()
): Promise<DeviceTokenResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(deviceAuthorizations)
      .where(eq(deviceAuthorizations.deviceCodeHash, hashSecret(deviceCode)))
      .for("update")
      .limit(1)
    if (!row || row.status === "consumed") {
      return { ok: false, error: "invalid_grant" } as const
    }
    if (row.status === "denied")
      return { ok: false, error: "access_denied" } as const
    if (row.status === "pending" && row.expiresAt <= now) {
      return { ok: false, error: "expired_token" } as const
    }

    if (row.status === "pending") {
      const tooFast =
        row.lastPolledAt &&
        now.getTime() - row.lastPolledAt.getTime() <
          row.intervalSeconds * 1000 - 500
      const interval = tooFast
        ? row.intervalSeconds + DEVICE_SLOW_DOWN_SECONDS
        : row.intervalSeconds
      await tx
        .update(deviceAuthorizations)
        .set({ lastPolledAt: now, intervalSeconds: interval })
        .where(eq(deviceAuthorizations.id, row.id))
      return tooFast
        ? ({ ok: false, error: "slow_down", interval } as const)
        : ({ ok: false, error: "authorization_pending" } as const)
    }

    // approved
    if (!row.deviceId || !row.userId) {
      return { ok: false, error: "invalid_grant" } as const
    }
    await tx
      .update(deviceAuthorizations)
      .set({ status: "consumed", lastPolledAt: now })
      .where(eq(deviceAuthorizations.id, row.id))
    const tokens = await issueTokens(tx, row.deviceId, now)
    return {
      ok: true,
      tokens: { ...tokens, deviceId: row.deviceId, userId: row.userId },
    } as const
  })
}

/** A fresh access + refresh token pair for a device; only the hashes are stored. */
async function issueTokens(tx: Tx, deviceId: string, now: Date) {
  const accessToken = generateAccessToken()
  const refreshToken = generateRefreshToken()
  await tx.insert(deviceTokens).values([
    {
      deviceId,
      kind: "access",
      tokenHash: hashSecret(accessToken),
      expiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000),
    },
    {
      deviceId,
      kind: "refresh",
      tokenHash: hashSecret(refreshToken),
      expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000),
    },
  ])
  return {
    accessToken,
    refreshToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    refreshExpiresIn: REFRESH_TOKEN_TTL_SECONDS,
  }
}

/** What the approval screen shows about a pending link. */
export interface PendingDeviceLink {
  userCode: string
  deviceName: string | null
  rsn: string | null
  accountHash: string | null
  pluginVersion: string | null
  expiresAt: Date
}

function toPendingDeviceLink(
  row: typeof deviceAuthorizations.$inferSelect
): PendingDeviceLink {
  return {
    userCode: row.userCode,
    deviceName: row.deviceName,
    rsn: row.requestedRsn,
    accountHash: row.requestedAccountHash,
    pluginVersion: row.pluginVersion,
    expiresAt: row.expiresAt,
  }
}

/**
 * A link code as the link page shows it to `userId`: `pending` (the approval
 * screen), or the outcome of the user's own decision: `approved` (waiting for
 * the plugin), `connected` (the plugin picked up its tokens) or `denied`.
 */
export interface DeviceLinkForUser extends PendingDeviceLink {
  state: "pending" | "approved" | "connected" | "denied"
}

/**
 * The link with this user code as `userId` may see it, or null (not found)
 * for codes that are unknown, expired or decided by another user.
 */
export async function findDeviceLinkForUser(
  userId: string,
  userCodeInput: string,
  now: Date = new Date()
): Promise<DeviceLinkForUser | null> {
  const userCode = normalizeUserCode(userCodeInput)
  if (!userCode) return null
  const [row] = await db
    .select()
    .from(deviceAuthorizations)
    .where(eq(deviceAuthorizations.userCode, userCode))
    .limit(1)
  if (!row) return null
  const link = toPendingDeviceLink(row)
  if (row.status === "pending") {
    return row.expiresAt <= now ? null : { ...link, state: "pending" }
  }
  if (row.userId !== userId) return null
  if (row.status === "consumed") return { ...link, state: "connected" }
  if (row.expiresAt <= now) return null
  return { ...link, state: row.status }
}

/**
 * The link for the link page (`findDeviceLinkForUser`), rate limited per user
 * (`runeliteLinkCode`) so a signed-in user cannot walk the code space and see
 * other people's pending devices.
 */
export async function lookupDeviceLinkForUser(
  userId: string,
  userCodeInput: string
): Promise<DeviceLinkForUser | null | "rate_limited"> {
  const limited = await checkRateLimit("runeliteLinkCode", `user:${userId}`)
  if (!limited.allowed) return "rate_limited"
  return findDeviceLinkForUser(userId, userCodeInput)
}

export type DeviceLinkDecision =
  | { ok: true; deviceId: string | null }
  | { ok: false; reason: "not_found" }

/**
 * Approves (creating the device, bound to the RSN and account hash the
 * plugin reported) or denies a pending link. `useRsn` also puts the plugin's
 * RSN on the user's profile.
 */
export async function decideDeviceLink(
  userId: string,
  userCodeInput: string,
  decision: { approve: boolean; useRsn?: boolean },
  now: Date = new Date()
): Promise<DeviceLinkDecision> {
  const userCode = normalizeUserCode(userCodeInput)
  if (!userCode) return { ok: false, reason: "not_found" }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(deviceAuthorizations)
      .where(eq(deviceAuthorizations.userCode, userCode))
      .for("update")
      .limit(1)
    if (!row || row.status !== "pending" || row.expiresAt <= now) {
      return { ok: false, reason: "not_found" } as const
    }
    if (!decision.approve) {
      await tx
        .update(deviceAuthorizations)
        .set({ status: "denied", userId, decidedAt: now })
        .where(eq(deviceAuthorizations.id, row.id))
      return { ok: true, deviceId: null } as const
    }

    const [device] = await tx
      .insert(pluginDevices)
      .values({
        userId,
        name: row.deviceName ?? "RuneLite",
        rsn: row.requestedRsn,
        accountHash: row.requestedAccountHash,
        lastPluginVersion: row.pluginVersion,
      })
      .returning({ id: pluginDevices.id })
    if (!device) throw new Error("plugin_devices insert returned no row")
    await tx
      .update(deviceAuthorizations)
      .set({ status: "approved", userId, deviceId: device.id, decidedAt: now })
      .where(eq(deviceAuthorizations.id, row.id))
    if (row.requestedAccountHash) {
      // The user vouches for the game account the plugin reported. In a
      // savepoint: losing a race for the account must not undo the link.
      try {
        await tx.transaction((sp) =>
          recordPluginAccount(
            {
              userId,
              accountHash: row.requestedAccountHash,
              rsn: row.requestedRsn,
              linkReason: "link_approval",
              now,
            },
            sp
          )
        )
      } catch (error) {
        logger.warn({ error }, "Could not link the reported game account")
      }
    }
    if (decision.useRsn && row.requestedRsn && isValidRsn(row.requestedRsn)) {
      await tx
        .update(users)
        .set({ runescapeName: row.requestedRsn })
        .where(eq(users.id, userId))
    }
    return { ok: true, deviceId: device.id } as const
  })
}

/**
 * Rotates a refresh token: the presented one is spent and a new pair is
 * issued. A spent token presented again means it was copied, so the device
 * is revoked (every token of it stops working).
 */
export async function refreshDeviceTokens(
  refreshToken: string,
  now: Date = new Date()
): Promise<DeviceTokenResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        tokenId: deviceTokens.id,
        usedAt: deviceTokens.usedAt,
        expiresAt: deviceTokens.expiresAt,
        deviceId: pluginDevices.id,
        userId: pluginDevices.userId,
        revokedAt: pluginDevices.revokedAt,
      })
      .from(deviceTokens)
      .innerJoin(pluginDevices, eq(pluginDevices.id, deviceTokens.deviceId))
      .where(
        and(
          eq(deviceTokens.tokenHash, hashSecret(refreshToken)),
          eq(deviceTokens.kind, "refresh")
        )
      )
      .for("update")
      .limit(1)
    if (!row || row.revokedAt || row.expiresAt <= now) {
      return { ok: false, error: "invalid_grant" } as const
    }
    if (row.usedAt) {
      await tx
        .update(pluginDevices)
        .set({ revokedAt: now, revokedReason: "refresh_reuse" })
        .where(eq(pluginDevices.id, row.deviceId))
      return { ok: false, error: "invalid_grant" } as const
    }

    await tx
      .update(deviceTokens)
      .set({ usedAt: now })
      .where(eq(deviceTokens.id, row.tokenId))
    // Expired access tokens are of no use any more.
    await tx
      .delete(deviceTokens)
      .where(
        and(
          eq(deviceTokens.deviceId, row.deviceId),
          eq(deviceTokens.kind, "access"),
          lt(deviceTokens.expiresAt, now)
        )
      )
    const tokens = await issueTokens(tx, row.deviceId, now)
    return {
      ok: true,
      tokens: { ...tokens, deviceId: row.deviceId, userId: row.userId },
    } as const
  })
}

/** `plugin_devices.last_used_at` is written at most this often per device. */
const DEVICE_LAST_USED_THROTTLE_MS = 60_000

/**
 * Checks a device access token (`bsa_`): unknown, revoked device, expired
 * token (`token_expired`, the plugin refreshes) or missing scope. Stamps the
 * device's last use (throttled) and plugin version.
 */
export async function checkAccessToken(
  token: string,
  options: {
    scope?: ApiKeyScope
    now?: Date
    pluginVersion?: string | null
  } = {}
): Promise<ApiKeyCheck> {
  const now = options.now ?? new Date()
  const [row] = await db
    .select({
      expiresAt: deviceTokens.expiresAt,
      deviceId: pluginDevices.id,
      userId: pluginDevices.userId,
      name: pluginDevices.name,
      scopes: pluginDevices.scopes,
      revokedAt: pluginDevices.revokedAt,
      lastUsedAt: pluginDevices.lastUsedAt,
      lastPluginVersion: pluginDevices.lastPluginVersion,
    })
    .from(deviceTokens)
    .innerJoin(pluginDevices, eq(pluginDevices.id, deviceTokens.deviceId))
    .where(
      and(
        eq(deviceTokens.tokenHash, hashSecret(token)),
        eq(deviceTokens.kind, "access")
      )
    )
    .limit(1)

  if (!row) return { ok: false, reason: "unknown" }
  if (row.revokedAt) return { ok: false, reason: "revoked" }
  if (row.expiresAt <= now) return { ok: false, reason: "token_expired" }
  if (options.scope && !hasApiKeyScope(row.scopes, options.scope)) {
    return { ok: false, reason: "scope" }
  }

  const cutoff = new Date(now.getTime() - DEVICE_LAST_USED_THROTTLE_MS)
  const pluginVersion = options.pluginVersion ?? null
  if (pluginVersion && pluginVersion !== row.lastPluginVersion) {
    await db
      .update(pluginDevices)
      .set({ lastUsedAt: now, lastPluginVersion: pluginVersion })
      .where(
        and(
          eq(pluginDevices.id, row.deviceId),
          sql`${pluginDevices.lastPluginVersion} IS DISTINCT FROM ${pluginVersion}`
        )
      )
  } else if (!row.lastUsedAt || row.lastUsedAt < cutoff) {
    await db
      .update(pluginDevices)
      .set({ lastUsedAt: now })
      .where(
        and(
          eq(pluginDevices.id, row.deviceId),
          or(
            isNull(pluginDevices.lastUsedAt),
            lt(pluginDevices.lastUsedAt, cutoff)
          )
        )
      )
  }

  return {
    ok: true,
    key: {
      keyId: row.deviceId,
      userId: row.userId,
      name: row.name,
      scopes: row.scopes,
      kind: "device",
    },
  }
}

export type DeviceLinkStatus =
  | "pending"
  | "approved"
  | "connected"
  | "denied"
  | "expired"
  | "not_found"

/**
 * Where a link stands, for the page that approved it: `approved` waits for the
 * plugin to pick up its tokens, `connected` means it did. A link decided by
 * another user reads as `not_found`.
 */
export async function deviceLinkStatusFor(
  userId: string,
  userCodeInput: string,
  now: Date = new Date()
): Promise<DeviceLinkStatus> {
  const userCode = normalizeUserCode(userCodeInput)
  if (!userCode) return "not_found"
  const [row] = await db
    .select({
      status: deviceAuthorizations.status,
      userId: deviceAuthorizations.userId,
      expiresAt: deviceAuthorizations.expiresAt,
    })
    .from(deviceAuthorizations)
    .where(eq(deviceAuthorizations.userCode, userCode))
    .limit(1)
  if (!row) return "not_found"
  if (row.status === "pending") {
    return row.expiresAt <= now ? "expired" : "pending"
  }
  if (row.userId !== userId) return "not_found"
  if (row.status === "consumed") return "connected"
  if (row.status === "approved" && row.expiresAt <= now) return "expired"
  return row.status
}

export interface LinkedDevice {
  id: string
  name: string
  rsn: string | null
  lastPluginVersion: string | null
  lastUsedAt: Date | null
  createdAt: Date
  revokedAt: Date | null
}

/** The user's linked devices, newest first, revoked ones included. */
export async function listDevicesForUser(
  userId: string
): Promise<LinkedDevice[]> {
  return db
    .select({
      id: pluginDevices.id,
      name: pluginDevices.name,
      rsn: pluginDevices.rsn,
      lastPluginVersion: pluginDevices.lastPluginVersion,
      lastUsedAt: pluginDevices.lastUsedAt,
      createdAt: pluginDevices.createdAt,
      revokedAt: pluginDevices.revokedAt,
    })
    .from(pluginDevices)
    .where(eq(pluginDevices.userId, userId))
    .orderBy(desc(pluginDevices.createdAt))
}

/** Revokes one of the user's devices. False when it is not theirs. */
export async function revokeDeviceForUser(
  userId: string,
  deviceId: string,
  now: Date = new Date()
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: pluginDevices.id, revokedAt: pluginDevices.revokedAt })
      .from(pluginDevices)
      .where(
        and(eq(pluginDevices.id, deviceId), eq(pluginDevices.userId, userId))
      )
      .for("update")
      .limit(1)
    if (!row) return false
    if (!row.revokedAt) {
      await tx
        .update(pluginDevices)
        .set({ revokedAt: now, revokedReason: "user" })
        .where(eq(pluginDevices.id, deviceId))
    }
    return true
  })
}

/**
 * Ends a device's link from the plugin ("Unlink"): the device that owns the
 * refresh token or access token (spent, expired or current) is revoked with
 * reason `plugin`. Returns false when no device holds the token.
 */
export async function revokeDeviceByToken(
  token: string,
  now: Date = new Date()
): Promise<boolean> {
  const [row] = await db
    .select({
      deviceId: deviceTokens.deviceId,
      revokedAt: pluginDevices.revokedAt,
    })
    .from(deviceTokens)
    .innerJoin(pluginDevices, eq(pluginDevices.id, deviceTokens.deviceId))
    .where(eq(deviceTokens.tokenHash, hashSecret(token)))
    .limit(1)
  if (!row) return false
  if (!row.revokedAt) {
    await db
      .update(pluginDevices)
      .set({ revokedAt: now, revokedReason: "plugin" })
      .where(
        and(eq(pluginDevices.id, row.deviceId), isNull(pluginDevices.revokedAt))
      )
  }
  return true
}
