"use server"

import { db } from "@/server/db"
import { logger } from "@/lib/logger"
import { users } from "@/server/db/schema"
import { eq } from "drizzle-orm"
import { authenticatedAction } from "@/lib/safe-action"
import { z } from "zod"
import { UserFacingError } from "@/lib/user-facing-error"
import { RSN_MAX_LENGTH, RSN_PATTERN } from "@/lib/rsn"

const updateProfileSchema = z.object({
  id: z.string(),
  runescapeName: z.string()
    .max(RSN_MAX_LENGTH, "Runescape name must be at most 12 characters")
    .regex(
      RSN_PATTERN,
      "Runescape name may only contain letters, numbers, spaces, hyphens and underscores"
    )
    .nullable()
    .optional()
    .transform(val => val === "" ? null : val),
})

export const updateProfile = authenticatedAction
  .schema(updateProfileSchema)
  .action(async ({ parsedInput: { id, runescapeName }, ctx: { user } }) => {
    // Ensure the user is only updating their own profile
    if (user.id !== id) {
      throw new UserFacingError("Unauthorized to update this profile")
    }

    try {
      await db
        .update(users)
        .set({
          runescapeName: runescapeName || null,
        })
        .where(eq(users.id, id))

      return { success: true }
    } catch (error) {
      logger.error({ error }, "Error updating profile:", error)
      throw new UserFacingError("Failed to update profile")
    }
  })
