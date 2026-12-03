import type { MetadataRoute } from "next"

import { isNoindex } from "@/lib/noindex"

// Rendered per request: NOINDEX is a runtime setting of the environment, and
// one image serves both staging and production.
export const dynamic = "force-dynamic"

export default function robots(): MetadataRoute.Robots {
  if (isNoindex()) return { rules: { userAgent: "*", disallow: "/" } }
  return { rules: { userAgent: "*", allow: "/" } }
}
