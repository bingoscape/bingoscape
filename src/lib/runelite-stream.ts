/**
 * The live team feed of the RuneLite plugin (`GET /api/runelite/v1/stream`),
 * as Server-Sent Events. Pure, shared by the stream and its tests.
 *
 * Events:
 * - `ready`: first frame; `id` is the feed cursor the stream starts from,
 *   data `{ resync }` (true: the client's position was too old and it should
 *   forget what it showed).
 * - `feed`: data `{ drops, completions }` in the shapes of `/v1/feed`; `id` is
 *   the cursor after them. Reconnect with it as `Last-Event-ID` (or `?since=`)
 *   to resume without gaps.
 * - `board`: data `{ bingoId }`: a board of the caller's team changed (tile
 *   edited, tile completed or reopened, board shown/hidden); fetch it again.
 * - `bye`: data `{ reason }`: the server closes the stream (`cap` after about 5
 *   minutes, `shutdown` on deploy); reconnect.
 */

/** The NOTIFY channel the database triggers (migration 0056) signal on. */
export const RUNELITE_NOTIFY_CHANNEL = "runelite_feed"

/** What a trigger sends: the team (`t`) and/or board (`b`) that changed. */
export interface RuneliteNotifyPayload {
  teamId: string | null
  bingoId: string | null
}

export function parseRuneliteNotify(raw: string): RuneliteNotifyPayload | null {
  try {
    const value = JSON.parse(raw) as { t?: unknown; b?: unknown }
    const teamId = typeof value.t === "string" ? value.t : null
    const bingoId = typeof value.b === "string" ? value.b : null
    return teamId || bingoId ? { teamId, bingoId } : null
  } catch {
    return null
  }
}

export const RUNELITE_STREAM_EVENTS = {
  ready: "ready",
  feed: "feed",
  board: "board",
  bye: "bye",
} as const

export type RuneliteByeReason = "cap" | "shutdown" | "error"
