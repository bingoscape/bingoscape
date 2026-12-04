import { and, eq, exists, inArray, or } from "drizzle-orm"
import { NextResponse } from "next/server"

import { requireApiKey } from "@/lib/api-auth"
import { buildEventActor } from "@/lib/authz/policy"
import { computeEtag, ifNoneMatchHits } from "@/lib/etag"
import { logger } from "@/lib/logger"
import { db } from "@/server/db"
import {
  eventParticipants,
  events,
  teamMembers,
  teams,
  users,
} from "@/server/db/schema"

/**
 * Who the plugin is connected as: the user, the credential (linked device or
 * legacy API key) and the user's events with their team. Answers 304 for a
 * matching `If-None-Match`, so the plugin can poll it cheaply.
 */
export async function GET(req: Request) {
  const auth = await requireApiKey(req)
  if ("response" in auth) return auth.response
  const { userId, key } = auth

  try {
    const [user] = await db
      .select({
        id: users.id,
        name: users.name,
        runescapeName: users.runescapeName,
        image: users.image,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
    if (!user) {
      return NextResponse.json(
        { error: "This API key does not exist", code: "key_unknown" },
        { status: 401 }
      )
    }

    const userEvents = await db
      .select({
        id: events.id,
        title: events.title,
        startDate: events.startDate,
        endDate: events.endDate,
        locked: events.locked,
        creatorId: events.creatorId,
        participantRole: eventParticipants.role,
      })
      .from(events)
      .leftJoin(
        eventParticipants,
        and(
          eq(eventParticipants.eventId, events.id),
          eq(eventParticipants.userId, userId)
        )
      )
      .where(
        or(
          eq(events.creatorId, userId),
          exists(
            db
              .select({ one: eventParticipants.userId })
              .from(eventParticipants)
              .where(
                and(
                  eq(eventParticipants.eventId, events.id),
                  eq(eventParticipants.userId, userId)
                )
              )
          )
        )
      )
      .orderBy(events.createdAt)

    const eventIds = userEvents.map((e) => e.id)
    const userTeams = eventIds.length
      ? await db
          .select({ id: teams.id, name: teams.name, eventId: teams.eventId })
          .from(teams)
          .innerJoin(teamMembers, eq(teamMembers.teamId, teams.id))
          .where(
            and(eq(teamMembers.userId, userId), inArray(teams.eventId, eventIds))
          )
      : []
    const teamByEvent = new Map(userTeams.map((t) => [t.eventId, t]))

    const body = {
      user,
      credential: {
        kind: key.kind,
        id: key.keyId,
        name: key.name,
        // Legacy `bsn_` API keys still work; the plugin asks to link instead.
        deprecated: key.kind === "api_key",
      },
      events: userEvents.map((event) => {
        const team = teamByEvent.get(event.id)
        return {
          id: event.id,
          title: event.title,
          startDate: event.startDate,
          endDate: event.endDate,
          locked: event.locked,
          role:
            buildEventActor({
              userId,
              eventId: event.id,
              creatorId: event.creatorId,
              participantRole: event.participantRole ?? null,
            }).role ?? "participant",
          team: team ? { id: team.id, name: team.name } : null,
        }
      }),
    }

    const etag = computeEtag(body)
    const headers = { ETag: etag, "Cache-Control": "private, no-cache" }
    if (ifNoneMatchHits(req.headers.get("If-None-Match"), etag)) {
      return new NextResponse(null, { status: 304, headers })
    }
    return NextResponse.json(body, { headers })
  } catch (error) {
    logger.error({ error }, "Error loading /v1/me")
    return NextResponse.json(
      { error: "Failed to load your account" },
      { status: 500 }
    )
  }
}
