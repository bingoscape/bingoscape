import "server-only"

import {
  and,
  asc,
  eq,
  exists,
  gte,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm"

import { logger } from "@/lib/logger"
import { db } from "@/server/db"
import { bingos, goals, tiles } from "@/server/db/schema"
import { runTrackerRefresh, runTrackerSync } from "@/server/tracker-sync"
import { womPausedUntil } from "@/server/wom-budget"

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const MAX_BOARDS_PER_RUN = 10
const MIN_SYNC_INTERVAL_MS = 15 * MINUTE_MS
/** Gains are still read for a day after the end, for late WOM updates. */
const AFTER_END_MS = 24 * HOUR_MS
// WOM's API guidelines: auto-update players at 1–6h intervals, or risk an IP ban.
const REFRESH_INTERVAL_MS = 6 * HOUR_MS

export interface RefreshDueBoard {
  womVerificationCode: string | null
  womEndsAt: Date | null
  trackerLastRefreshedAt: Date | null
}

/**
 * Whether the scheduled run should ask WOM to update the Board's players
 * (`update-all`) before reading gains: every 6h, plus once in the last 6h
 * before the end so the final gains are fresh. Never after the end.
 */
export function isRefreshDue(board: RefreshDueBoard, now: Date): boolean {
  if (!board.womVerificationCode) return false
  const ends = board.womEndsAt?.getTime()
  if (ends !== undefined && now.getTime() > ends) return false
  const last = board.trackerLastRefreshedAt?.getTime()
  if (last === undefined) return true
  if (now.getTime() - last >= REFRESH_INTERVAL_MS) return true
  const finalWindow =
    ends === undefined ? undefined : ends - REFRESH_INTERVAL_MS
  return (
    finalWindow !== undefined &&
    now.getTime() >= finalWindow &&
    last < finalWindow
  )
}

export interface ScheduledTrackerSyncSummary {
  /** False only when every attempted WOM call failed, so the cron alerts. */
  success: boolean
  /** WOM was paused after a 429 when the run started, or the run stopped on one. */
  paused: boolean
  synced: number
  refreshed: number
  failed: number
  /** Due Boards left for a later run because WOM was paused. */
  skipped: number
}

/**
 * Boards due for a scheduled read, stalest first: Tracker linked, scheduled
 * sync on, a metric goal, inside start .. end + 24h (or no dates stored yet:
 * the read stores them) and not read in the last 15 minutes.
 */
export async function findDueTrackerBoards(now: Date) {
  return db
    .select({
      id: bingos.id,
      womVerificationCode: bingos.womVerificationCode,
      womEndsAt: bingos.womEndsAt,
      trackerLastRefreshedAt: bingos.trackerLastRefreshedAt,
    })
    .from(bingos)
    .where(
      and(
        isNotNull(bingos.womCompetitionId),
        eq(bingos.trackerAutoSync, true),
        exists(
          db
            .select({ one: sql`1` })
            .from(goals)
            .innerJoin(tiles, eq(tiles.id, goals.tileId))
            .where(
              and(eq(tiles.bingoId, bingos.id), eq(goals.goalType, "metric"))
            )
        ),
        or(
          and(isNull(bingos.womStartsAt), isNull(bingos.womEndsAt)),
          and(
            lte(bingos.womStartsAt, now),
            gte(bingos.womEndsAt, new Date(now.getTime() - AFTER_END_MS))
          )
        ),
        or(
          isNull(bingos.trackerLastSyncedAt),
          lte(
            bingos.trackerLastSyncedAt,
            new Date(now.getTime() - MIN_SYNC_INTERVAL_MS)
          )
        )
      )
    )
    .orderBy(sql`${bingos.trackerLastSyncedAt} asc nulls first`, asc(bingos.id))
    .limit(MAX_BOARDS_PER_RUN)
}

/**
 * One scheduled Tracker Sync run (design decisions 1, 3 and 5). Spacing
 * between WOM requests is the budget's job (`@/server/wom-budget`).
 */
export async function runScheduledTrackerSync(
  now: Date
): Promise<ScheduledTrackerSyncSummary> {
  const summary = {
    success: true,
    paused: false,
    synced: 0,
    refreshed: 0,
    failed: 0,
    skipped: 0,
  }
  if (womPausedUntil()) return { ...summary, paused: true }

  const boards = await findDueTrackerBoards(now)
  for (const [index, board] of boards.entries()) {
    if (isRefreshDue(board, now)) {
      const result = await runTrackerRefresh(board.id)
      if (result.success) summary.refreshed++
      else {
        summary.failed++
        logger.warn(
          { bingoId: board.id, result },
          "Scheduled tracker refresh failed"
        )
      }
    }
    if (!womPausedUntil()) {
      const result = await runTrackerSync(board.id, "scheduled")
      if (result.success) summary.synced++
      else {
        summary.failed++
        logger.warn(
          { bingoId: board.id, result },
          "Scheduled tracker sync failed"
        )
      }
    }
    // A 429 paused the budget: every later call would fail, so leave the rest for a later run.
    if (womPausedUntil()) {
      summary.paused = true
      summary.skipped = boards.length - index - 1
      break
    }
  }
  summary.success =
    summary.failed === 0 || summary.synced + summary.refreshed > 0
  return summary
}
