import "server-only"

import { and, eq, getTableName, isNotNull, or, sql } from "drizzle-orm"

import type { AccountLinkStatus } from "@/lib/auto-submission"
import { isValidRsn, rsnMatches } from "@/lib/rsn"
import { db } from "@/server/db"
import { pluginAccounts, users } from "@/server/db/schema"

/** `db` or a transaction of it. */
type Executor = Pick<typeof db, "select" | "insert" | "update">

export interface PluginAccountSighting {
  userId: string
  /** RuneLite `client.getAccountHash()` as text; null when the plugin sent none. */
  accountHash: string | null
  /** The name the plugin reported for the account. */
  rsn: string | null | undefined
  /**
   * Why the account may be linked to the user (unless another user linked
   * it); null only records the sighting. See `LinkReason`.
   */
  linkReason: LinkReason | null
  now?: Date
}

/**
 * Why a game account becomes linked (trusted for automatic approval):
 *
 * - `link_approval`: the plugin reported it with the link code the user approved;
 * - `rsn_match`: a linked device reported it with the user's profile RSN as
 *   its name (not after the account was unlinked from the user);
 * - `explicit`: the user linked it on the RuneLite page.
 */
export type LinkReason = "link_approval" | "rsn_match" | "explicit"

export interface PluginAccountResult {
  status: AccountLinkStatus
  /** Whether the user has linked any game account (after this sighting). */
  userHasLinkedAccounts: boolean
}

/**
 * Whether the user trusts game accounts by link rather than by RSN: they have
 * an account linked, or unlinked one (so its drops do not fall back to the
 * RSN rule of legacy API keys).
 */
async function userHasLinked(ex: Executor, userId: string): Promise<boolean> {
  const [row] = await ex
    .select({ id: pluginAccounts.id })
    .from(pluginAccounts)
    .where(
      and(
        eq(pluginAccounts.userId, userId),
        or(isNotNull(pluginAccounts.linkedAt), isNotNull(pluginAccounts.unlinkedAt))
      )
    )
    .limit(1)
  return !!row
}

/**
 * Records that `userId` used a game account: creates or updates its
 * `plugin_accounts` row (last RSN, last seen, linked when `link` and nobody
 * else linked it) and answers how the account relates to the user.
 *
 * Follows name changes: when a linked account reports a new name and the
 * user's profile RSN was the account's old name, the profile RSN becomes the
 * new name.
 */
export async function recordPluginAccount(
  sighting: PluginAccountSighting,
  ex: Executor = db
): Promise<PluginAccountResult> {
  const { userId, accountHash, linkReason } = sighting
  const now = sighting.now ?? new Date()
  if (!accountHash) {
    return { status: "missing", userHasLinkedAccounts: await userHasLinked(ex, userId) }
  }
  const rsn = sighting.rsn && isValidRsn(sighting.rsn) ? sighting.rsn : null

  const [owner] = await ex
    .select({ userId: pluginAccounts.userId })
    .from(pluginAccounts)
    .where(
      and(eq(pluginAccounts.accountHash, accountHash), isNotNull(pluginAccounts.linkedAt))
    )
    .limit(1)
  // Another user's account is still recorded as seen, so the RuneLite page
  // can show it as claimed.
  const otherUser = !!owner && owner.userId !== userId

  const [previous] = await ex
    .select({ lastRsn: pluginAccounts.lastRsn, unlinkedAt: pluginAccounts.unlinkedAt })
    .from(pluginAccounts)
    .where(
      and(eq(pluginAccounts.userId, userId), eq(pluginAccounts.accountHash, accountHash))
    )
    .limit(1)

  // An account the user unlinked is only linked again on purpose.
  const mayLink =
    !!linkReason &&
    !owner &&
    !(linkReason === "rsn_match" && previous?.unlinkedAt)
  const linkedAt = mayLink ? now : null
  const [row] = await ex
    .insert(pluginAccounts)
    .values({
      userId,
      accountHash,
      lastRsn: rsn,
      linkedAt,
      firstSeenAt: now,
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: [pluginAccounts.userId, pluginAccounts.accountHash],
      set: {
        lastRsn: sql`coalesce(excluded.last_rsn, ${pluginAccounts.lastRsn})`,
        lastSeenAt: now,
        linkedAt: sql`coalesce(${pluginAccounts.linkedAt}, excluded.linked_at)`,
        ...(mayLink ? { unlinkedAt: null, unlinkedBy: null } : {}),
      },
    })
    .returning({ linkedAt: pluginAccounts.linkedAt })
  const linked = !!row?.linkedAt

  const oldRsn = previous?.lastRsn
  if (linked && rsn && oldRsn && !rsnMatches(oldRsn, rsn)) {
    const [profile] = await ex
      .select({ runescapeName: users.runescapeName })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
    if (profile?.runescapeName && rsnMatches(profile.runescapeName, oldRsn)) {
      await ex.update(users).set({ runescapeName: rsn }).where(eq(users.id, userId))
    }
  }

  return {
    status: otherUser ? "other_user" : linked ? "linked" : "unlinked",
    userHasLinkedAccounts: linked || (await userHasLinked(ex, userId)),
  }
}

export interface PluginAccount {
  accountHash: string
  lastRsn: string | null
  linked: boolean
  /** Linked to another user, so this user cannot link it. */
  claimed: boolean
  firstSeenAt: Date
  lastSeenAt: Date
}

const PLUGIN_ACCOUNTS_TABLE = getTableName(pluginAccounts)

/** The game accounts of a user, most recently seen first. */
export async function listPluginAccountsForUser(userId: string): Promise<PluginAccount[]> {
  const rows = await db
    .select({
      accountHash: pluginAccounts.accountHash,
      lastRsn: pluginAccounts.lastRsn,
      linkedAt: pluginAccounts.linkedAt,
      claimed: sql<boolean>`exists (
        select 1 from ${pluginAccounts} as other
        where other.account_hash = ${sql.identifier(PLUGIN_ACCOUNTS_TABLE)}.account_hash
          and other.user_id <> ${sql.identifier(PLUGIN_ACCOUNTS_TABLE)}.user_id
          and other.linked_at is not null
      )`,
      firstSeenAt: pluginAccounts.firstSeenAt,
      lastSeenAt: pluginAccounts.lastSeenAt,
    })
    .from(pluginAccounts)
    .where(eq(pluginAccounts.userId, userId))
    .orderBy(sql`${pluginAccounts.lastSeenAt} desc`)
  return rows.map(({ linkedAt, claimed, ...rest }) => ({
    ...rest,
    linked: !!linkedAt,
    claimed: !!claimed,
  }))
}

const UNIQUE_VIOLATION = "23505"

function isUniqueViolation(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } })?.cause
  return (
    (error as { code?: string })?.code === UNIQUE_VIOLATION ||
    cause?.code === UNIQUE_VIOLATION
  )
}

export type LinkPluginAccountResult = "linked" | "not_found" | "claimed"

/**
 * Links a game account the user has played with the plugin (reason
 * `explicit`). Refused (`claimed`) while another user has it linked;
 * `not_found` when the user never played it.
 */
export async function linkPluginAccountForUser(
  userId: string,
  accountHash: string,
  now: Date = new Date()
): Promise<LinkPluginAccountResult> {
  try {
    return await db.transaction(async (tx) => {
      const [own] = await tx
        .select({ id: pluginAccounts.id, linkedAt: pluginAccounts.linkedAt })
        .from(pluginAccounts)
        .where(
          and(eq(pluginAccounts.userId, userId), eq(pluginAccounts.accountHash, accountHash))
        )
        .for("update")
        .limit(1)
      if (!own) return "not_found"
      if (own.linkedAt) return "linked"
      const [other] = await tx
        .select({ id: pluginAccounts.id })
        .from(pluginAccounts)
        .where(
          and(eq(pluginAccounts.accountHash, accountHash), isNotNull(pluginAccounts.linkedAt))
        )
        .limit(1)
      if (other) return "claimed"
      await tx
        .update(pluginAccounts)
        .set({ linkedAt: now, unlinkedAt: null, unlinkedBy: null })
        .where(eq(pluginAccounts.id, own.id))
      return "linked"
    })
  } catch (error) {
    // Another user linked it at the same moment.
    if (isUniqueViolation(error)) return "claimed"
    throw error
  }
}

/**
 * Unlinks the game account `accountHash` from `userId`, recording who did it
 * (the user, or a super admin settling a dispute). The row and its history
 * stay; past submissions are not touched, only future automatic ones. Returns
 * the account's last name, or null when it was not linked to the user.
 */
export async function unlinkPluginAccount(
  input: { userId: string; accountHash: string; unlinkedBy: string; now?: Date },
  ex: Executor = db
): Promise<{ lastRsn: string | null } | null> {
  const [row] = await ex
    .update(pluginAccounts)
    .set({
      linkedAt: null,
      unlinkedAt: input.now ?? new Date(),
      unlinkedBy: input.unlinkedBy,
    })
    .where(
      and(
        eq(pluginAccounts.userId, input.userId),
        eq(pluginAccounts.accountHash, input.accountHash),
        isNotNull(pluginAccounts.linkedAt)
      )
    )
    .returning({ lastRsn: pluginAccounts.lastRsn })
  return row ?? null
}
