import type { GoalTreeNode } from "@/app/actions/goal-groups"
import type { DbGoalGroup, Goal } from "@/types/model"

interface OrderedRow {
  id: string
  orderIndex: number
  createdAt?: Date
}

interface TreeRow extends OrderedRow {
  parentGroupId?: string | null
}

type Sibling<Group, Goal> =
  | { type: "group"; row: Group }
  | { type: "goal"; row: Goal }

/** Orders rows of one kind. Never ends in a tie, so every reader agrees. */
export function compareRows(a: OrderedRow, b: OrderedRow): number {
  return (
    a.orderIndex - b.orderIndex ||
    (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) ||
    (a.id < b.id ? -1 : 1)
  )
}

/**
 * The groups and Goals directly under a parent (`null` is the top level), in
 * the one order that every view of a Goal tree shows. Groups come first where
 * a group and a Goal share an `orderIndex`.
 */
export function childrenOf<Group extends TreeRow, Goal extends TreeRow>(
  groups: readonly Group[],
  goals: readonly Goal[],
  parentId: string | null
): Sibling<Group, Goal>[] {
  const isChild = (row: TreeRow) => (row.parentGroupId ?? null) === parentId
  return [
    ...groups.filter(isChild).map((row) => ({ type: "group" as const, row })),
    ...goals.filter(isChild).map((row) => ({ type: "goal" as const, row })),
  ].sort((a, b) =>
    a.type === b.type
      ? compareRows(a.row, b.row)
      : a.row.orderIndex - b.row.orderIndex || (a.type === "group" ? -1 : 1)
  )
}

/** Builds the nested Goal tree of a Tile from its flat lists. */
export function buildGoalTree(
  goals: Goal[] | undefined,
  groups: DbGoalGroup[] | undefined
): GoalTreeNode[] {
  const build = (parentId: string | null): GoalTreeNode[] =>
    childrenOf(groups ?? [], goals ?? [], parentId).map((child) =>
      child.type === "group"
        ? {
            type: "group",
            id: child.row.id,
            data: child.row,
            children: build(child.row.id),
          }
        : { type: "goal", id: child.row.id, data: child.row }
    )

  return build(null)
}

export interface GoalProgressEntry {
  goalId: string
  currentValue: number
  isComplete: boolean
}

/** One Team's progress per Goal, from the Goals' loaded teamProgress rows. */
export function getTeamGoalProgress(
  goals: Goal[] | undefined,
  teamId: string
): GoalProgressEntry[] {
  return (goals ?? []).map((goal) => {
    const currentValue =
      goal.teamProgress?.find((p) => p.teamId === teamId)?.currentValue ?? 0
    return {
      goalId: goal.id,
      currentValue,
      isComplete: currentValue >= goal.targetValue,
    }
  })
}
