import { eq } from "drizzle-orm"
import { goalGroups, goals, tiles } from "@/server/db/schema"
import type { GoalDbTx } from "@/server/goal-create"
import { childrenOf } from "@/lib/goal-tree"
import { UserFacingError } from "@/lib/user-facing-error"

/**
 * Internals of the actions in goal-groups.ts that change the order of a Goal
 * tree. Not a "use server" module: nothing here checks permissions.
 */

/** A Goal or group in its place among its siblings. */
export interface PlacedItem {
  type: "group" | "goal"
  id: string
  parentId: string | null
  orderIndex: number
}

/**
 * Reads the Goal tree of a Tile and locks it until the transaction ends, so
 * that two changes at the same time cannot build a cycle or lose an item.
 */
export async function lockGoalTree(tx: GoalDbTx, tileId: string) {
  // Unlike "update", this lets others insert rows that reference the Tile.
  await tx
    .select({ id: tiles.id })
    .from(tiles)
    .where(eq(tiles.id, tileId))
    .for("no key update")

  const groupRows = await tx.query.goalGroups.findMany({
    where: eq(goalGroups.tileId, tileId),
  })
  const goalRows = await tx.query.goals.findMany({
    where: eq(goals.tileId, tileId),
  })

  /** Every item, depth first: the order in which the tree is shown. */
  const items: PlacedItem[] = []
  const visit = (parentId: string | null) => {
    for (const { type, row } of childrenOf(groupRows, goalRows, parentId)) {
      items.push({ type, id: row.id, parentId, orderIndex: row.orderIndex })
      if (type === "group") visit(row.id)
    }
  }
  visit(null)
  const byId = new Map(items.map((item) => [item.id, item]))

  /** Whether `id` is one of `ids` or somewhere inside one of them. */
  const isInside = (id: string | null, ids: ReadonlySet<string>): boolean =>
    id !== null &&
    (ids.has(id) || isInside(byId.get(id)?.parentId ?? null, ids))

  return {
    isInside,
    children: (parentId: string | null) =>
      items.filter((item) => item.parentId === parentId),
    requireGroup(id: string) {
      const group = byId.get(id)
      if (group?.type !== "group") {
        throw new UserFacingError("The group is not on this tile any more")
      }
      return group
    },
    /** The items with these ids in tree order, without those inside another. */
    pick(ids: string[]) {
      const wanted = new Set(ids)
      if (wanted.size === 0) throw new UserFacingError("No items selected")
      for (const id of wanted) {
        if (!byId.has(id)) {
          throw new UserFacingError("Some items are not on this tile any more")
        }
      }
      return items.filter(
        (item) => wanted.has(item.id) && !isInside(item.parentId, wanted)
      )
    },
  }
}

/** Makes `siblings` the children of a parent, in this order. */
export async function saveSiblings(
  tx: GoalDbTx,
  parentId: string | null,
  siblings: readonly PlacedItem[]
) {
  for (const [orderIndex, item] of siblings.entries()) {
    if (item.parentId === parentId && item.orderIndex === orderIndex) continue
    const table = item.type === "group" ? goalGroups : goals
    await tx
      .update(table)
      .set({ parentGroupId: parentId, orderIndex, updatedAt: new Date() })
      .where(eq(table.id, item.id))
  }
}
