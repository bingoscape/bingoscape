import { logger } from "@/lib/logger"
import {
  API_KEY_REJECTION_CODES,
  checkApiKey,
  pluginUpdateRequiredResponse,
  pluginVersionOf,
} from "@/lib/api-auth"
import { limitRequest } from "@/server/rate-limit"
import { NextResponse } from "next/server"
import { db } from "@/server/db"
import { users } from "@/server/db/schema"
import { eq } from "drizzle-orm"
import { z } from "zod"

// Verify an API key and return user information
export async function POST(req: Request) {
  // Unauthenticated by nature, so limited per client IP (stops key guessing).
  const limited = await limitRequest("runeliteAuth", req)
  if (limited) return limited
  const outdated = pluginUpdateRequiredResponse(req, { valid: false })
  if (outdated) return outdated

  try {
    // A missing or malformed JSON body is the caller's mistake (400).
    const body: unknown = await req.json().catch(() => null)

    // Validate request body
    const schema = z.object({
      apiKey: z.string().min(1),
    })

    const { apiKey } = schema.parse(body)

    // Hash lookup. The plugin shows `reason` (unknown, revoked, expired) so
    // the user knows whether to create a new key.
    const check = await checkApiKey(apiKey.trim(), {
      scope: "read",
      pluginVersion: pluginVersionOf(req),
    })
    if (!check.ok) {
      return NextResponse.json(
        {
          valid: false,
          reason: check.reason,
          code: API_KEY_REJECTION_CODES[check.reason],
        },
        { status: 401 }
      )
    }
    const key = check.key

    // Get user information
    const user = await db.query.users.findFirst({
      where: eq(users.id, key.userId),
      columns: {
        id: true,
        name: true,
        runescapeName: true,
        image: true,
      },
    })

    if (!user) {
      return NextResponse.json(
        {
          valid: false,
          reason: "unknown",
          code: API_KEY_REJECTION_CODES.unknown,
        },
        { status: 401 }
      )
    }

    return NextResponse.json({
      valid: true,
      user: {
        id: user.id,
        name: user.name,
        runescapeName: user.runescapeName,
        image: user.image,
      },
      // Legacy `bsn_` API keys still work; the plugin asks to link instead.
      credential: { kind: key.kind, deprecated: key.kind === "api_key" },
    })
  } catch (error) {
    logger.error({ error }, "Error verifying API key:", error)

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { valid: false, error: "Invalid request data" },
        { status: 400 }
      )
    }

    return NextResponse.json(
      { valid: false, error: "Failed to verify API key" },
      { status: 500 }
    )
  }
}
