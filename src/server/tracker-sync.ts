import "server-only"

import { and, eq, inArray } from "drizzle-orm"
import type { CompetitionDetailsResponse, Metric } from "@wise-old-man/utils"

import {
  createGoalCompleteEmbed,
  createTileCompleteEmbed,
  getTeamHslColor,
  sendDiscordWebhook,
  type GoalCompleteEmbedData,
  type TileCompleteEmbedData,
} from "@/lib/discord-webhook"
import { logger } from "@/lib/logger"
import {
  matchWomTeams,
  teamGains,
  type GainsTeam,
} from "@/lib/wom-team-matching"
import { actionFailure, type ActionFailure } from "@/server/authz"
import { db } from "@/server/db"
import {
  bingos,
  discordWebhooks,
  goals,
  teamGoalProgress,
  teams,
  teamTileSubmissions,
  tiles,
} from "@/server/db/schema"
import { validateMetricName } from "@/server/goal-create"
import { checkAndAutoCompleteTile } from "@/server/tile-completion"
import { WomPausedError } from "@/server/wom-budget"
import { womClient } from "@/server/wom-client"

export type TrackerSyncSource = "scheduled" | "manual"

/** Gains are still read for a day after the end, for late WOM updates. */
export const AFTER_END_MS = 24 * 60 * 60 * 1000

/**
 * A failed Tracker Sync or refresh. `retryable`: WOM was down, rate limited or
 * paused (or something unexpected broke), nothing was changed and a later run
 * may succeed. Not retryable: the Board cannot sync as it is; when WOM said
 * the competition is gone or the verification code is wrong, scheduled sync
 * was also turned off and `error` stored as `tracker_sync_error`.
 */
export type TrackerFailure = ActionFailure & { retryable: boolean }

function trackerFailure(error: string, retryable = false): TrackerFailure {
  return { success: false, error, retryable }
}

const WOM_STOPPED: Partial<Record<number, string>> = {
  404: "Wise Old Man competition not found",
  403: "Verification code rejected",
}

function statusOf(error: unknown): number | undefined {
  return error instanceof Error && "statusCode" in error
    ? Number(error.statusCode)
    : undefined
}

/** Classifies a failed WOM call (design decision 8). */
async function womFailure(
  bingoId: string,
  error: unknown,
  fallback = "Failed to fetch competition data from WiseOldMan."
): Promise<TrackerFailure> {
  const status = statusOf(error)
  const stopped = status === undefined ? undefined : WOM_STOPPED[status]
  if (stopped) {
    await db
      .update(bingos)
      .set({ trackerAutoSync: false, trackerSyncError: stopped })
      .where(eq(bingos.id, bingoId))
    return trackerFailure(stopped)
  }
  logger.error({ error }, "Wise Old Man request failed")
  if (error instanceof WomPausedError || status === 429) {
    return trackerFailure(
      "Wise Old Man rate limit reached. Please try again later.",
      true
    )
  }
  return trackerFailure(fallback, status === undefined || status >= 500)
}

export interface TrackerRefreshResult {
  success: true
  /** Players WOM queued for an update (0: none was outdated). */
  count: number
}

/**
 * Asks WOM to update the Tracker's outdated players (`update-all`) and records
 * when, without authz or cooldown: callers check those (the manual action) or
 * keep their own cadence (the cron).
 */
export async function runTrackerRefresh(
  bingoId: string
): Promise<TrackerRefreshResult | TrackerFailure> {
  try {
    const bingo = await db.query.bingos.findFirst({
      where: eq(bingos.id, bingoId),
      columns: { womCompetitionId: true, womVerificationCode: true },
    })
    if (!bingo) return trackerFailure("Bingo not found")
    if (!bingo.womCompetitionId)
      return trackerFailure("No WiseOldMan competition linked to this bingo")
    if (!bingo.womVerificationCode)
      return trackerFailure(
        "Add the competition's verification code to refresh its players"
      )

    let count: number
    try {
      ;({ count } = await womClient.competitions.updateAll(
        bingo.womCompetitionId,
        bingo.womVerificationCode
      ))
    } catch (error) {
      // WOM answers 400 when every player is already up to date.
      if (
        statusOf(error) === 400 &&
        error instanceof Error &&
        /outdated/i.test(error.message)
      ) {
        count = 0
      } else {
        return womFailure(
          bingoId,
          error,
          "Failed to refresh players on WiseOldMan."
        )
      }
    }

    await db
      .update(bingos)
      .set({ trackerLastRefreshedAt: new Date() })
      .where(eq(bingos.id, bingoId))
    return { success: true, count }
  } catch (error) {
    logger.error({ error }, "Error refreshing tracker players:", error)
    return {
      ...actionFailure(error, "Failed to refresh players"),
      retryable: true,
    }
  }
}

const UNLINKED_REASON = {
  tie: "members split evenly between WOM teams",
  conflict: "another team claims the same WOM team",
  "no-shared-rsns": "no member is in the competition",
} as const

export interface TrackerSyncResult {
  success: true
  message: string
  /** One readable line per problem, covering the fields below too. */
  warnings: string[]
  /** Teams of a team competition without a WOM team: skipped this sync. */
  unlinkedTeams: {
    teamId: string
    teamName: string
    reason: keyof typeof UNLINKED_REASON
  }[]
  /** WOM teams of the competition that no Bingoscape team is linked to. */
  unmatchedWomTeams: string[]
}

/**
 * Tracker Sync of one Board, without authz or per-user limits: callers check
 * those (the manual action) or are trusted (the cron).
 */
export async function runTrackerSync(
  bingoId: string,
  source: TrackerSyncSource
): Promise<TrackerSyncResult | TrackerFailure> {
  try {
    // 1. Get bingo
    const bingo = await db.query.bingos.findFirst({
      where: eq(bingos.id, bingoId),
      with: { event: true },
    })

    if (!bingo) return trackerFailure("Bingo not found")
    if (!bingo.womCompetitionId)
      return trackerFailure("No WiseOldMan competition linked to this bingo")

    const eventId = bingo.eventId

    // 2. Get all metric goals for this bingo
    const eventTilesList = await db
      .select({
        id: tiles.id,
        title: tiles.title,
        description: tiles.description,
      })
      .from(tiles)
      .where(eq(tiles.bingoId, bingoId))
    if (!eventTilesList.length) return trackerFailure("No tiles found")

    // Build a lookup map so we can enrich Discord embeds with tile info
    const tileMap = new Map<
      string,
      { title: string; description: string | null }
    >(
      eventTilesList.map((t) => [
        t.id,
        { title: t.title, description: t.description },
      ])
    )

    const allGoals = await db.query.goals.findMany({
      where: inArray(
        goals.tileId,
        eventTilesList.map((t) => t.id)
      ),
      with: { metricGoal: true },
    })
    const mGoals = allGoals.flatMap((g) =>
      g.goalType === "metric" && g.metricGoal
        ? [{ ...g, metricName: g.metricGoal.metricName }]
        : []
    )

    const result: TrackerSyncResult = {
      success: true,
      message: "Sync complete",
      warnings: [],
      unlinkedTeams: [],
      unmatchedWomTeams: [],
    }

    // Legacy goals may name a metric WOM does not know: WOM would reject the whole request.
    const unknownMetrics = [
      ...new Set(
        mGoals
          .map((g) => g.metricName)
          .filter((name) => validateMetricName(name) !== null)
      ),
    ]
    if (unknownMetrics.length > 0) {
      result.warnings.push(
        `Unknown metrics left out: ${unknownMetrics.join(", ")}`
      )
    }
    const syncGoals = mGoals.filter(
      (g) => !unknownMetrics.includes(g.metricName)
    )

    if (syncGoals.length === 0) {
      return { ...result, message: "No metric goals to sync" }
    }

    // 3. One WOM request returns every participation's gains for these metrics
    let womComp: CompetitionDetailsResponse
    try {
      womComp = await womClient.competitions.getCompetitionDetails(
        bingo.womCompetitionId,
        [...new Set(syncGoals.map((g) => g.metricName as Metric))]
      )
    } catch (error) {
      return womFailure(bingoId, error)
    }
    // A Board linked before its dates were stored gets one scheduled read even if its
    // competition ended long ago: store the dates only, so old Events stay as they are.
    const now = Date.now()
    if (
      source === "scheduled" &&
      (now < womComp.startsAt.getTime() ||
        now > womComp.endsAt.getTime() + AFTER_END_MS)
    ) {
      await db
        .update(bingos)
        .set({ womStartsAt: womComp.startsAt, womEndsAt: womComp.endsAt })
        .where(eq(bingos.id, bingoId))
      return { ...result, message: "Competition is not running" }
    }
    await db
      .update(bingos)
      .set({
        womStartsAt: womComp.startsAt,
        womEndsAt: womComp.endsAt,
        trackerLastSyncedAt: new Date(),
        trackerLastSyncSource: source,
        // trackerSyncError stays: only turning scheduled sync back on clears it.
      })
      .where(eq(bingos.id, bingoId))

    // 4. Link teams and sum their gains
    const eventTeams = await db.query.teams.findMany({
      where: eq(teams.eventId, eventId),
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
    const bingoTeams = eventTeams.map((team) => ({
      id: team.id,
      name: team.name,
      trackerTeamName: team.trackerTeamName,
      memberRsns: team.teamMembers.flatMap((tm) => {
        const metadata = tm.user.playerMetadata?.find(
          (pm) => pm.eventId === eventId
        )
        const rsn = metadata?.runescapeNameOverride || tm.user.runescapeName
        return rsn ? [rsn] : []
      }),
    }))

    let syncTeams: ((typeof bingoTeams)[number] & GainsTeam)[]
    const newLinks: { teamId: string; womTeamName: string }[] = []
    if (womComp.type === "team") {
      const match = matchWomTeams(bingoTeams, womComp.participations)
      syncTeams = []
      for (const link of match.links) {
        const team = bingoTeams.find((t) => t.id === link.teamId)
        if (!team) continue
        if (link.status === "linked") {
          syncTeams.push({ ...team, womTeamName: link.womTeamName })
          if (link.isNew) newLinks.push(link)
        } else {
          result.unlinkedTeams.push({
            teamId: team.id,
            teamName: team.name,
            reason: link.reason,
          })
          result.warnings.push(
            `${team.name} was skipped: not linked to a WOM team (${UNLINKED_REASON[link.reason]})`
          )
        }
      }
      result.unmatchedWomTeams = match.unmatchedWomTeams
      for (const name of match.unmatchedWomTeams) {
        result.warnings.push(`WOM team "${name}" has no Bingoscape team`)
      }
      // Two stored links to one WOM team are the organiser's choice: kept, but flagged.
      for (const womTeamName of new Set(syncTeams.map((t) => t.womTeamName))) {
        const sharing = syncTeams.filter((t) => t.womTeamName === womTeamName)
        if (sharing.length > 1) {
          result.warnings.push(
            `WOM team "${womTeamName}" is linked to ${sharing.map((t) => t.name).join(", ")}; its players count for each`
          )
        }
      }
    } else {
      syncTeams = bingoTeams.map((team) => ({ ...team, womTeamName: null }))
    }

    const gains = teamGains(womComp.participations, syncTeams)

    // 5. Store links and progress
    const updatedTiles = new Set<string>()

    // Accumulators for Discord notifications — populated during loops, dispatched at the end
    const pendingGoalNotifications: Array<
      GoalCompleteEmbedData & { progressId: string | undefined }
    > = []
    const pendingTileNotifications: Array<
      TileCompleteEmbedData & { submissionId: string | undefined }
    > = []

    await db.transaction(async (tx) => {
      for (const { teamId, womTeamName } of newLinks) {
        await tx
          .update(teams)
          .set({ trackerTeamName: womTeamName, updatedAt: new Date() })
          .where(eq(teams.id, teamId))
      }

      for (const team of syncTeams) {
        for (const mGoal of syncGoals) {
          const { metricName } = mGoal
          const gained = gains[team.id]?.[metricName] ?? 0

          const existingProgress = await tx.query.teamGoalProgress.findFirst({
            where: and(
              eq(teamGoalProgress.teamId, team.id),
              eq(teamGoalProgress.goalId, mGoal.id)
            ),
          })
          // A lower value or 0 still replaces a stored one; no row is created for 0.
          if (!existingProgress && gained <= 0) continue

          // Detect first-time goal completion for Discord notification.
          // We skip if notificationSent is already true to prevent repeat pings on re-syncs.
          const prevValue = existingProgress?.currentValue ?? 0
          const wasIncomplete =
            prevValue < mGoal.targetValue && !existingProgress?.notificationSent
          const isNowComplete = gained >= mGoal.targetValue

          if (existingProgress) {
            // completedAt is only ever set here, never cleared
            await tx
              .update(teamGoalProgress)
              .set({
                currentValue: gained,
                updatedAt: new Date(),
                ...(wasIncomplete && isNowComplete
                  ? { completedAt: new Date(), notificationSent: true }
                  : {}),
              })
              .where(eq(teamGoalProgress.id, existingProgress.id))
          } else {
            await tx.insert(teamGoalProgress).values({
              teamId: team.id,
              goalId: mGoal.id,
              currentValue: gained,
              ...(isNowComplete
                ? { completedAt: new Date(), notificationSent: true }
                : {}),
            })
          }

          // Stage a goal-complete notification if this is the first time reaching the target
          if (wasIncomplete && isNowComplete) {
            const tile = tileMap.get(mGoal.tileId)
            pendingGoalNotifications.push({
              teamName: team.name,
              teamColor: getTeamHslColor(team.name),
              tileName: tile?.title ?? "Unknown Tile",
              goalDescription: mGoal.description ?? metricName,
              metricName,
              currentValue: gained,
              targetValue: mGoal.targetValue,
              eventTitle: bingo.event.title,
              bingoTitle: bingo.title,
              progressId: existingProgress?.id,
            })
          }

          updatedTiles.add(`${mGoal.tileId}:${team.id}`)
        }
      }

      for (const item of updatedTiles) {
        const [tileId, teamId] = item.split(":")
        if (!tileId || !teamId) continue

        // checkAndAutoCompleteTile reverts a completed Tile whose goals fell short: a sync never revokes.
        const current = await tx.query.teamTileSubmissions.findFirst({
          where: and(
            eq(teamTileSubmissions.tileId, tileId),
            eq(teamTileSubmissions.teamId, teamId)
          ),
        })
        if (current?.status === "completed") continue

        const completion = await checkAndAutoCompleteTile(tx, tileId, teamId)

        // Stage a tile-complete notification only when the tile *just* transitioned to completed
        if (
          completion.autoCompleted &&
          (completion.wasUpdated ?? completion.wasCreated) &&
          completion.submission?.id &&
          !completion.submission.notificationSent
        ) {
          const team = eventTeams.find((t) => t.id === teamId)
          const tile = tileMap.get(tileId)
          if (team && tile) {
            pendingTileNotifications.push({
              teamName: team.name,
              tileName: tile.title,
              tileDescription: tile.description,
              eventTitle: bingo.event.title,
              bingoTitle: bingo.title,
              submissionId: completion.submission.id,
            })
          }
        }
      }
    })

    // Dispatch all accumulated Discord notifications in one batch at the end
    if (
      pendingGoalNotifications.length > 0 ||
      pendingTileNotifications.length > 0
    ) {
      try {
        const activeWebhooks = await db.query.discordWebhooks.findMany({
          where: and(
            eq(discordWebhooks.eventId, eventId),
            eq(discordWebhooks.isActive, true)
          ),
        })

        if (activeWebhooks.length > 0) {
          const webhookPromises: Promise<boolean>[] = []

          for (const goalData of pendingGoalNotifications) {
            const embed = createGoalCompleteEmbed(goalData)
            for (const webhook of activeWebhooks) {
              webhookPromises.push(
                sendDiscordWebhook(webhook.webhookUrl, { embeds: [embed] })
              )
            }
          }

          for (const tileData of pendingTileNotifications) {
            const embed = createTileCompleteEmbed(tileData)
            for (const webhook of activeWebhooks) {
              webhookPromises.push(
                sendDiscordWebhook(webhook.webhookUrl, { embeds: [embed] })
              )
            }
          }

          const results = await Promise.allSettled(webhookPromises)
          const anySucceeded = results.some(
            (r) => r.status === "fulfilled" && r.value === true
          )

          // Mark notificationSent on tile submissions where the webhook went through
          if (anySucceeded) {
            for (const tileData of pendingTileNotifications) {
              if (tileData.submissionId) {
                await db
                  .update(teamTileSubmissions)
                  .set({ notificationSent: true })
                  .where(eq(teamTileSubmissions.id, tileData.submissionId))
              }
            }
          }
        }
      } catch (discordError) {
        // Discord errors must never fail the tracker sync
        logger.error(
          { error: discordError },
          "Discord webhook error during tracker sync"
        )
      }
    }

    return result
  } catch (error) {
    logger.error({ error }, "Error syncing tracker progress:", error)
    return {
      ...actionFailure(error, "Failed to sync tracker progress"),
      retryable: true,
    }
  }
}
