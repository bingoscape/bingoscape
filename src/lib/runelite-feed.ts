
import {
  decodeCursor,
  fetchTeamDrops,
  getHeadCursor,
  isCursorStale,
  type DropCursor,
  type TeamDrop,
} from "@/lib/team-drops"
import {
  fetchTeamTileCompletions,
  type TeamTileCompletion,
} from "@/lib/team-tile-completions"

/**
 * The unified team feed of the RuneLite plugin (`/v1/feed` and the
 * `/v1/stream` events): teammates' drops (`@/lib/team-drops`) and the team's
 * tile completions (`@/lib/team-tile-completions`) behind one cursor that
 * holds a position in each.
 */
export interface FeedCursor {
  drops: DropCursor
  completions: DropCursor
}

export function encodeFeedCursor(cursor: FeedCursor): string {
  return Buffer.from(
    JSON.stringify({ d: cursor.drops, c: cursor.completions })
  ).toString("base64url")
}

export function decodeFeedCursor(raw: string): FeedCursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"))
    if (!parsed || typeof parsed !== "object") return null
    const { d, c } = parsed as { d?: unknown; c?: unknown }
    // Re-use the single-feed validation on each half.
    const part = (value: unknown) =>
      value && typeof value === "object"
        ? decodeCursor(Buffer.from(JSON.stringify(value)).toString("base64url"))
        : null
    const drops = part(d)
    const completions = part(c)
    return drops && completions ? { drops, completions } : null
  } catch {
    return null
  }
}

/** A cursor at "now minus lag" in both feeds: nothing older is ever returned. */
export async function getFeedHeadCursor(): Promise<string> {
  const head = decodeCursor(await getHeadCursor())!
  return encodeFeedCursor({ drops: head, completions: head })
}

/** True when either half is older than the feeds keep (24 hours). */
export async function isFeedCursorStale(cursor: FeedCursor): Promise<boolean> {
  return (await isCursorStale(cursor.drops)) || (await isCursorStale(cursor.completions))
}

export interface TeamFeedPage {
  cursor: FeedCursor
  drops: TeamDrop[]
  completions: TeamTileCompletion[]
  hasMore: boolean
}

/**
 * Drops and completions of the given teams after `after`. Team ids must come
 * from the caller's own memberships (`getCallerTeamIds`).
 */
export async function fetchTeamFeed(params: {
  userId: string
  teamIds: string[]
  after: FeedCursor
  limit: number
}): Promise<TeamFeedPage> {
  const { userId, teamIds, after, limit } = params
  const [dropPage, completionPage] = await Promise.all([
    fetchTeamDrops({ userId, teamIds, after: after.drops, limit }),
    fetchTeamTileCompletions({ teamIds, after: after.completions, limit }),
  ])
  const lastDrop = dropPage.drops.at(-1)
  const lastCompletion = completionPage.completions.at(-1)
  return {
    cursor: {
      drops: lastDrop ? { t: lastDrop.createdAt, id: lastDrop.id } : after.drops,
      completions: lastCompletion
        ? { t: lastCompletion.completedAt, id: lastCompletion.id }
        : after.completions,
    },
    drops: dropPage.drops,
    completions: completionPage.completions,
    hasMore: dropPage.hasMore || completionPage.hasMore,
  }
}

