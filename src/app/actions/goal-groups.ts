"use server"

import { db } from "@/server/db"
import { buildGoalTree } from "@/lib/goal-tree"
import { validateGroupNumber } from "@/lib/goal-validation"
import { logger } from "@/lib/logger"
import { UserFacingError } from "@/lib/user-facing-error"
import { nextOrderIndex } from "@/server/goal-create"
import {
  lockGoalTree,
  saveSiblings,
  type PlacedItem,
} from "@/server/goal-placing"
import { goalGroups, goals, teamGoalProgress } from "@/server/db/schema"
import { eq, and, inArray } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import {
  canReadTeam,
  getTileReadAccess,
  keepViewerTeamProgress,
  requirePermissionForGoalGroup,
  requirePermissionForTile,
  actionFailure,
} from "@/server/authz"

export interface GoalGroup {
  id: string
  tileId: string
  parentGroupId: string | null
  name: string | null
  logicalOperator: "AND" | "OR" | "SUM"
  minRequiredGoals: number
  orderIndex: number
  createdAt: Date
  updatedAt: Date
}

export interface GoalTreeNode {
  type: "group" | "goal"
  id: string
  data:
    | GoalGroup
    | {
        id: string
        tileId: string
        parentGroupId: string | null
        description: string
        targetValue: number
        goalType?: "generic" | "item" | "metric"
        orderIndex: number
        itemGoal?: {
          id: string
          goalId: string
          itemId: number
          baseName: string
          exactVariant: string | null
          imageUrl: string
          createdAt: Date
          updatedAt: Date
        } | null
      }
  children?: GoalTreeNode[]
}

/**
 * Create a new goal group. The client may choose its `id` (a new UUID), so that
 * it can go on with the group before this is done.
 */
export async function createGoalGroup(
  tileId: string,
  logicalOperator: "AND" | "OR" | "SUM",
  parentGroupId?: string | null,
  minRequiredGoals = 1,
  id?: string
) {
  try {
    // Event is derived from the Tile in the database.
    await requirePermissionForTile(tileId, "board:manage")
    const numberError = validateGroupNumber(minRequiredGoals)
    if (numberError) return { success: false as const, error: numberError }
    if (parentGroupId) {
      const parent = await db.query.goalGroups.findFirst({
        where: eq(goalGroups.id, parentGroupId),
        columns: { tileId: true },
      })
      if (parent?.tileId !== tileId) {
        return { success: false as const, error: "Goal group not found" }
      }
    }

    const newGroup = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(goalGroups)
        .values({
          id,
          tileId,
          parentGroupId: parentGroupId || null,
          logicalOperator,
          minRequiredGoals,
          orderIndex: await nextOrderIndex(tx, tileId, parentGroupId || null),
        })
        .returning()
      return inserted
    })

    revalidatePath("/events/[id]", "layout")

    return { success: true as const, group: newGroup }
  } catch (error) {
    logger.error({ error }, "Error creating goal group:", error)
    return actionFailure(error, "Failed to create goal group")
  }
}

/**
 * Update a goal group's properties (logical operator, name, and/or minRequiredGoals).
 * `minRequiredGoals` counts children for AND and OR but is a progress total for
 * SUM, so switching between the two starts it at 1 unless a number is given.
 */
export async function updateGoalGroup(
  groupId: string,
  updates: {
    logicalOperator?: "AND" | "OR" | "SUM"
    name?: string | null
    minRequiredGoals?: number
  }
) {
  try {
    await requirePermissionForGoalGroup(groupId, "board:manage")

    const updateData: {
      logicalOperator?: "AND" | "OR" | "SUM"
      name?: string | null
      minRequiredGoals?: number
      updatedAt: Date
    } = {
      updatedAt: new Date(),
    }

    if (updates.logicalOperator !== undefined) {
      updateData.logicalOperator = updates.logicalOperator
    }

    if (updates.name !== undefined) {
      // Trim and convert empty strings to null
      updateData.name = updates.name?.trim() || null
    }

    if (updates.minRequiredGoals !== undefined) {
      const numberError = validateGroupNumber(updates.minRequiredGoals)
      if (numberError) return { success: false as const, error: numberError }
      updateData.minRequiredGoals = updates.minRequiredGoals
    }

    const updatedGroup = await db.transaction(async (tx) => {
      const { logicalOperator, minRequiredGoals } = updates
      if (logicalOperator !== undefined && minRequiredGoals === undefined) {
        const [current] = await tx
          .select({ logicalOperator: goalGroups.logicalOperator })
          .from(goalGroups)
          .where(eq(goalGroups.id, groupId))
          .for("update")
        if (
          (current?.logicalOperator === "SUM") !==
          (logicalOperator === "SUM")
        ) {
          updateData.minRequiredGoals = 1
        }
      }

      const [updated] = await tx
        .update(goalGroups)
        .set(updateData)
        .where(eq(goalGroups.id, groupId))
        .returning()
      return updated
    })

    revalidatePath("/events/[id]", "layout")

    return { success: true as const, group: updatedGroup }
  } catch (error) {
    logger.error({ error }, "Error updating goal group:", error)
    return actionFailure(error, "Failed to update goal group")
  }
}

/**
 * Delete a goal group and put its children, in order, in its place
 */
export async function deleteGoalGroup(groupId: string) {
  try {
    await requirePermissionForGoalGroup(groupId, "board:manage")

    const stored = await db.query.goalGroups.findFirst({
      where: eq(goalGroups.id, groupId),
      columns: { tileId: true },
    })

    if (!stored) {
      return { success: false, error: "Goal group not found" }
    }

    await db.transaction(async (tx) => {
      const tree = await lockGoalTree(tx, stored.tileId)
      const { parentId } = tree.requireGroup(groupId)
      await saveSiblings(
        tx,
        parentId,
        tree
          .children(parentId)
          .flatMap((item) =>
            item.id === groupId ? tree.children(groupId) : [item]
          )
      )

      // Moves used to allow a group of another Tile as parent. Deleting the
      // group would delete such rows too, so take them out first.
      await tx
        .update(goalGroups)
        .set({
          parentGroupId: parentId,
          updatedAt: new Date(),
        })
        .where(eq(goalGroups.parentGroupId, groupId))
      await tx
        .update(goals)
        .set({
          parentGroupId: parentId,
          updatedAt: new Date(),
        })
        .where(eq(goals.parentGroupId, groupId))

      // Delete the group
      await tx.delete(goalGroups).where(eq(goalGroups.id, groupId))
    })

    revalidatePath("/events/[id]", "layout")

    return { success: true as const }
  } catch (error) {
    logger.error({ error }, "Error deleting goal group:", error)
    return placingFailure(error, "Failed to delete goal group")
  }
}

/**
 * Puts Goals and groups of one Tile, in tree order, at a place in it: under
 * `parentId` (`null` is the top level) at `index`, which does not count the
 * moved items. Without an index, or past the last one, they go to the end.
 * An item inside a group that is moved too stays in that group.
 */
export async function placeGoalItems(
  tileId: string,
  itemIds: string[],
  target: { parentId: string | null; index?: number }
) {
  try {
    await requirePermissionForTile(tileId, "board:manage")
    const { parentId, index = Infinity } = target
    if (index !== Infinity && !(Number.isInteger(index) && index >= 0)) {
      throw new UserFacingError("Invalid position")
    }

    await db.transaction(async (tx) => {
      const tree = await lockGoalTree(tx, tileId)
      const moved = tree.pick(itemIds)
      if (parentId !== null) tree.requireGroup(parentId)
      if (tree.isInside(parentId, new Set(itemIds))) {
        throw new UserFacingError("A group cannot be moved into itself")
      }

      const siblings = tree
        .children(parentId)
        .filter((sibling) => !moved.includes(sibling))
      siblings.splice(index, 0, ...moved)
      await saveSiblings(tx, parentId, siblings)
    })

    revalidatePath("/events/[id]", "layout")

    return { success: true as const }
  } catch (error) {
    logger.error({ error }, "Error placing goal items")
    return placingFailure(error, "Failed to move items")
  }
}

/**
 * Puts at least two items with the same parent into a new AND group, in their
 * order. The group takes the place of the first one. The client may choose its
 * `id`, as in `createGoalGroup`.
 */
export async function groupGoalItems(
  tileId: string,
  itemIds: string[],
  id?: string
) {
  try {
    await requirePermissionForTile(tileId, "board:manage")

    const group = await db.transaction(async (tx) => {
      const tree = await lockGoalTree(tx, tileId)
      const items = tree.pick(itemIds)
      const [first] = items
      if (!first || items.length < 2) {
        throw new UserFacingError("Select at least two items to group")
      }
      const { parentId } = first
      if (items.some((item) => item.parentId !== parentId)) {
        throw new UserFacingError("Only items in the same group can be grouped")
      }

      const [inserted] = await tx
        .insert(goalGroups)
        .values({
          id,
          tileId,
          parentGroupId: parentId,
          logicalOperator: "AND",
          orderIndex: tree.children(parentId).indexOf(first),
        })
        .returning()
      if (!inserted) throw new Error("Failed to insert goal group")

      const siblings = tree.children(parentId).flatMap((item): PlacedItem[] => {
        if (item === first) {
          const { id, orderIndex } = inserted
          return [{ type: "group", id, parentId, orderIndex }]
        }
        return items.includes(item) ? [] : [item]
      })
      await saveSiblings(tx, parentId, siblings)
      await saveSiblings(tx, inserted.id, items)
      return inserted
    })

    revalidatePath("/events/[id]", "layout")

    return { success: true as const, group }
  } catch (error) {
    logger.error({ error }, "Error grouping goal items")
    return placingFailure(error, "Failed to group items")
  }
}

/** A refused request keeps its message; anything else gets the fallback. */
function placingFailure(error: unknown, fallback: string) {
  return error instanceof UserFacingError
    ? {
        success: false as const,
        error: error.message,
        code: "INVALID" as const,
      }
    : actionFailure(error, fallback)
}

/**
 * Get the goal tree for a tile
 */
export async function getGoalTree(tileId: string): Promise<GoalTreeNode[]> {
  try {
    // The Tile must be on a Board the viewer may read, and hidden Tiles must
    // not leak their Goals to non-managers.
    const tileAccess = await getTileReadAccess(tileId)
    if (!tileAccess) return []

    // Fetch all groups and goals for this tile
    const allGroups = await db.query.goalGroups.findMany({
      where: eq(goalGroups.tileId, tileId),
    })

    const goalRows = await db.query.goals.findMany({
      where: eq(goals.tileId, tileId),
      with: {
        goalValues: true,
        teamProgress: true,
        itemGoal: true,
        metricGoal: true,
      },
    })
    // Battleship: only the viewer's own Team's progress.
    const allGoals = goalRows.map((goal) => ({
      ...goal,
      teamProgress: keepViewerTeamProgress(goal.teamProgress, tileAccess),
    }))

    return buildGoalTree(allGoals, allGroups)
  } catch (error) {
    logger.error({ error }, "Error getting goal tree:", error)
    return []
  }
}

/**
 * Get the goal tree with team progress for a tile
 */
export async function getGoalTreeWithProgress(tileId: string, teamId: string) {
  try {
    const tileAccess = await getTileReadAccess(tileId)
    if (!tileAccess) return { tree: [], teamProgress: [] }

    const tree = await getGoalTree(tileId)

    // The progress of a Team is for its members and managers, and for other
    // participants except on a battleship Board; the Goals themselves stay.
    if (
      !(await canReadTeam(teamId, "records", { bingoId: tileAccess.board.id }))
    ) {
      return { tree, teamProgress: [] }
    }

    // Get all team progress for this team and tile's goals
    const tileGoals = await db.query.goals.findMany({
      where: eq(goals.tileId, tileId),
    })

    const goalIds = tileGoals.map((g) => g.id)

    const teamProgressData = await db.query.teamGoalProgress.findMany({
      where: and(
        eq(teamGoalProgress.teamId, teamId),
        inArray(teamGoalProgress.goalId, goalIds)
      ),
    })

    // Build progress map with completion status
    const progressMap = new Map()
    for (const goal of tileGoals) {
      const progress = teamProgressData.find((p) => p.goalId === goal.id)
      progressMap.set(goal.id, {
        goalId: goal.id,
        currentValue: progress?.currentValue || 0,
        isComplete: (progress?.currentValue || 0) >= goal.targetValue,
      })
    }

    return {
      tree,
      teamProgress: Array.from(progressMap.values()),
    }
  } catch (error) {
    logger.error({ error }, "Error getting goal tree with progress:", error)
    return {
      tree: [],
      teamProgress: [],
    }
  }
}
