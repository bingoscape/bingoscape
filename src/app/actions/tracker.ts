"use server"

import { db } from "@/server/db"
import { eq, and, inArray } from "drizzle-orm"
import {
  teams,
  teamGoalProgress,
  teamTileSubmissions,
  goals,
  tiles,
  bingos,
  discordWebhooks,
} from "@/server/db/schema"
import { fetchCompetitionFromWOM } from "./wiseoldman"
import type { Metric } from "@wise-old-man/utils"
import { womClient } from "@/server/wom-client"
import { logger } from "@/lib/logger"
import { checkAndAutoCompleteTile } from "@/server/tile-completion"
import { validateMetricName } from "@/server/goal-create"
import {
  matchWomTeams,
  teamGains,
  type GainsTeam,
} from "@/lib/wom-team-matching"
import {
  requirePermissionForBingo,
  requireSession,
  actionFailure,
  type ActionFailure,
} from "@/server/authz"
import { limitAction } from "@/server/rate-limit"
import { unstable_noStore as noStore } from "next/cache"
import {
  sendDiscordWebhook,
  createGoalCompleteEmbed,
  createTileCompleteEmbed,
  getTeamHslColor,
  type GoalCompleteEmbedData,
  type TileCompleteEmbedData,
} from "@/lib/discord-webhook"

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

export async function syncTrackerProgress(
  bingoId: string
): Promise<TrackerSyncResult | ActionFailure> {
  noStore()
  try {
    // Syncing writes Team progress and may complete Tiles: managers only.
    await requirePermissionForBingo(bingoId, "board:manage")

    // 1. Get bingo
    const bingo = await db.query.bingos.findFirst({
      where: eq(bingos.id, bingoId),
      with: { event: true },
    })

    if (!bingo) return { success: false, error: "Bingo not found" }
    if (!bingo.womCompetitionId)
      return {
        success: false,
        error: "No WiseOldMan competition linked to this bingo",
      }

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
    if (!eventTilesList.length)
      return { success: false, error: "No tiles found" }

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
    const womResult = await fetchCompetitionFromWOM(bingo.womCompetitionId, [
      ...new Set(syncGoals.map((g) => g.metricName as Metric)),
    ])
    if (!womResult.success || !womResult.data) {
      return {
        success: false,
        error: womResult.error || "Failed to fetch WOM competition",
      }
    }
    const womComp = womResult.data
    await db
      .update(bingos)
      .set({ womStartsAt: womComp.startsAt, womEndsAt: womComp.endsAt })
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
    return actionFailure(error, "Failed to sync tracker progress")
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
    const limited = await limitAction("wiseOldMan", (await requireSession()).userId)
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
