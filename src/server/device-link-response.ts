import "server-only"

import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"

import { db } from "@/server/db"
import { pluginDevices, users } from "@/server/db/schema"
import type { DeviceTokenResult } from "@/server/device-link"

const ERROR_DESCRIPTIONS: Record<string, string> = {
  authorization_pending: "Waiting for the link to be approved on the website",
  slow_down: "Polling too fast; wait `interval` seconds between polls",
  expired_token: "The code expired; start linking again",
  access_denied: "The link was denied on the website",
  invalid_grant: "This code or token is not valid (any more)",
}

/**
 * The JSON answer of the token and refresh endpoints: the tokens with the
 * linked user and device, or 400 with an RFC 8628 style `error`.
 */
export async function deviceTokenResponse(
  result: DeviceTokenResult
): Promise<NextResponse> {
  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        error_description: ERROR_DESCRIPTIONS[result.error],
        ...(result.interval ? { interval: result.interval } : {}),
      },
      { status: 400 }
    )
  }
  const { tokens } = result
  const [user] = await db
    .select({
      id: users.id,
      name: users.name,
      runescapeName: users.runescapeName,
    })
    .from(users)
    .where(eq(users.id, tokens.userId))
    .limit(1)
  const [device] = await db
    .select({ id: pluginDevices.id, name: pluginDevices.name })
    .from(pluginDevices)
    .where(eq(pluginDevices.id, tokens.deviceId))
    .limit(1)
  return NextResponse.json(
    {
      tokenType: "Bearer",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      refreshExpiresIn: tokens.refreshExpiresIn,
      user: user ?? null,
      device: device ?? null,
    },
    { headers: { "Cache-Control": "no-store" } }
  )
}
