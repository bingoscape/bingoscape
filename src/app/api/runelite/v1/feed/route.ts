import { NextResponse } from "next/server"

import { requireApiKey } from "@/lib/api-auth"
import { logger } from "@/lib/logger"
import {
  decodeFeedCursor,
  encodeFeedCursor,
  fetchTeamFeed,
  getFeedHeadCursor,
  isFeedCursorStale,
} from "@/lib/runelite-feed"
import {
  POLL_INTERVAL_MS,
  clampLimit,
  getCallerTeamIds,
  isUuid,
} from "@/lib/team-drops"
import { limitRequest } from "@/server/rate-limit"

function respond(body: {
  cursor: string
  hasMore?: boolean
  resync?: boolean
  drops?: unknown[]
  completions?: unknown[]
}) {
  return NextResponse.json({
    hasMore: false,
    resync: false,
    pollIntervalMs: POLL_INTERVAL_MS,
    drops: [],
    completions: [],
    ...body,
  })
}

/**
 * One poll for both team feeds: teammates' drops and the team's tile
 * completions (shapes as `/team-drops` and `/team-tile-completions`).
 *
 * - No `since`: the head cursor, no backlog.
 * - `since` older than a day: a fresh cursor with `resync: true`.
 * - `eventId` narrows to one event; `limit` (1–100) applies to each list,
 *   `hasMore` asks for the next page at once.
 *
 * Plugins that can hold a connection open use `/v1/stream` instead.
 */
export async function GET(req: Request) {
  const auth = await requireApiKey(req)
  if ("response" in auth) return auth.response
  const userId = auth.userId

  const limited = await limitRequest("runeliteTeamFeed", req, userId)
  if (limited) return limited

  const { searchParams } = new URL(req.url)
  const since = searchParams.get("since")
  const eventId = searchParams.get("eventId")
  const limit = clampLimit(searchParams.get("limit"))

  const cursor = since ? decodeFeedCursor(since) : null
  if (since && !cursor) {
    return NextResponse.json({ error: "Invalid cursor" }, { status: 400 })
  }

  try {
    if (!cursor) return respond({ cursor: await getFeedHeadCursor() })
    if (await isFeedCursorStale(cursor)) {
      return respond({ cursor: await getFeedHeadCursor(), resync: true })
    }

    // A malformed eventId matches none of the caller's teams.
    const teamIds =
      eventId && !isUuid(eventId) ? [] : await getCallerTeamIds(userId, eventId)
    const page = await fetchTeamFeed({ userId, teamIds, after: cursor, limit })
    return respond({
      cursor: encodeFeedCursor(page.cursor),
      hasMore: page.hasMore,
      drops: page.drops,
      completions: page.completions,
    })
  } catch (error) {
    logger.error({ error }, "Error fetching the team feed")
    return NextResponse.json(
      { error: "Failed to fetch the team feed" },
      { status: 500 }
    )
  }
}
