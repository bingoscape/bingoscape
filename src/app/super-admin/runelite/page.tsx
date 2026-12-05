import type { Metadata } from "next"
import Link from "next/link"

import { GameAccountLookup } from "@/components/super-admin/game-account-lookup"
import { PageHeader } from "@/components/super-admin/page-header"
import { RuneliteMetricsReport } from "@/components/super-admin/runelite-metrics-report"
import { requireSuperAdmin } from "@/lib/super-admin"
import { cn } from "@/lib/utils"
import { ACCOUNT_HASH_PATTERN } from "@/lib/auto-submission"
import { getRuneliteMetrics } from "@/server/runelite-metrics"
import { findGameAccount } from "@/server/super-admin/queries"

export const metadata: Metadata = { title: "RuneLite - Super admin" }

const RANGES = [7, 30, 90] as const
const DAY_MS = 24 * 60 * 60 * 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface PageProps {
  searchParams: Promise<{ days?: string; event?: string; account?: string }>
}

/**
 * How the RuneLite plugin connection is doing: linking, account matching,
 * approvals, duplicates and API load over the last 7/30/90 days, optionally
 * for one event (`?event=<id>`), and the game account lookup
 * (`?account=<hash>`) to settle disputes. The legacy-key cut-over criteria in
 * `docs/agents/plugin-connection/HANDOFF-PHASE-3.md` are read from here.
 */
export default async function RuneliteMetricsPage({ searchParams }: PageProps) {
  await requireSuperAdmin()
  const params = await searchParams
  const days = RANGES.find((d) => String(d) === params.days) ?? 30
  const eventId =
    params.event && UUID.test(params.event) ? params.event : undefined
  const until = new Date()
  const accountHash = params.account?.trim() ?? ""
  const [metrics, accountRows] = await Promise.all([
    getRuneliteMetrics({
      since: new Date(until.getTime() - days * DAY_MS),
      until,
      eventId,
    }),
    accountHash && ACCOUNT_HASH_PATTERN.test(accountHash)
      ? findGameAccount(accountHash)
      : Promise.resolve(accountHash ? [] : null),
  ])

  return (
    <>
      <PageHeader
        title="RuneLite"
        description={`Plugin connection over the last ${days} days${eventId ? " for one event" : ""}.`}
      />
      <nav aria-label="Range" className="mb-6 flex gap-2 text-sm">
        {RANGES.map((d) => (
          <Link
            key={d}
            href={`/super-admin/runelite?days=${d}${eventId ? `&event=${eventId}` : ""}`}
            aria-current={d === days ? "page" : undefined}
            className={cn(
              "rounded border px-2 py-1",
              d === days && "bg-primary text-primary-foreground"
            )}
          >
            {d} days
          </Link>
        ))}
      </nav>
      <RuneliteMetricsReport metrics={metrics} />
      <GameAccountLookup
        accountHash={accountHash}
        rows={
          accountRows?.map((row) => ({
            userId: row.userId,
            userName: row.userName,
            runescapeName: row.runescapeName,
            lastRsn: row.lastRsn,
            linked: row.linked,
            lastSeenAt: row.lastSeenAt.toISOString(),
            unlinkedAt: row.unlinkedAt?.toISOString() ?? null,
            unlinkedByName: row.unlinkedByName,
          })) ?? null
        }
      />
    </>
  )
}
