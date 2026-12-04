/** Version of the `/api/runelite/v1` API the server speaks. */
export const RUNELITE_API_VERSION = 1

/**
 * The oldest plugin version the server still supports. Phase 3 of the plugin
 * connection work enforces it; until then the plugin only reads it.
 */
export const MIN_PLUGIN_VERSION = "1.0.0"

/** Optional features the plugin may use when the server advertises them. */
export const RUNELITE_FEATURES = {
  /** Linking with a code (`/v1/device/*`) instead of pasting an API key. */
  deviceLink: true,
  /** Server-sent events (`/v1/stream`); not built yet. */
  stream: false,
} as const
