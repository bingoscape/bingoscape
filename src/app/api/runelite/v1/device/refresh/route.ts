import { NextResponse } from "next/server"
import { z } from "zod"

import { logger } from "@/lib/logger"
import { refreshDeviceTokens } from "@/server/device-link"
import { deviceTokenResponse } from "@/server/device-link-response"
import { limitRequest } from "@/server/rate-limit"

const bodySchema = z.object({ refreshToken: z.string().min(1).max(200) })

/**
 * Swaps a refresh token for a new access + refresh token pair. The old
 * refresh token is spent; presenting it again revokes the device. Refused
 * tokens answer 400 `invalid_grant`: the plugin must link again.
 */
export async function POST(req: Request) {
  const limited = await limitRequest("runeliteDeviceToken", req)
  if (limited) return limited

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", error_description: "refreshToken is required" },
      { status: 400 }
    )
  }

  try {
    return await deviceTokenResponse(
      await refreshDeviceTokens(parsed.data.refreshToken)
    )
  } catch (error) {
    logger.error({ error }, "Error refreshing device tokens")
    return NextResponse.json({ error: "server_error" }, { status: 500 })
  }
}
