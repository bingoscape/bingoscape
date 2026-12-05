import "server-only"

import { createHash } from "crypto"
import { and, asc, eq } from "drizzle-orm"

import { db } from "@/server/db"
import {
  bingos,
  images,
  submissions,
  teamTileSubmissions,
  tiles,
} from "@/server/db/schema"

/** SHA-256 (hex) of a screenshot's bytes, stored in `images.content_hash`. */
export function imageContentHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

/**
 * The first submission of the event whose screenshot has these exact bytes,
 * or null. Any team and any submitter count: a screenshot proves one drop.
 */
export async function findSubmissionWithImage(
  eventId: string,
  contentHash: string,
  ex: Pick<typeof db, "select"> = db
): Promise<string | null> {
  const [row] = await ex
    .select({ id: submissions.id })
    .from(images)
    .innerJoin(submissions, eq(submissions.imageId, images.id))
    .innerJoin(
      teamTileSubmissions,
      eq(teamTileSubmissions.id, submissions.teamTileSubmissionId)
    )
    .innerJoin(tiles, eq(tiles.id, teamTileSubmissions.tileId))
    .innerJoin(bingos, eq(bingos.id, tiles.bingoId))
    .where(and(eq(images.contentHash, contentHash), eq(bingos.eventId, eventId)))
    .orderBy(asc(submissions.createdAt), asc(submissions.id))
    .limit(1)
  return row?.id ?? null
}
