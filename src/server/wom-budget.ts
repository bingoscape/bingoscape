import "server-only"

/**
 * One request budget for every Wise Old Man call (manual and scheduled), per
 * WOM's API guidelines: space requests out, and after a 429 stop until
 * `Retry-After`.
 *
 * shortcut: state is in memory, so it only holds for a single app instance; move
 * it to Postgres (like `@/server/rate-limit`) if the app ever runs replicated.
 */

const SPACING_MS = 1000
/** Used when a 429 carries no readable `Retry-After`. */
const DEFAULT_PAUSE_MS = 60_000

let nextSlotAt = 0
let pausedUntil = 0

/** Thrown instead of calling WOM while the budget is paused after a 429. */
export class WomPausedError extends Error {
  constructor(readonly until: Date) {
    super(`Wise Old Man rate limit reached, paused until ${until.toISOString()}`)
    this.name = "WomPausedError"
  }
}

/** When the pause after a 429 ends, or null when WOM can be called. */
export function womPausedUntil(): Date | null {
  return Date.now() < pausedUntil ? new Date(pausedUntil) : null
}

function retryAfterMs(header: string | null): number {
  if (header) {
    const seconds = Number(header)
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
    const at = Date.parse(header)
    if (Number.isFinite(at)) return Math.max(0, at - Date.now())
  }
  return DEFAULT_PAUSE_MS
}

/** Runs one WOM HTTP request inside the budget: waits for its slot, honours a pause, records a 429. */
export async function throughWomBudget(
  send: () => Promise<Response>
): Promise<Response> {
  const paused = womPausedUntil()
  if (paused) throw new WomPausedError(paused)

  const now = Date.now()
  const slot = Math.max(now, nextSlotAt)
  nextSlotAt = slot + SPACING_MS
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now))

  const pausedWhileWaiting = womPausedUntil()
  if (pausedWhileWaiting) throw new WomPausedError(pausedWhileWaiting)

  const res = await send()
  if (res.status === 429) {
    pausedUntil = Date.now() + retryAfterMs(res.headers.get("retry-after"))
  }
  return res
}
