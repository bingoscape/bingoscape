import "server-only"

import { WOMClient } from "@wise-old-man/utils"
import { logger } from "@/lib/logger"
import { throughWomBudget } from "@/server/wom-budget"
import { version } from "../../package.json"

/** WOM asks API users to identify themselves with a way to contact them. */
export const WOM_USER_AGENT = `Bingoscape/${version} (https://bingoscape.org; discord: ansaschubert; +https://github.com/bingoscape/bingoscape)`

const apiKey = process.env.WISEOLDMAN_API_KEY
if (!apiKey) {
  logger.warn(
    "WISEOLDMAN_API_KEY is not set: Wise Old Man calls use the lower anonymous rate limit"
  )
}

/** The one Wise Old Man client: every call goes through the shared WOM budget. */
export const womClient = new WOMClient({ apiKey, userAgent: WOM_USER_AGENT })

// The library has no transport hook, so wrap the private `fetch` of the client
// and of each sub-client (each has its own) to route requests through the
// budget, and send a real User-Agent (the library only sets `x-user-agent`).
interface Transport {
  headers: Record<string, string>
  fetch: (...args: unknown[]) => Promise<Response>
}
for (const api of [womClient, ...Object.values(womClient)]) {
  const transport = api as unknown as Transport
  if (typeof transport?.fetch !== "function") continue
  const send = transport.fetch.bind(transport)
  transport.headers["User-Agent"] = WOM_USER_AGENT
  transport.fetch = (...args) => throughWomBudget(() => send(...args))
}
