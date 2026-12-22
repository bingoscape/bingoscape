import { NextResponse } from "next/server"

import { logger } from "@/lib/logger"
import { runScheduledTrackerSync } from "@/server/tracker-sync-schedule"

export const dynamic = "force-dynamic" // Ensure this is not cached

/** Coolify scheduled task, every 5 minutes: scheduled Tracker Sync. */
export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get("authorization")
    const cronSecret = process.env.CRON_SECRET

    // Fail-closed: reject if secret is not configured OR token doesn't match.
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      logger.warn("Unauthorized attempt to access cron tracker-sync route")
      return new NextResponse("Unauthorized", { status: 401 })
    }

    const summary = await runScheduledTrackerSync(new Date())
    logger.info({ ...summary }, "Cron tracker-sync completed")
    return NextResponse.json(summary, { status: summary.success ? 200 : 500 })
  } catch (error) {
    logger.error({ error }, "Error in cron tracker-sync route")
    return new NextResponse("Internal Server Error", { status: 500 })
  }
}
