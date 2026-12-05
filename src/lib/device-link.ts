import { randomBytes, randomInt } from "node:crypto"

import { hashApiKey } from "@/lib/api-key"

/**
 * Constants and pure helpers of the RuneLite device link flow (OAuth 2.0
 * Device Authorization Grant style). The database side is
 * `@/server/device-link`.
 */

/** A pending link expires after this many seconds. */
export const DEVICE_CODE_TTL_SECONDS = 600
/** The plugin polls the token endpoint at most this often (seconds). */
export const DEVICE_POLL_INTERVAL_SECONDS = 5
/** Added to the interval each time the plugin polls too fast (RFC 8628 slow_down). */
export const DEVICE_SLOW_DOWN_SECONDS = 5

export const ACCESS_TOKEN_PREFIX = "bsa_"
export const REFRESH_TOKEN_PREFIX = "bsr_"
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60
export const REFRESH_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60

/** Path of the page where the user types the code. */
export const DEVICE_LINK_PATH = "/link"

/** No 0/O or 1/I, so a code read off the screen is typed right. */
const USER_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

/** A code like `K7Q-4MX`. */
export function generateUserCode(): string {
  let raw = ""
  for (let i = 0; i < 6; i++) {
    raw += USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)]
  }
  return `${raw.slice(0, 3)}-${raw.slice(3)}`
}

/**
 * The stored form of what a user typed: upper case, the hyphen in the
 * middle, everything else dropped. Null when it cannot be a user code.
 */
export function normalizeUserCode(input: string): string | null {
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, "")
  if (raw.length !== 6) return null
  return `${raw.slice(0, 3)}-${raw.slice(3)}`
}

function randomSecret(): string {
  return randomBytes(32).toString("base64url")
}

export function generateDeviceCode(): string {
  return randomSecret()
}

export function generateAccessToken(): string {
  return `${ACCESS_TOKEN_PREFIX}${randomSecret()}`
}

export function generateRefreshToken(): string {
  return `${REFRESH_TOKEN_PREFIX}${randomSecret()}`
}

/** Device codes and tokens are stored as SHA-256 hashes, like API keys. */
export const hashSecret = hashApiKey

export function isAccessToken(credential: string): boolean {
  return credential.startsWith(ACCESS_TOKEN_PREFIX)
}
