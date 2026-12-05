import { NextResponse } from "next/server"

import {
  RUNELITE_API_VERSION,
  RUNELITE_FEATURES,
  runeliteVersionPolicy,
} from "@/lib/runelite-api"

/**
 * What the server supports; unauthenticated, the plugin asks before anything
 * else. A plugin older than `minPluginVersion` shows "update required";
 * `minPluginVersionEnforced` says whether the server also refuses it (426).
 */
export function GET() {
  const policy = runeliteVersionPolicy()
  return NextResponse.json(
    {
      apiVersion: RUNELITE_API_VERSION,
      minPluginVersion: policy.minPluginVersion,
      minPluginVersionEnforced: policy.enforced,
      features: RUNELITE_FEATURES,
    },
    { headers: { "Cache-Control": "public, max-age=300" } }
  )
}
