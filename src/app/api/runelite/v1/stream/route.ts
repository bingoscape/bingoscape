import { NextResponse } from "next/server"

import { requireApiKey } from "@/lib/api-auth"
import { logger } from "@/lib/logger"
import {
  decodeFeedCursor,
  getFeedHeadCursor,
  isFeedCursorStale,
} from "@/lib/runelite-feed"
import { getCallerTeamIds } from "@/lib/team-drops"
import { limitRequest } from "@/server/rate-limit"
import { getBingoIdsOfTeams, openRuneliteStream } from "@/server/runelite-stream"

// Long-lived streaming response: needs the Node runtime, never cached.
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * The live team feed as Server-Sent Events (protocol in
 * `@/lib/runelite-stream`): teammates' drops, the team's completions and
 * board changes, pushed as they happen instead of polled.
 *
 * - Position: `Last-Event-ID` wins over `?since=`; both take the feed cursor
 *   of the last `ready`/`feed` event. Neither: the stream starts now (no
 *   backlog). A position older than a day starts now with `resync: true`.
 * - Rate limited (`runeliteStream`); one user may hold 3 streams (429 with
 *   `STREAM_LIMIT` beyond that).
 * - Every stream ends after about 5 minutes (`bye` with `cap`); reconnect.
 * - Plugins that cannot hold a connection open poll `/v1/feed`.
 *
 * Needs a reverse proxy that does not buffer (docs/COOLIFY.md).
 */
export async function GET(req: Request) {
  const auth = await requireApiKey(req)
  if ("response" in auth) return auth.response
  const userId = auth.userId

  const limited = await limitRequest("runeliteStream", req, userId)
  if (limited) return limited

  const raw =
    req.headers.get("Last-Event-ID") ?? new URL(req.url).searchParams.get("since")
  const position = raw ? decodeFeedCursor(raw) : null
  if (raw && !position) {
    return NextResponse.json({ error: "Invalid cursor" }, { status: 400 })
  }

  try {
    const stale = position ? await isFeedCursorStale(position) : false
    const cursor =
      position && !stale ? position : decodeFeedCursor(await getFeedHeadCursor())!
    const teamIds = await getCallerTeamIds(userId)
    const bingoIds = await getBingoIdsOfTeams(teamIds)

    const stream = await openRuneliteStream({
      userId,
      teamIds,
      bingoIds,
      cursor,
      resync: stale,
      signal: req.signal,
    })
    if (stream === "limit") {
      return NextResponse.json(
        { error: "Too many open streams", code: "STREAM_LIMIT" },
        { status: 429, headers: { "Retry-After": "30" } }
      )
    }
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    })
  } catch (error) {
    logger.error({ error }, "Error opening the RuneLite stream")
    return NextResponse.json(
      { error: "Failed to open the stream" },
      { status: 500 }
    )
  }
}
