/** Version of the `/api/runelite/v1` API the server speaks. */
export const RUNELITE_API_VERSION = 1

/**
 * The oldest plugin version the server supports unless
 * `RUNELITE_MIN_PLUGIN_VERSION` says otherwise (`runeliteVersionPolicy`).
 */
export const MIN_PLUGIN_VERSION = "1.0.0"

/** Optional features the plugin may use when the server advertises them. */
export const RUNELITE_FEATURES = {
  /** Linking with a code (`/v1/device/*`) instead of pasting an API key. */
  deviceLink: true,
  /** One poll for teammates' drops and team completions (`/v1/feed`). */
  feed: true,
  /** Live team feed as Server-Sent Events (`/v1/stream`). */
  stream: true,
  /** The plugin can end its own link (`/v1/device/revoke`). */
  deviceRevoke: true,
} as const

/** Environment variable with the oldest supported plugin version (`1.4.0`). */
export const MIN_PLUGIN_VERSION_ENV_VAR = "RUNELITE_MIN_PLUGIN_VERSION"
/**
 * Environment variable that makes the server refuse older plugins
 * (`on`/`true`/`1`); unset or anything else only advertises the minimum.
 */
export const ENFORCE_MIN_PLUGIN_VERSION_ENV_VAR =
  "RUNELITE_ENFORCE_MIN_PLUGIN_VERSION"

const VERSION_PATTERN = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/

function versionParts(version: string): [number, number, number] | null {
  const match = VERSION_PATTERN.exec(version.trim())
  if (!match) return null
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)]
}

/**
 * Whether a plugin version is older than the minimum (major.minor.patch,
 * missing parts are 0, a `-SNAPSHOT`-style suffix is ignored). A version that
 * is not a version (a developer build) is never outdated.
 */
export function isPluginVersionOutdated(version: string, min: string): boolean {
  const have = versionParts(version)
  const need = versionParts(min)
  if (!have || !need) return false
  for (let i = 0; i < 3; i++) {
    if (have[i]! !== need[i]!) return have[i]! < need[i]!
  }
  return false
}

export interface RuneliteVersionPolicy {
  minPluginVersion: string
  /** Older plugins are refused with 426 `plugin_update_required`. */
  enforced: boolean
}

/**
 * The plugin version policy from the environment. Read per request, so a
 * change needs a restart of the container, not a rebuild.
 */
export function runeliteVersionPolicy(
  env: Record<string, string | undefined> = process.env
): RuneliteVersionPolicy {
  const configured = env[MIN_PLUGIN_VERSION_ENV_VAR]?.trim()
  const flag = env[ENFORCE_MIN_PLUGIN_VERSION_ENV_VAR]?.trim().toLowerCase()
  return {
    minPluginVersion:
      configured && versionParts(configured) ? configured : MIN_PLUGIN_VERSION,
    enforced: flag === "on" || flag === "true" || flag === "1",
  }
}
