/**
 * Keeps search engines out of an environment (staging, #270).
 *
 * Read from the `NOINDEX` env var on every request, never at build time: CI
 * builds one image that staging and production share, so a value baked into
 * the build would apply to both. That is also why the header is set by
 * `src/proxy.ts` and not by the `headers()` of next.config.mjs, which are
 * frozen into the build output.
 */

/** The header that tells crawlers not to index a response or follow its links. */
export const NOINDEX_HEADER = {
  key: "X-Robots-Tag",
  value: "noindex, nofollow",
} as const

/** `NOINDEX=1` (or `true`) turns it on; anything else, or unset, leaves it off. */
export function isNoindex(raw: string | undefined = process.env.NOINDEX) {
  const value = raw?.trim().toLowerCase()
  return value === "1" || value === "true"
}
