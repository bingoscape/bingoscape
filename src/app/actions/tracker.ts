"use server"

import { eq, and } from "drizzle-orm"
import type { Metric } from "@wise-old-man/utils"
import { unstable_noStore as noStore } from "next/cache"

import { logger } from "@/lib/logger"
import {
  requirePermissionForBingo,
  requireSession,
  actionFailure,
  failure,
} from "@/server/authz"
import { db } from "@/server/db"
import { teams, bingos } from "@/server/db/schema"
import { limitAction } from "@/server/rate-limit"
import {
  runTrackerRefresh,
  runTrackerSync,
  type TrackerFailure,
  type TrackerRefreshResult,
  type TrackerSyncResult,
} from "@/server/tracker-sync"
import { womClient } from "@/server/wom-client"
import { fetchCompetitionFromWOM } from "./wiseoldman"

export type { TrackerSyncResult }

export async function syncTrackerProgress(
  bingoId: string
): Promise<TrackerSyncResult | TrackerFailure> {
  noStore()
  try {
    // Syncing writes Team progress and may complete Tiles: managers only.
    await requirePermissionForBingo(bingoId, "board:manage")
    // Spends the server's WiseOldMan quota.
    const limited = await limitAction(
      "wiseOldMan",
      (await requireSession()).userId
    )
    if (limited) return { ...limited, retryable: false }
  } catch (error) {
    return {
      ...actionFailure(error, "Failed to sync tracker progress"),
      retryable: false,
    }
  }
  return runTrackerSync(bingoId, "manual")
}

/** Manual "Refresh players" is allowed once per hour per Board. */
const REFRESH_COOLDOWN_MS = 60 * 60_000

export async function refreshTrackerPlayers(
  bingoId: string
): Promise<TrackerRefreshResult | TrackerFailure> {
  try {
    await requirePermissionForBingo(bingoId, "board:manage")
    const bingo = await db.query.bingos.findFirst({
      where: eq(bingos.id, bingoId),
      columns: { trackerLastRefreshedAt: true },
    })
    const waitMs = bingo?.trackerLastRefreshedAt
      ? bingo.trackerLastRefreshedAt.getTime() +
        REFRESH_COOLDOWN_MS -
        Date.now()
      : 0
    if (waitMs > 0) {
      const minutes = Math.ceil(waitMs / 60_000)
      return {
        ...failure(
          `Players were refreshed recently. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
          "RATE_LIMITED"
        ),
        retryable: false,
      }
    }
  } catch (error) {
    return {
      ...actionFailure(error, "Failed to refresh players"),
      retryable: false,
    }
  }
  return runTrackerRefresh(bingoId)
}

/** Turns scheduled Tracker Sync on or off; turning it on clears the stored error. */
export async function setTrackerAutoSync(bingoId: string, enabled: boolean) {
  try {
    await requirePermissionForBingo(bingoId, "board:manage")
    await db.transaction((tx) =>
      tx
        .update(bingos)
        .set(
          enabled
            ? { trackerAutoSync: true, trackerSyncError: null }
            : { trackerAutoSync: false }
        )
        .where(eq(bingos.id, bingoId))
    )
    return { success: true as const }
  } catch (error) {
    logger.error({ error }, "Error setting tracker auto sync:", error)
    return actionFailure(error, "Failed to save scheduled sync")
  }
}

export async function createWiseOldManCompetition(
  bingoId: string,
  metric: string,
  customStartsAt?: Date,
  customEndsAt?: Date
) {
  try {
    await requirePermissionForBingo(bingoId, "board:manage")
    // Spends the server's WiseOldMan quota.
    const limited = await limitAction(
      "wiseOldMan",
      (await requireSession()).userId
    )
    if (limited) return limited

    const bingo = await db.query.bingos.findFirst({
      where: eq(bingos.id, bingoId),
      with: { event: true },
    })

    if (!bingo) return { success: false, error: "Bingo not found" }

    const eventTeams = await db.query.teams.findMany({
      where: eq(teams.eventId, bingo.eventId),
      with: {
        teamMembers: {
          with: {
            user: {
              columns: { id: true, runescapeName: true },
              with: { playerMetadata: true },
            },
          },
        },
      },
    })

    const teamsPayload: { name: string; participants: string[] }[] = []
    for (const team of eventTeams) {
      const participants = team.teamMembers
        .map((member) => {
          const metadata = member.user.playerMetadata?.find(
            (pm) => pm.eventId === bingo.eventId
          )
          return metadata?.runescapeNameOverride || member.user.runescapeName
        })
        .filter((name): name is string => name !== null && name !== undefined)

      if (participants.length > 0) {
        teamsPayload.push({
          name: team.trackerTeamName || team.name,
          participants,
        })
      }
    }

    const comp = await womClient.competitions.createCompetition({
      title: `${bingo.title} - ${metric}`,
      metric: metric as Metric,
      startsAt: customStartsAt || bingo.event.startDate,
      endsAt: customEndsAt || bingo.event.endDate,
      teams: teamsPayload,
    })

    await db
      .update(bingos)
      .set({
        womCompetitionId: comp.competition.id,
        womVerificationCode: comp.verificationCode,
        womStartsAt: comp.competition.startsAt,
        womEndsAt: comp.competition.endsAt,
      })
      .where(eq(bingos.id, bingoId))

    return { success: true as const, womCompetitionId: comp.competition.id }
  } catch (error) {
    logger.error({ error }, "Error creating WOM competition:", error)
    return actionFailure(error, "Failed to create WOM competition")
  }
}

export async function linkWiseOldManCompetition(
  bingoId: string,
  competitionId: number,
  verificationCode?: string
) {
  try {
    await requirePermissionForBingo(bingoId, "board:manage")

    // Optionally verify that the competition exists
    const womResult = await fetchCompetitionFromWOM(competitionId)
    if (!womResult.success || !womResult.data) {
      return { success: false, error: "Competition not found on WiseOldMan" }
    }

    await db
      .update(bingos)
      .set({
        womCompetitionId: competitionId,
        womVerificationCode: verificationCode || null,
        womStartsAt: womResult.data.startsAt,
        womEndsAt: womResult.data.endsAt,
      })
      .where(eq(bingos.id, bingoId))

    return { success: true as const }
  } catch (error) {
    logger.error({ error }, "Error linking WOM competition:", error)
    return actionFailure(error, "Failed to link WOM competition")
  }
}

export async function unlinkWiseOldManCompetition(bingoId: string) {
  try {
    await requirePermissionForBingo(bingoId, "board:manage")

    await db
      .update(bingos)
      .set({
        womCompetitionId: null,
        womVerificationCode: null,
      })
      .where(eq(bingos.id, bingoId))
    return { success: true as const }
  } catch (error) {
    logger.error({ error }, "Error unlinking WOM competition:", error)
    return actionFailure(error, "Failed to unlink WOM competition")
  }
}

/** Organiser override of a team's WOM team; `null` = automatic matching on the next sync. */
export async function setTrackerTeamLink(
  bingoId: string,
  teamId: string,
  womTeamName: string | null
) {
  try {
    const eventId = await requirePermissionForBingo(bingoId, "board:manage")

    const updated = await db.transaction((tx) =>
      tx
        .update(teams)
        .set({ trackerTeamName: womTeamName, updatedAt: new Date() })
        .where(and(eq(teams.id, teamId), eq(teams.eventId, eventId)))
        .returning({ id: teams.id })
    )
    if (updated.length === 0) {
      return { success: false as const, error: "Team not found in this event" }
    }
    return { success: true as const }
  } catch (error) {
    logger.error({ error }, "Error setting tracker team link:", error)
    return actionFailure(error, "Failed to save team link")
  }
}
