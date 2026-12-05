import "server-only"

import {
  and,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm"

import { db } from "@/server/db"
import {
  apiKeys,
  deviceAuthorizations,
  eventParticipants,
  events,
  pluginDevices,
  runeliteUsageHourly,
  submissions,
  teams,
  teamTileSubmissions,
  users,
} from "@/server/db/schema"

/**
 * Measurements of the RuneLite connection for the super admin report
 * (`/super-admin/runelite`): how fast and how many people link, how often the
 * game account and RSN match, auto vs manual approvals and reversals,
 * duplicate screenshots and API load. Everything is read from existing tables
 * plus `runelite_usage_hourly`; nothing is precomputed.
 */

export interface RuneliteMetricsQuery {
  since: Date
  until: Date
  /** Only this event's participants and submissions. */
  eventId?: string
}

export interface RuneliteMetrics {
  linking: {
    /** Device links started (scoped to an event: only decided ones, they carry the user). */
    started: number
    linked: number
    denied: number
    medianSecondsToLink: number | null
    p90SecondsToLink: number | null
  }
  /** Participants of the event (or of every event running in the range). */
  participants: {
    total: number
    linkedDevice: number
    legacyKeyOnly: number
    notConnected: number
  }
  accounts: {
    autoSubmissions: number
    withAccountHash: number
    /** `submissions.account_link_status` counts (only statuses that occur). */
    linkStatus: Record<string, number>
    /** Auto-submissions with both a plugin RSN and a profile RSN... */
    withBothRsns: number
    /** ...of which the two are the same name (`normalizeRsn` rules). */
    rsnMatches: number
  }
  approvals: {
    /** Approved by the auto-submission route without a reviewer. */
    autoApproved: number
    /** Auto-approved, but no longer approved (a reviewer took it back). */
    autoReversed: number
    /** Approved by a reviewer. */
    manualApproved: number
    /** Why goal-matched auto-submissions were left for review. */
    reviewReasons: Record<string, number>
  }
  duplicates: { submissions: number; duplicates: number }
  requests: {
    total: number
    userHours: number
    avgPerUserHour: number | null
    p95PerUserHour: number | null
    maxPerUserHour: number | null
    byCredential: Record<string, number>
    /** `version` null: no `X-BingoScape-Plugin` header (old plugin or a script). */
    byPluginVersion: { version: string | null; requests: number }[]
  }
}

/** SQL mirror of `normalizeRsn` (`@/lib/rsn`): lower case, separators as one space. */
function normalizedRsn(column: SQL | typeof users.runescapeName) {
  return sql`btrim(regexp_replace(lower(${column}), '[[:space:] _-]+', ' ', 'g'))`
}

function count(value: unknown): number {
  return Number(value ?? 0)
}

function seconds(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value)
}

export async function getRuneliteMetrics(
  query: RuneliteMetricsQuery
): Promise<RuneliteMetrics> {
  const { since, until, eventId } = query

  // The participants in scope.
  const participantEvents = eventId
    ? eq(eventParticipants.eventId, eventId)
    : and(lt(events.startDate, until), gte(events.endDate, since))
  const participantRows = await db
    .selectDistinct({ userId: eventParticipants.userId })
    .from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .where(participantEvents)
  const participantIds = participantRows.map((r) => r.userId)

  const participants = await participantSummary(participantIds, until)
  const linking = await linkingSummary(
    since,
    until,
    eventId ? participantIds : null
  )
  const submissionScope = and(
    gte(submissions.createdAt, since),
    lt(submissions.createdAt, until),
    eventId ? eq(teams.eventId, eventId) : undefined
  )
  const [accounts, approvals, duplicates] = await Promise.all([
    accountSummary(submissionScope),
    approvalSummary(submissionScope),
    duplicateSummary(submissionScope),
  ])
  const requests = await requestSummary(
    since,
    until,
    eventId ? participantIds : null
  )

  return { linking, participants, accounts, approvals, duplicates, requests }
}

async function participantSummary(
  userIds: string[],
  now: Date
): Promise<RuneliteMetrics["participants"]> {
  if (userIds.length === 0) {
    return { total: 0, linkedDevice: 0, legacyKeyOnly: 0, notConnected: 0 }
  }
  const withDevice = new Set(
    (
      await db
        .selectDistinct({ userId: pluginDevices.userId })
        .from(pluginDevices)
        .where(
          and(
            inArray(pluginDevices.userId, userIds),
            isNull(pluginDevices.revokedAt)
          )
        )
    ).map((r) => r.userId)
  )
  const withKey = new Set(
    (
      await db
        .selectDistinct({ userId: apiKeys.userId })
        .from(apiKeys)
        .where(
          and(
            inArray(apiKeys.userId, userIds),
            isNull(apiKeys.revokedAt),
            or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, now))
          )
        )
    ).map((r) => r.userId)
  )
  const legacyKeyOnly = [...withKey].filter((id) => !withDevice.has(id)).length
  return {
    total: userIds.length,
    linkedDevice: withDevice.size,
    legacyKeyOnly,
    notConnected: userIds.length - withDevice.size - legacyKeyOnly,
  }
}

async function linkingSummary(
  since: Date,
  until: Date,
  userIds: string[] | null
): Promise<RuneliteMetrics["linking"]> {
  if (userIds && userIds.length === 0) {
    return {
      started: 0,
      linked: 0,
      denied: 0,
      medianSecondsToLink: null,
      p90SecondsToLink: null,
    }
  }
  const linked = sql`${deviceAuthorizations.status} in ('approved', 'consumed')`
  const toLink = sql`extract(epoch from ${deviceAuthorizations.decidedAt} - ${deviceAuthorizations.createdAt})`
  const [row] = await db
    .select({
      started: sql<number>`count(*)`,
      linked: sql<number>`count(*) filter (where ${linked})`,
      denied: sql<number>`count(*) filter (where ${deviceAuthorizations.status} = 'denied')`,
      median: sql<
        number | null
      >`percentile_cont(0.5) within group (order by ${toLink}) filter (where ${linked})`,
      p90: sql<
        number | null
      >`percentile_cont(0.9) within group (order by ${toLink}) filter (where ${linked})`,
    })
    .from(deviceAuthorizations)
    .where(
      and(
        gte(deviceAuthorizations.createdAt, since),
        lt(deviceAuthorizations.createdAt, until),
        userIds ? inArray(deviceAuthorizations.userId, userIds) : undefined
      )
    )
  return {
    started: count(row?.started),
    linked: count(row?.linked),
    denied: count(row?.denied),
    medianSecondsToLink: seconds(row?.median),
    p90SecondsToLink: seconds(row?.p90),
  }
}

function scopedSubmissions<T extends Record<string, unknown>>(
  columns: T,
  scope: SQL | undefined
) {
  return db
    .select(columns as never)
    .from(submissions)
    .innerJoin(
      teamTileSubmissions,
      eq(teamTileSubmissions.id, submissions.teamTileSubmissionId)
    )
    .innerJoin(teams, eq(teams.id, teamTileSubmissions.teamId))
    .innerJoin(users, eq(users.id, submissions.submittedBy))
    .where(scope)
}

async function accountSummary(
  scope: SQL | undefined
): Promise<RuneliteMetrics["accounts"]> {
  const auto = and(scope, eq(submissions.isAutoSubmission, true))
  const bothRsns = sql`${normalizedRsn(sql`${submissions.pluginAccountName}`)} <> '' and ${normalizedRsn(users.runescapeName)} <> ''`
  const [totals] = (await scopedSubmissions(
    {
      autoSubmissions: sql<number>`count(*)`,
      withAccountHash: sql<number>`count(*) filter (where ${submissions.pluginAccountHash} is not null)`,
      withBothRsns: sql<number>`count(*) filter (where ${bothRsns})`,
      rsnMatches: sql<number>`count(*) filter (where ${bothRsns} and ${normalizedRsn(sql`${submissions.pluginAccountName}`)} = ${normalizedRsn(users.runescapeName)})`,
    },
    auto
  )) as {
    autoSubmissions: number
    withAccountHash: number
    withBothRsns: number
    rsnMatches: number
  }[]
  const statuses = (await scopedSubmissions(
    { status: submissions.accountLinkStatus, n: sql<number>`count(*)` },
    and(auto, sql`${submissions.accountLinkStatus} is not null`)
  ).groupBy(submissions.accountLinkStatus)) as { status: string; n: number }[]
  return {
    autoSubmissions: count(totals?.autoSubmissions),
    withAccountHash: count(totals?.withAccountHash),
    linkStatus: Object.fromEntries(statuses.map((s) => [s.status, count(s.n)])),
    withBothRsns: count(totals?.withBothRsns),
    rsnMatches: count(totals?.rsnMatches),
  }
}

async function approvalSummary(
  scope: SQL | undefined
): Promise<RuneliteMetrics["approvals"]> {
  const [row] = (await scopedSubmissions(
    {
      autoApproved: sql<number>`count(*) filter (where ${submissions.autoApprovedAt} is not null)`,
      autoReversed: sql<number>`count(*) filter (where ${submissions.autoApprovedAt} is not null and ${submissions.status} <> 'approved')`,
      manualApproved: sql<number>`count(*) filter (where ${submissions.autoApprovedAt} is null and ${submissions.status} = 'approved' and ${submissions.reviewedBy} is not null)`,
    },
    scope
  )) as { autoApproved: number; autoReversed: number; manualApproved: number }[]
  const reasons = (await scopedSubmissions(
    { reason: submissions.autoMatchReason, n: sql<number>`count(*)` },
    and(scope, sql`${submissions.autoMatchReason} is not null`)
  ).groupBy(submissions.autoMatchReason)) as { reason: string; n: number }[]
  return {
    autoApproved: count(row?.autoApproved),
    autoReversed: count(row?.autoReversed),
    manualApproved: count(row?.manualApproved),
    reviewReasons: Object.fromEntries(
      reasons.map((r) => [r.reason, count(r.n)])
    ),
  }
}

async function duplicateSummary(
  scope: SQL | undefined
): Promise<RuneliteMetrics["duplicates"]> {
  const [row] = (await scopedSubmissions(
    {
      submissions: sql<number>`count(*)`,
      duplicates: sql<number>`count(*) filter (where ${submissions.duplicateOfSubmissionId} is not null)`,
    },
    scope
  )) as { submissions: number; duplicates: number }[]
  return {
    submissions: count(row?.submissions),
    duplicates: count(row?.duplicates),
  }
}

async function requestSummary(
  since: Date,
  until: Date,
  userIds: string[] | null
): Promise<RuneliteMetrics["requests"]> {
  const empty = {
    total: 0,
    userHours: 0,
    avgPerUserHour: null,
    p95PerUserHour: null,
    maxPerUserHour: null,
    byCredential: {},
    byPluginVersion: [],
  }
  if (userIds && userIds.length === 0) return empty
  const scope = and(
    gte(
      runeliteUsageHourly.hour,
      new Date(since.getTime() - 60 * 60 * 1000 + 1)
    ),
    lt(runeliteUsageHourly.hour, until),
    userIds ? inArray(runeliteUsageHourly.userId, userIds) : undefined
  )
  const perUserHour = db
    .select({
      requests: sql<number>`sum(${runeliteUsageHourly.requests})`.as(
        "requests"
      ),
    })
    .from(runeliteUsageHourly)
    .where(scope)
    .groupBy(runeliteUsageHourly.hour, runeliteUsageHourly.userId)
    .as("per_user_hour")
  const [totals] = await db
    .select({
      total: sql<number>`coalesce(sum(${perUserHour.requests}), 0)`,
      userHours: sql<number>`count(*)`,
      avg: sql<number | null>`avg(${perUserHour.requests})`,
      p95: sql<
        number | null
      >`percentile_cont(0.95) within group (order by ${perUserHour.requests})`,
      max: sql<number | null>`max(${perUserHour.requests})`,
    })
    .from(perUserHour)
  const byCredential = await db
    .select({
      kind: runeliteUsageHourly.credentialKind,
      n: sql<number>`sum(${runeliteUsageHourly.requests})`,
    })
    .from(runeliteUsageHourly)
    .where(scope)
    .groupBy(runeliteUsageHourly.credentialKind)
  const byVersion = await db
    .select({
      version: runeliteUsageHourly.pluginVersion,
      n: sql<number>`sum(${runeliteUsageHourly.requests})`,
    })
    .from(runeliteUsageHourly)
    .where(scope)
    .groupBy(runeliteUsageHourly.pluginVersion)
    .orderBy(sql`sum(${runeliteUsageHourly.requests}) desc`)
  if (count(totals?.userHours) === 0) return empty
  return {
    total: count(totals?.total),
    userHours: count(totals?.userHours),
    avgPerUserHour: seconds(totals?.avg),
    p95PerUserHour: seconds(totals?.p95),
    maxPerUserHour: seconds(totals?.max),
    byCredential: Object.fromEntries(
      byCredential.map((r) => [r.kind, count(r.n)])
    ),
    byPluginVersion: byVersion.map((r) => ({
      version: r.version === "" ? null : r.version,
      requests: count(r.n),
    })),
  }
}
