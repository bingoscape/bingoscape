import "server-only"

import { and, eq, isNotNull, sql } from "drizzle-orm"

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

async function userHasLinked(ex: Executor, userId: string): Promise<boolean> {
  const [row] = await ex
    .select({ id: pluginAccounts.id })
    .from(pluginAccounts)
    .where(and(eq(pluginAccounts.userId, userId), isNotNull(pluginAccounts.linkedAt)))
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
  if (owner && owner.userId !== userId) {
    return {
      status: "other_user",
      userHasLinkedAccounts: await userHasLinked(ex, userId),
    }
  }

  const [previous] = await ex
    .select({ lastRsn: pluginAccounts.lastRsn })
    .from(pluginAccounts)
    .where(
      and(eq(pluginAccounts.userId, userId), eq(pluginAccounts.accountHash, accountHash))
    )
    .limit(1)

  const linkedAt = linkReason && !owner ? now : null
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
    status: linked ? "linked" : "unlinked",
    userHasLinkedAccounts: linked || (await userHasLinked(ex, userId)),
  }
}

export interface PluginAccount {
  accountHash: string
  lastRsn: string | null
  linked: boolean
  firstSeenAt: Date
  lastSeenAt: Date
}

/** The game accounts of a user, most recently seen first. */
export async function listPluginAccountsForUser(userId: string): Promise<PluginAccount[]> {
  const rows = await db
    .select({
      accountHash: pluginAccounts.accountHash,
      lastRsn: pluginAccounts.lastRsn,
      linkedAt: pluginAccounts.linkedAt,
      firstSeenAt: pluginAccounts.firstSeenAt,
      lastSeenAt: pluginAccounts.lastSeenAt,
    })
    .from(pluginAccounts)
    .where(eq(pluginAccounts.userId, userId))
    .orderBy(sql`${pluginAccounts.lastSeenAt} desc`)
  return rows.map(({ linkedAt, ...rest }) => ({ ...rest, linked: !!linkedAt }))
}
