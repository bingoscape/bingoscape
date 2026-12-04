/**
 * RuneScape names (RSNs). The game treats spaces, underscores and hyphens in a
 * name as the same character and ignores case, and RuneLite reports spaces as
 * non-breaking spaces, so names are compared through `normalizeRsn`.
 */

export const RSN_MAX_LENGTH = 12

/** Letters, digits, spaces, hyphens and underscores (what the game allows). */
export const RSN_PATTERN = /^[a-zA-Z0-9 _-]*$/

/** The comparable form of a name: lower case, separators as one space. Null when empty. */
export function normalizeRsn(name: string | null | undefined): string | null {
  if (!name) return null
  const normalized = name
    .toLowerCase()
    .replace(/[\s _-]+/g, " ")
    .trim()
  return normalized === "" ? null : normalized
}

/** Whether two names are the same account name. Missing names never match. */
export function rsnMatches(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const left = normalizeRsn(a)
  return left !== null && left === normalizeRsn(b)
}

export function isValidRsn(name: string): boolean {
  return name.length <= RSN_MAX_LENGTH && RSN_PATTERN.test(name)
}
