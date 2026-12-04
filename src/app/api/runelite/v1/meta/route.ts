import { NextResponse } from "next/server"

import {
  MIN_PLUGIN_VERSION,
  RUNELITE_API_VERSION,
  RUNELITE_FEATURES,
} from "@/lib/runelite-api"

/** What the server supports; unauthenticated, the plugin asks before anything else. */
export function GET() {
  return NextResponse.json(
    {
      apiVersion: RUNELITE_API_VERSION,
      minPluginVersion: MIN_PLUGIN_VERSION,
      features: RUNELITE_FEATURES,
    },
    { headers: { "Cache-Control": "public, max-age=300" } }
  )
}
