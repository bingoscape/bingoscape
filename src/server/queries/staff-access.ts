import "server-only"

import { and, eq, isNotNull } from "drizzle-orm"

import { db } from "@/server/db"
import { eventParticipants } from "@/server/db/schema"

/**
 * The members of an Event who are in it through staff access (#268): a
 * super-admin who joined as admin from the console. Who is staff is not a
 * secret (everyone who sees the member sees the "Staff" badge); callers only
 * pass the ids on next to members they already show.
 */
export async function getStaffAccessUserIds(
  eventId: string
): Promise<string[]> {
  const rows = await db
    .select({ userId: eventParticipants.userId })
    .from(eventParticipants)
    .where(
      and(
        eq(eventParticipants.eventId, eventId),
        isNotNull(eventParticipants.elevatedBySuperAdminAt)
      )
    )
  return rows.map((row) => row.userId)
}
