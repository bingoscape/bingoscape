import { NextResponse } from "next/server"
import { z } from "zod"

import { env } from "@/env"
import { pluginVersionOf } from "@/lib/api-auth"
import { DEVICE_LINK_PATH } from "@/lib/device-link"
import { logger } from "@/lib/logger"
import { isValidRsn } from "@/lib/rsn"
import { startDeviceAuthorization } from "@/server/device-link"
import { limitRequest } from "@/server/rate-limit"

const bodySchema = z.object({
  deviceName: z.string().optional(),
  rsn: z.string().optional(),
  accountHash: z.string().optional(),
})

/** RuneLite sends non-breaking spaces in names; anything implausible is dropped. */
function cleanRsn(value: string | undefined): string | null {
  const rsn = value?.replace(/ /g, " ").trim()
  return rsn && isValidRsn(rsn) ? rsn : null
}

function cleanDeviceName(value: string | undefined): string {
  const name = value?.trim().slice(0, 100)
  return name ? name : "RuneLite"
}

/**
 * Starts linking a RuneLite plugin (device flow). Unauthenticated: the plugin
 * shows `userCode` and opens `verificationUriComplete`; the user approves it on
 * the website while the plugin polls `/v1/device/token` with `deviceCode`.
 */
export async function POST(req: Request) {
  const limited = await limitRequest("runeliteDeviceCode", req)
  if (limited) return limited

  let body: z.infer<typeof bodySchema>
  try {
    body = bodySchema.parse(await req.json().catch(() => ({})))
  } catch {
    return NextResponse.json(
      { error: "invalid_request", error_description: "Invalid request body" },
      { status: 400 }
    )
  }

  try {
    const started = await startDeviceAuthorization({
      deviceName: cleanDeviceName(body.deviceName),
      rsn: cleanRsn(body.rsn),
      accountHash:
        body.accountHash && /^-?\d{1,20}$/.test(body.accountHash)
          ? body.accountHash
          : null,
      pluginVersion: pluginVersionOf(req),
    })
    const base = (env.NEXTAUTH_URL ?? new URL(req.url).origin).replace(/\/$/, "")
    const verificationUri = `${base}${DEVICE_LINK_PATH}`
    return NextResponse.json({
      ...started,
      verificationUri,
      verificationUriComplete: `${verificationUri}?code=${started.userCode}`,
    })
  } catch (error) {
    logger.error({ error }, "Error starting a device link")
    return NextResponse.json(
      { error: "server_error", error_description: "Could not start linking" },
      { status: 500 }
    )
  }
}
