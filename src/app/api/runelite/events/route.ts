import { buildEventActor } from "@/lib/authz/policy"
import { NextResponse } from "next/server"
import { logger } from "@/lib/logger"
import { db } from "@/server/db"
import {
  eventParticipants,
  events,
  teamMembers,
} from "@/server/db/schema"
import { eq } from "drizzle-orm"
import { requireApiKey } from "@/lib/api-auth"
import { formatBingoData } from "@/lib/bingo-formatter"

// Get all events for the authenticated user
export async function GET(req: Request) {
  // Validate API key from Authorization header
  const auth = await requireApiKey(req)
  if ("response" in auth) return auth.response
  const userId = auth.userId

  try {
    // Get all events where the user is a participant or creator
    const userEvents = await db.query.events.findMany({
      where: (events, { or, eq, exists, and }) =>
        or(
          eq(events.creatorId, userId),
          exists(
            db
              .select()
              .from(eventParticipants)
              .where(
                and(
                  eq(eventParticipants.eventId, events.id),
                  eq(eventParticipants.userId, userId)
                )
              )
          )
        ),
      with: {
        eventParticipants: {
          where: eq(eventParticipants.userId, userId),
        },
        clan: true,
        bingos: {
          where: (bingos, { eq }) => eq(bingos.visible, true),
        },
      },
      orderBy: events.createdAt,
    })

    // The user's team in every event, in one query (not one per event).
    const eventIds = userEvents.map((e) => e.id)
    const userTeams = eventIds.length
      ? await db.query.teams.findMany({
          where: (teams, { exists, and, eq, inArray }) =>
            and(
              inArray(teams.eventId, eventIds),
              exists(
                db
                  .select()
                  .from(teamMembers)
                  .where(
                    and(
                      eq(teamMembers.teamId, teams.id),
                      eq(teamMembers.userId, userId)
                    )
                  )
              )
            ),
          with: {
            teamMembers: {
              with: {
                user: {
                  columns: {
                    runescapeName: true,
                  },
                },
              },
            },
          },
        })
      : []
    const teamByEvent = new Map(userTeams.map((team) => [team.eventId, team]))

    const eventsWithTeams = await Promise.all(
      userEvents.map(async (eventData) => {
        const userTeam = teamByEvent.get(eventData.id)

        // Process each bingo to get the correct tiles and data
        const processedBingos = await Promise.all(
          eventData.bingos.map(async (bingo) => {
            return await formatBingoData(bingo, userTeam ?? null, { userId })
          })
        )

        return {
          id: eventData.id,
          title: eventData.title,
          description: eventData.description,
          startDate: eventData.startDate,
          endDate: eventData.endDate,
          createdAt: eventData.createdAt,
          updatedAt: eventData.updatedAt,
          locked: eventData.locked,
          public: eventData.public,
          basePrizePool: eventData.basePrizePool,
          minimumBuyIn: eventData.minimumBuyIn,
          clan: eventData.clan,
          role:
            buildEventActor({
              userId,
              eventId: eventData.id,
              creatorId: eventData.creatorId,
              participantRole: eventData.eventParticipants[0]?.role ?? null,
            }).role ?? "participant",
          userTeam: !!userTeam
            ? {
                name: userTeam.name,
                members: userTeam.teamMembers.map((member) => ({
                  isLeader: member.isLeader,
                  runescapeName: member.user.runescapeName,
                })),
              }
            : null,
          bingos: processedBingos,
        }
      })
    )

    return NextResponse.json(
      eventsWithTeams.filter((event) => event.bingos.length > 0)
    )
  } catch (error) {
    logger.error({ error }, "Error fetching events:", error)
    return NextResponse.json(
      { error: "Failed to fetch events" },
      { status: 500 }
    )
  }
}
