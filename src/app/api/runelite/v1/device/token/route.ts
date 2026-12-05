import { NextResponse } from "next/server"
import { z } from "zod"

import { logger } from "@/lib/logger"
import { pollDeviceToken } from "@/server/device-link"
import { deviceTokenResponse } from "@/server/device-link-response"
import { limitRequest } from "@/server/rate-limit"

const bodySchema = z.object({ deviceCode: z.string().min(1).max(200) })

/**
 * The plugin polls this every `interval` seconds with its device code. Until
 * the user approves it answers 400 `authorization_pending` (or `slow_down`,
 * `expired_token`, `access_denied`, `invalid_grant`, as in RFC 8628); then the
 * tokens, once.
 */
export async function POST(req: Request) {
  const limited = await limitRequest("runeliteDeviceToken", req)
  if (limited) return limited

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", error_description: "deviceCode is required" },
      { status: 400 }
    )
  }

  try {
    return await deviceTokenResponse(await pollDeviceToken(parsed.data.deviceCode))
  } catch (error) {
    logger.error({ error }, "Error polling a device link")
    return NextResponse.json({ error: "server_error" }, { status: 500 })
  }
}
