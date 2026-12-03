import { and, eq, inArray, notInArray } from "drizzle-orm"

import { MANAGER_ROLES } from "@/lib/authz/roles"
import { db } from "@/server/db"
import { eventParticipants, notifications } from "@/server/db/schema"

type Executor = Pick<typeof db, "select" | "insert">

/**
 * Notifies every admin and management member of the Event (the owner is an
 * admin). `tileId` / `teamId` are null for an Event-level notification.
 *
 * Intentionally not a "use server" module: it is called by other server code
 * after that code authorized the caller, and must not be callable from the
 * client.
 */
export async function createNotification(
  eventId: string,
  tileId: string | null,
  teamId: string | null,
  message: string,
  options: {
    /** Members who get no notification (e.g. the one who caused it). */
    excludeUserIds?: readonly string[]
    /** Write in the caller's transaction. */
    tx?: Executor
  } = {}
) {
  const executor = options.tx ?? db
  const excluded = options.excludeUserIds ?? []
  const usersToNotify = await executor
    .select({ userId: eventParticipants.userId })
    .from(eventParticipants)
    .where(
      and(
        eq(eventParticipants.eventId, eventId),
        inArray(eventParticipants.role, [...MANAGER_ROLES]),
        excluded.length > 0
          ? notInArray(eventParticipants.userId, [...excluded])
          : undefined
      )
    )
  if (usersToNotify.length === 0) return

  await executor.insert(notifications).values(
    usersToNotify.map((user) => ({
      userId: user.userId,
      eventId,
      tileId,
      teamId,
      message,
    }))
  )
}
