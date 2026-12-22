import type { NewGoalInput } from "@/app/actions/bingo"
import type { GoalGroup, GoalTreeNode } from "@/app/actions/goal-groups"
import { childrenOf } from "./canvas-drop"
import { listNodes, type Tree } from "./canvas-moves"
import type { GoalNodeData, GroupOperator } from "./types"

/** The tree with other nodes, or none, in the place of one. */
function replaceNode(
  tree: Tree,
  id: string,
  replace: (node: GoalTreeNode) => GoalTreeNode[]
): Tree {
  return tree.flatMap((node) =>
    node.id === id
      ? replace(node)
      : node.children
        ? { ...node, children: replaceNode(node.children, id, replace) }
        : node
  )
}

export const hasNode = (tree: Tree, id: string) =>
  listNodes(tree).some(({ node }) => node.id === id)

/** Adds a new item at the end of a parent, unless the page data has it already. */
export function appendNode(
  tree: Tree,
  parentId: string | null,
  node: GoalTreeNode
): Tree {
  if (hasNode(tree, node.id)) return tree
  if (parentId === null) return [...tree, node]
  return replaceNode(tree, parentId, (parent) => [
    { ...parent, children: [...(parent.children ?? []), node] },
  ])
}

/** Puts siblings into a new group, which takes the place of the first one. */
export function groupNodes(
  tree: Tree,
  ids: readonly string[],
  group: GoalTreeNode
): Tree {
  if (hasNode(tree, group.id)) return tree
  const items = tree.filter(({ id }) => ids.includes(id))
  if (items.length === ids.length)
    return tree.flatMap((node) =>
      node === items[0]
        ? { ...group, children: items }
        : items.includes(node)
          ? []
          : node
    )
  return tree.map((node) =>
    node.children
      ? { ...node, children: groupNodes(node.children, ids, group) }
      : node
  )
}

/** What the canvas shows of a Goal with these values. */
function goalData(id: string, input: NewGoalInput) {
  const now = new Date()
  return {
    description:
      input.type === "item" ? input.itemName : (input.description ?? "").trim(),
    targetValue: input.targetValue,
    goalType: input.type,
    itemGoal:
      input.type === "item"
        ? {
            id,
            goalId: id,
            itemId: input.itemId,
            baseName: input.baseName,
            exactVariant: input.exactVariant ?? null,
            imageUrl: input.imageUrl,
            createdAt: now,
            updatedAt: now,
          }
        : null,
    metricGoal:
      input.type === "metric"
        ? { metricType: input.metricType, metricName: input.metricName }
        : null,
  } satisfies Partial<GoalNodeData>
}

export function newGoal(
  id: string,
  tileId: string,
  parentGroupId: string | null,
  input: NewGoalInput
): GoalTreeNode {
  const data: GoalNodeData = {
    id,
    tileId,
    parentGroupId,
    orderIndex: 0,
    ...goalData(id, input),
  }
  return { type: "goal", id, data }
}

export function newGroup(
  id: string,
  tileId: string,
  parentGroupId: string | null
): GoalTreeNode {
  const now = new Date()
  const data: GoalGroup = {
    id,
    tileId,
    parentGroupId,
    name: null,
    logicalOperator: "AND",
    minRequiredGoals: 1,
    orderIndex: 0,
    createdAt: now,
    updatedAt: now,
  }
  return { type: "group", id, data, children: [] }
}

export function updateGoalValues(
  tree: Tree,
  id: string,
  input: NewGoalInput
): Tree {
  const values = goalData(id, input)
  return replaceNode(tree, id, (node) => [
    { ...node, data: { ...(node.data as GoalNodeData), ...values } },
  ])
}

export interface GroupUpdate {
  name?: string | null
  logicalOperator?: GroupOperator
  minRequiredGoals?: number
}

/** The same as `updateGoalGroup` does, the reset of the number included. */
export function updateGroup(tree: Tree, id: string, update: GroupUpdate): Tree {
  return replaceNode(tree, id, (node) => {
    const group = node.data as GoalGroup
    const { logicalOperator: operator = group.logicalOperator } = update
    const isReset = (operator === "SUM") !== (group.logicalOperator === "SUM")
    return [
      {
        ...node,
        data: { ...group, ...(isReset && { minRequiredGoals: 1 }), ...update },
      },
    ]
  })
}

/** Deletes a Goal, or a group and puts its contents in its place. */
export const removeNode = (tree: Tree, id: string): Tree =>
  replaceNode(tree, id, (node) => node.children ?? [])

/** What to focus once an item is deleted: `null` when nothing is left. */
export function neighbourOf(tree: Tree, id: string): string | null {
  const place = listNodes(tree).find(({ node }) => node.id === id)
  if (!place) return null
  const { node, parentId, index } = place
  const siblings = childrenOf(tree, parentId)
  return (
    node.children?.[0]?.id ??
    siblings[index + 1]?.id ??
    siblings[index - 1]?.id ??
    parentId
  )
}
