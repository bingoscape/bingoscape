import { NextResponse } from "next/server"
import { logger } from "@/lib/logger"
import { db } from "@/server/db"
import {
  tiles,
  users,
  teamTileSubmissions,
  submissions,
  images,
  teamMembers,
  discordWebhooks,
} from "@/server/db/schema"
import { eq, and, sql } from "drizzle-orm"
import { requireApiKey } from "@/lib/api-auth"
import {
  assertCanSubmit,
  SubmissionRejectedError,
} from "@/lib/submission-guard"
import { limitRequest } from "@/server/rate-limit"
import { can } from "@/lib/authz/policy"
import { getApiActor } from "@/server/authz/api"
import { nanoid } from "nanoid"
import fs from "fs/promises"
import path from "path"
import {
  createSubmissionEmbed,
  sendDiscordWebhook,
} from "@/lib/discord-webhook"
import { formatBingoData } from "@/lib/bingo-formatter"
import { isBlindBoard } from "@/server/blind-board"
import { hasEventStarted } from "@/lib/event-status"
import { getTierLockForSubmit, tierLockedBody } from "@/server/tier-progression"
import {
  findSubmissionWithImage,
  imageContentHash,
} from "@/server/submission-images"

const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads")

// Ensure upload directory exists
async function ensureUploadDir() {
  try {
    await fs.access(UPLOAD_DIR)
  } catch {
    await fs.mkdir(UPLOAD_DIR, { recursive: true })
  }
}

// Submit an image for a specific tile
export async function POST(
  req: Request,
  props: { params: Promise<{ tileId: string }> }
) {
  const params = await props.params
  // Validate API key from Authorization header
  const auth = await requireApiKey(req, "submit")
  if ("response" in auth) return auth.response
  const userId = auth.userId
  const limited = await limitRequest("upload", req, userId)
  if (limited) return limited

  const { tileId } = params

  try {
    // Parse the multipart form data
    const formData = await req.formData()
    const image = formData.get("image") as File

    if (!image) {
      return NextResponse.json({ error: "No image provided" }, { status: 400 })
    }

    // Get the tile to check bingo and event access
    const tile = await db.query.tiles.findFirst({
      where: eq(tiles.id, tileId),
      with: {
        bingo: {
          with: {
            event: true,
          },
        },
        teamTileSubmissions: true,
      },
    })

    if (!tile) {
      return NextResponse.json({ error: "Tile not found" }, { status: 404 })
    }

    // The caller must take part in the Event (the same actor loader as the
    // web app: the creator counts as admin).
    const apiActor = await getApiActor(userId, tile.bingo.eventId)
    if (apiActor.status !== "ok" || apiActor.actor.role === null) {
      return NextResponse.json(
        { error: "Not a participant in this event" },
        { status: 403 }
      )
    }
    const participant = {
      user: await db.query.users.findFirst({
        where: eq(users.id, userId),
        columns: { id: true, name: true, runescapeName: true },
      }),
    }

    // The Tiles of a battleship board are blind until its Event starts: they
    // look like missing Tiles to everybody but the Event's managers.
    const callerIsManager = can(apiActor.actor, "board:view-secret")
    if (
      isBlindBoard({
        bingoType: tile.bingo.bingoType,
        startDate: tile.bingo.event.startDate,
        isManager: callerIsManager,
      })
    ) {
      return NextResponse.json(
        { error: "Tile not found", code: "BOARD_BLIND" },
        { status: 404 }
      )
    }

    // Nobody shoots before the start, not even a manager the blind check lets
    // through: an early hit or miss would show where the opponent's ships are.
    if (
      tile.bingo.bingoType === "battleship" &&
      !hasEventStarted(tile.bingo.event.startDate)
    ) {
      return NextResponse.json(
        {
          error:
            "This battleship board can only be played once the event has started",
          code: "EVENT_NOT_STARTED",
        },
        { status: 403 }
      )
    }

    // Get user's team for this event
    const userTeam = await db.query.teams.findFirst({
      where: (teams, { exists, and, eq }) =>
        and(
          eq(teams.eventId, tile.bingo.eventId),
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

    if (!userTeam) {
      return NextResponse.json(
        { error: "You are not assigned to a team in this event" },
        { status: 403 }
      )
    }

    // Locked Board, file type and size: the gate shared with the manual
    // submit action (src/lib/submission-guard.ts).
    try {
      assertCanSubmit({ board: tile.bingo, file: image })
    } catch (error) {
      if (error instanceof SubmissionRejectedError) {
        return NextResponse.json(
          { error: error.message, code: error.code },
          { status: error.status }
        )
      }
      throw error
    }

    const tierLock = await getTierLockForSubmit(
      db,
      tile,
      tile.bingo.bingoType,
      userTeam.id
    )
    if (tierLock) {
      return NextResponse.json(tierLockedBody(tierLock), { status: 403 })
    }

    const teamSubmissionForTile = tile.teamTileSubmissions.find(
      (submission) => submission.teamId === userTeam.id
    )
    if (
      !!teamSubmissionForTile &&
      teamSubmissionForTile.status === "completed"
    ) {
      return NextResponse.json(
        { error: "Your submission has already been approved!" },
        { status: 423 }
      )
    }

    // Ensure the upload directory exists
    await ensureUploadDir()

    // Generate a unique filename
    const filename = `${nanoid()}`
    const filePath = path.join(UPLOAD_DIR, filename)

    // Write the file to the server
    const buffer = Buffer.from(await image.arrayBuffer())
    await fs.writeFile(filePath, buffer)

    // Calculate the relative path for storage and serving
    const relativePath = path.join("/uploads", filename).replace(/\\/g, "/")

    // Flag a screenshot already used in this event for the reviewers.
    const contentHash = imageContentHash(buffer)
    const duplicateImageOf = await findSubmissionWithImage(
      tile.bingo.eventId,
      contentHash
    )

    // Create or update the submission in the database
    await db.transaction(async (tx) => {
      // Get or create teamTileSubmission
      const [teamTileSubmission] = await tx
        .insert(teamTileSubmissions)
        .values({
          tileId,
          teamId: userTeam.id,
          status: "incomplete",
        })
        .onConflictDoUpdate({
          target: [teamTileSubmissions.tileId, teamTileSubmissions.teamId],
          set: {
            updatedAt: new Date(),
            // CRITICAL: Option B - do not downgrade status if already completed
          },
        })
        .returning()

      // Insert the image record
      const [insertedImage] = await tx
        .insert(images)
        .values({
          path: relativePath,
          contentHash,
        })
        .returning()

      // Insert the submission record
      const [insertedSubmission] = await tx
        .insert(submissions)
        .values({
          teamTileSubmissionId: teamTileSubmission!.id,
          submittedBy: userId,
          imageId: insertedImage!.id,
          duplicateOfSubmissionId: duplicateImageOf,
        })
        .returning({
          id: submissions.id,
          createdAt: submissions.createdAt,
        })

      return {
        submission: insertedSubmission,
        teamTileSubmission: teamTileSubmission,
      }
    })

    // Create a notification for admin and management users
    // This would typically be handled by your existing notification system

    // Send Discord webhook notifications
    try {
      // Get active Discord webhooks for this event
      const activeWebhooks = await db.query.discordWebhooks.findMany({
        where: and(
          eq(discordWebhooks.eventId, tile.bingo.eventId),
          eq(discordWebhooks.isActive, true)
        ),
      })

      if (activeWebhooks.length > 0 && participant) {
        // Get submission count for this team/tile combination
        const submissionCount = await db
          .select({ count: sql<number>`count(*)` })
          .from(submissions)
          .innerJoin(
            teamTileSubmissions,
            eq(submissions.teamTileSubmissionId, teamTileSubmissions.id)
          )
          .where(
            and(
              eq(teamTileSubmissions.tileId, tileId),
              eq(teamTileSubmissions.teamId, userTeam.id)
            )
          )

        const count = submissionCount[0]?.count ?? 1

        // Generate team color
        const teamColor = `hsl(${(userTeam.name.charCodeAt(0) * 10) % 360}, 70%, 50%)`

        const embedData = {
          userName: participant.user?.name ?? "Unknown",
          runescapeName: participant.user?.runescapeName ?? null,
          teamName: userTeam.name,
          tileName: tile.title,
          tileDescription: tile.description,
          eventTitle: tile.bingo.event.title,
          bingoTitle: tile.bingo.title,
          submissionCount: count,
          teamColor,
        }

        const embed = createSubmissionEmbed(embedData)

        // Prepare the image file for Discord attachment
        const imageExtension = image.name.split(".").pop() ?? "png"
        const discordFileName = `submission_${nanoid()}.${imageExtension}`

        // Send to all active webhooks
        const webhookPromises = activeWebhooks.map((webhook) =>
          sendDiscordWebhook(webhook.webhookUrl, {
            embeds: [embed],
            files: [
              {
                attachment: buffer,
                name: discordFileName,
              },
            ],
          })
        )

        await Promise.allSettled(webhookPromises)
      }
    } catch (discordError) {
      // Log Discord errors but don't fail the submission
      logger.error({ error: discordError }, "Discord webhook error")
    }

    // Format the response using shared utility
    const formattedBingo = await formatBingoData(tile.bingo, userTeam ?? null, {
      userId,
    })

    // A plain image submission never completes a Tile, so it opens no Tier
    // and fires no shot.
    return NextResponse.json({
      ...formattedBingo,
      tierUnlocked: null,
      shot: null,
    })
  } catch (error) {
    logger.error({ error }, "Error submitting image")
    return NextResponse.json(
      { error: "Failed to submit image" },
      { status: 500 }
    )
  }
}
