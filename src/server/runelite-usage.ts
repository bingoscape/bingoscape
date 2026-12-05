import "server-only"

import { sql } from "drizzle-orm"

import { logger } from "@/lib/logger"
import { db } from "@/server/db"
import { runeliteUsageHourly } from "@/server/db/schema"

const HOUR_MS = 60 * 60 * 1000

/**
 * Counts one authenticated RuneLite request in `runelite_usage_hourly` (one
 * upsert). Telemetry only: a failure is logged and never fails the request.
 */
export async function recordRuneliteUsage(usage: {
  userId: string
  kind: "api_key" | "device"
  pluginVersion: string | null
  now?: Date
}): Promise<void> {
  const now = usage.now ?? new Date()
  const hour = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS)
  try {
    await db
      .insert(runeliteUsageHourly)
      .values({
        hour,
        userId: usage.userId,
        credentialKind: usage.kind,
        pluginVersion: usage.pluginVersion ?? "",
        requests: 1,
      })
      .onConflictDoUpdate({
        target: [
          runeliteUsageHourly.hour,
          runeliteUsageHourly.userId,
          runeliteUsageHourly.credentialKind,
          runeliteUsageHourly.pluginVersion,
        ],
        set: { requests: sql`${runeliteUsageHourly.requests} + 1` },
      })
  } catch (error) {
    logger.warn({ error }, "Could not record RuneLite usage")
  }
}
