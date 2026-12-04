"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"

import { logger } from "@/lib/logger"
import { getServerAuthSession } from "@/server/auth"
import { decideDeviceLink } from "@/server/device-link"

type ActionResult = { success: boolean; error?: string }

const NOT_FOUND =
  "This code was not found or has expired. Start linking again in RuneLite."

const decisionSchema = z.object({
  userCode: z.string().min(1).max(20),
  useRsn: z.boolean().optional(),
})

async function decide(
  input: unknown,
  approve: boolean
): Promise<ActionResult> {
  const session = await getServerAuthSession()
  if (!session?.user) return { success: false, error: "Unauthorized" }

  const parsed = decisionSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: NOT_FOUND }

  try {
    const result = await decideDeviceLink(session.user.id, parsed.data.userCode, {
      approve,
      useRsn: parsed.data.useRsn,
    })
    if (!result.ok) return { success: false, error: NOT_FOUND }
    revalidatePath("/profile/runelite")
    revalidatePath("/profile")
    return { success: true }
  } catch (error) {
    logger.error({ error }, "Error deciding a RuneLite device link")
    return { success: false, error: "Something went wrong. Please try again." }
  }
}

/** Links the RuneLite plugin showing `userCode` to the signed-in user. */
export async function approveDeviceLink(input: {
  userCode: string
  useRsn?: boolean
}): Promise<ActionResult> {
  return decide(input, true)
}

/** Refuses the link; the plugin stops waiting. */
export async function denyDeviceLink(input: {
  userCode: string
}): Promise<ActionResult> {
  return decide(input, false)
}
