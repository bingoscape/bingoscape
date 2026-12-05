import { NextResponse } from "next/server"
import { z } from "zod"

import { bearerKey } from "@/lib/api-auth"
import { logger } from "@/lib/logger"
import { revokeDeviceByToken } from "@/server/device-link"
import { limitRequest } from "@/server/rate-limit"

const bodySchema = z
  .object({ refreshToken: z.string().min(1).max(200).optional() })
  .nullable()

/**
 * "Unlink" in the plugin: ends the link of the device that holds the refresh
 * token in the body (or the access token in `Authorization`, which may be
 * expired). Like RFC 7009 it answers 200 for a token it does not know
 * (`revoked: false`), so it tells a caller nothing about other tokens.
 */
export async function POST(req: Request) {
  const limited = await limitRequest("runeliteDeviceToken", req)
  if (limited) return limited

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  const token =
    (parsed.success ? parsed.data?.refreshToken : undefined) ?? bearerKey(req)
  if (!token) {
    return NextResponse.json(
      {
        error: "invalid_request",
        error_description: "refreshToken or an access token is required",
      },
      { status: 400 }
    )
  }

  try {
    return NextResponse.json({ revoked: await revokeDeviceByToken(token) })
  } catch (error) {
    logger.error({ error }, "Error revoking a device from the plugin")
    return NextResponse.json({ error: "server_error" }, { status: 500 })
  }
}
