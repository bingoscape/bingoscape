import { and, eq, isNull, lt, or, sql } from "drizzle-orm"
import { NextResponse } from "next/server"

import { logger } from "@/lib/logger"
import {
  apiKeyStatus,
  hasApiKeyScope,
  hashApiKey,
  type ApiKeyScope,
} from "@/lib/api-key"
import { isAccessToken } from "@/lib/device-link"
import {
  isPluginVersionOutdated,
  runeliteVersionPolicy,
} from "@/lib/runelite-api"
import { db } from "@/server/db"
import { apiKeys } from "@/server/db/schema"
import { checkAccessToken } from "@/server/device-link"
import { recordRuneliteUsage } from "@/server/runelite-usage"

/** `apiKeys.lastUsed` is written at most this often per key. */
export const LAST_USED_THROTTLE_MS = 60_000

export interface AuthenticatedApiKey {
  /** The API key id, or the device id for a device access token. */
  keyId: string
  userId: string
  name: string
  scopes: string[]
  /** A legacy `bsn_` API key or a linked device's `bsa_` access token. */
  kind: "api_key" | "device"
}

/**
 * Why a key was refused. `token_expired` is an access token past its hour:
 * the plugin refreshes it and retries.
 */
export type ApiKeyRejection =
  | "unknown"
  | "revoked"
  | "expired"
  | "scope"
  | "token_expired"

/** Why a request was refused: a key rejection, or no key at all. */
export type ApiRequestRejection = ApiKeyRejection | "missing"

/** The `code` the plugin reads from a refused request's JSON body. */
export const API_KEY_REJECTION_CODES = {
  missing: "key_missing",
  unknown: "key_unknown",
  revoked: "key_revoked",
  expired: "key_expired",
  scope: "key_missing_scope",
  token_expired: "token_expired",
} as const satisfies Record<ApiRequestRejection, string>

const API_KEY_REJECTION_MESSAGES: Record<ApiRequestRejection, string> = {
  missing: "No API key was sent",
  unknown: "This API key does not exist",
  revoked: "This API key has been revoked",
  expired: "This API key has expired",
  scope: "This API key is not allowed to do this (read-only key)",
  token_expired: "The access token has expired; refresh it",
}

/** Header the RuneLite plugin sends with its version. */
export const PLUGIN_VERSION_HEADER = "X-BingoScape-Plugin"
const MAX_PLUGIN_VERSION_LENGTH = 32

export type ApiKeyCheck =
  | { ok: true; key: AuthenticatedApiKey }
  | { ok: false; reason: ApiKeyRejection }

const KEY_COLUMNS = {
  id: apiKeys.id,
  userId: apiKeys.userId,
  name: apiKeys.name,
  scopes: apiKeys.scopes,
  lastUsed: apiKeys.lastUsed,
  lastPluginVersion: apiKeys.lastPluginVersion,
  revokedAt: apiKeys.revokedAt,
  expiresAt: apiKeys.expiresAt,
} as const

/**
 * Checks a plaintext API key, or a device access token (`bsa_`, see
 * `checkAccessToken`). A key is looked up by its SHA-256 hash (the plaintext is
 * never stored), then revocation, expiry and the required scope are checked.
 * `lastUsed` is stamped at most once per throttle window; a changed
 * `pluginVersion` is recorded right away.
 */
export async function checkApiKey(
  plaintext: string,
  options: {
    scope?: ApiKeyScope
    now?: Date
    pluginVersion?: string | null
  } = {}
): Promise<ApiKeyCheck> {
  if (isAccessToken(plaintext)) return checkAccessToken(plaintext, options)
  const now = options.now ?? new Date()

  const [row] = await db
    .select(KEY_COLUMNS)
    .from(apiKeys)
    .where(eq(apiKeys.keyHash, hashApiKey(plaintext)))
    .limit(1)

  if (!row) return { ok: false, reason: "unknown" }

  const status = apiKeyStatus(row, now)
  if (status !== "active") return { ok: false, reason: status }
  if (options.scope && !hasApiKeyScope(row.scopes, options.scope)) {
    return { ok: false, reason: "scope" }
  }

  const cutoff = new Date(now.getTime() - LAST_USED_THROTTLE_MS)
  const pluginVersion = options.pluginVersion ?? null
  if (pluginVersion && pluginVersion !== row.lastPluginVersion) {
    await db
      .update(apiKeys)
      .set({ lastUsed: now, lastPluginVersion: pluginVersion })
      .where(
        and(
          eq(apiKeys.id, row.id),
          sql`${apiKeys.lastPluginVersion} IS DISTINCT FROM ${pluginVersion}`
        )
      )
  } else if (!row.lastUsed || row.lastUsed < cutoff) {
    // The guard in the WHERE keeps concurrent instances from all writing in
    // the same window.
    await db
      .update(apiKeys)
      .set({ lastUsed: now })
      .where(
        and(
          eq(apiKeys.id, row.id),
          or(isNull(apiKeys.lastUsed), lt(apiKeys.lastUsed, cutoff))
        )
      )
  }

  return {
    ok: true,
    key: {
      keyId: row.id,
      userId: row.userId,
      name: row.name,
      scopes: row.scopes,
      kind: "api_key",
    },
  }
}

/** The plaintext key of a `Authorization: Bearer <key>` header, or null. */
export function bearerKey(req: Request): string | null {
  const match = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/)
  return match ? match[1]! : null
}

/** The plugin version a request announces, or null when absent or implausible. */
export function pluginVersionOf(req: Request): string | null {
  const value = req.headers.get(PLUGIN_VERSION_HEADER)?.trim()
  if (!value || value.length > MAX_PLUGIN_VERSION_LENGTH) return null
  return value
}

export type ApiRequestCheck =
  | { ok: true; key: AuthenticatedApiKey }
  | { ok: false; reason: ApiRequestRejection }

/**
 * Checks the API key of a request (`Authorization: Bearer <key>`) and records
 * the plugin version it announces. Without `scope` the `read` scope is required.
 */
export async function authenticateApiRequest(
  req: Request,
  scope: ApiKeyScope = "read"
): Promise<ApiRequestCheck> {
  const apiKey = bearerKey(req)
  if (!apiKey) return { ok: false, reason: "missing" }
  return checkApiKey(apiKey, { scope, pluginVersion: pluginVersionOf(req) })
}

/**
 * The JSON answer to a refused key: 403 when the key is fine but lacks the
 * scope, 401 otherwise. The body's `code` tells the plugin why.
 */
export function apiKeyRejectionResponse(
  reason: ApiRequestRejection
): NextResponse {
  return NextResponse.json(
    {
      error: API_KEY_REJECTION_MESSAGES[reason],
      code: API_KEY_REJECTION_CODES[reason],
    },
    { status: reason === "scope" ? 403 : 401 }
  )
}

/** The `code` of a 426 answer to a plugin older than the minimum version. */
export const PLUGIN_UPDATE_REQUIRED_CODE = "plugin_update_required"

/**
 * The 426 answer for a plugin older than `RUNELITE_MIN_PLUGIN_VERSION`, or
 * null. Only while `RUNELITE_ENFORCE_MIN_PLUGIN_VERSION` is on, and only for
 * requests that announce a plugin version (scripts send none). `extra` is
 * merged into the body (`/auth` adds `valid: false`).
 */
export function pluginUpdateRequiredResponse(
  req: Request,
  extra: Record<string, unknown> = {}
): NextResponse | null {
  const policy = runeliteVersionPolicy()
  if (!policy.enforced) return null
  const version = pluginVersionOf(req)
  if (!version || !isPluginVersionOutdated(version, policy.minPluginVersion)) {
    return null
  }
  return NextResponse.json(
    {
      ...extra,
      error: `This version of the BingoScape plugin is too old. Update it to ${policy.minPluginVersion} or newer.`,
      code: PLUGIN_UPDATE_REQUIRED_CODE,
      minPluginVersion: policy.minPluginVersion,
    },
    { status: 426 }
  )
}

/**
 * The owner of the request's API key, or the response to send when the key is
 * refused or the plugin is too old (`pluginUpdateRequiredResponse`). An
 * unexpected error answers like an unknown key (and is logged).
 */
export async function requireApiKey(
  req: Request,
  scope: ApiKeyScope = "read"
): Promise<
  { userId: string; key: AuthenticatedApiKey } | { response: NextResponse }
> {
  const outdated = pluginUpdateRequiredResponse(req)
  if (outdated) return { response: outdated }
  try {
    const check = await authenticateApiRequest(req, scope)
    if (!check.ok) return { response: apiKeyRejectionResponse(check.reason) }
    await recordRuneliteUsage({
      userId: check.key.userId,
      kind: check.key.kind,
      pluginVersion: pluginVersionOf(req),
    })
    return { userId: check.key.userId, key: check.key }
  } catch (error) {
    logger.error({ error }, "Error validating API key")
    return { response: apiKeyRejectionResponse("unknown") }
  }
}

/**
 * Validates the API key of a request and returns the owner's user ID, or null
 * when there is no valid key (missing, unknown, revoked, expired, or without
 * the required scope). Without `scope` the `read` scope is required. Use
 * `requireApiKey` in routes so the plugin learns why a key was refused.
 */
export async function validateApiKey(
  req: Request,
  scope: ApiKeyScope = "read"
): Promise<string | null> {
  try {
    const check = await authenticateApiRequest(req, scope)
    return check.ok ? check.key.userId : null
  } catch (error) {
    logger.error({ error }, "Error validating API key")
    return null
  }
}
