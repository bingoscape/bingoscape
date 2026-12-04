"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"

import { logger } from "@/lib/logger"
import { getServerAuthSession } from "@/server/auth"
import { limitAction } from "@/server/rate-limit"
import {
  decideDeviceLink,
  deviceLinkStatusFor,
  revokeDeviceForUser,
  type DeviceLinkStatus,
} from "@/server/device-link"

type ActionResult = { success: boolean; error?: string; code?: string }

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

  // Every attempt counts, so guessing codes runs out quickly.
  const limited = await limitAction("runeliteLinkCode", session.user.id)
  if (limited) return limited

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

/**
 * Where the link with `userCode` stands, polled by the link page while it
 * waits for the plugin. A link of another user reads as `not_found`.
 */
export async function deviceLinkStatus(input: {
  userCode: string
}): Promise<{ status: DeviceLinkStatus }> {
  const session = await getServerAuthSession()
  if (!session?.user || typeof input?.userCode !== "string") {
    return { status: "not_found" }
  }
  try {
    return { status: await deviceLinkStatusFor(session.user.id, input.userCode) }
  } catch (error) {
    logger.error({ error }, "Error reading a RuneLite device link status")
    return { status: "not_found" }
  }
}

const revokeSchema = z.object({ deviceId: z.string().uuid() })

/** Unlinks one of the user's RuneLite devices; its tokens stop working at once. */
export async function revokeDevice(input: {
  deviceId: string
}): Promise<ActionResult> {
  const session = await getServerAuthSession()
  if (!session?.user) return { success: false, error: "Unauthorized" }
  const parsed = revokeSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: "Device not found" }
  try {
    const revoked = await revokeDeviceForUser(session.user.id, parsed.data.deviceId)
    if (!revoked) return { success: false, error: "Device not found" }
    revalidatePath("/profile/runelite")
    return { success: true }
  } catch (error) {
    logger.error({ error }, "Error revoking a RuneLite device")
    return { success: false, error: "Something went wrong. Please try again." }
  }
}
