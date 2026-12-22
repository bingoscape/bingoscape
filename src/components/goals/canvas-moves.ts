import type { GoalGroup, GoalTreeNode } from "@/app/actions/goal-groups"
import { childrenOf } from "./canvas-drop"
import { describeGoalCard } from "./goal-row-content"
import type { GoalNodeData } from "./types"

/** A place in the tree, as `placeGoalItems` takes it. */
export interface Place {
  /** `null` is the top level of the Tile. */
  parentId: string | null
  /** Place among the parent's children, not counting the moved ones. */
  index: number
}

export type Tree = GoalTreeNode[]

/** Every item in reading order, with its place. */
export function listNodes(
  tree: Tree,
  parentId: string | null = null
): (Place & { node: GoalTreeNode })[] {
  return tree.flatMap((node, index) => [
    { node, parentId, index },
    ...listNodes(node.children ?? [], node.id),
  ])
}

export function nameOf(node: GoalTreeNode): string {
  return node.type === "group"
    ? (node.data as GoalGroup).name || "Group"
    : describeGoalCard(node.data as GoalNodeData).label
}

/** The items in tree order, without those that are inside another of them. */
export const topMost = (tree: Tree, ids: readonly string[]): string[] =>
  tree.flatMap(({ id, children = [] }) =>
    ids.includes(id) ? [id] : topMost(children, ids)
  )

/** Every place the items can go to, in reading order. None is inside them. */
export function listPlaces(
  tree: Tree,
  movedIds: readonly string[],
  parentId: string | null = null
): Place[] {
  const staying = tree.filter(({ id }) => !movedIds.includes(id))
  return [
    ...staying.flatMap((node, index) => [
      { parentId, index },
      ...(node.type === "group"
        ? listPlaces(node.children ?? [], movedIds, node.id)
        : []),
    ]),
    { parentId, index: staying.length },
  ]
}

/** The tree after a move, or the same tree when the place does not exist. */
export function moveNodes(
  tree: Tree,
  movedIds: readonly string[],
  { parentId, index }: Place
): Tree {
  const moved: GoalTreeNode[] = []
  const without = (nodes: Tree): GoalTreeNode[] =>
    nodes.flatMap((node) => {
      if (movedIds.includes(node.id)) {
        moved.push(node)
        return []
      }
      return [
        node.children ? { ...node, children: without(node.children) } : node,
      ]
    })
  let isPlaced = false
  const insert = (nodes: GoalTreeNode[], id: string | null): GoalTreeNode[] => {
    if (id === parentId) {
      isPlaced = true
      return [...nodes.slice(0, index), ...moved, ...nodes.slice(index)]
    }
    return nodes.map((node) =>
      node.children
        ? { ...node, children: insert(node.children, node.id) }
        : node
    )
  }
  const result = insert(without(tree), null)
  return isPlaced ? result : tree
}

/**
 * The same place in a tree that changed since `place` was chosen in `tree`:
 * beside the same neighbour, whatever index that is now.
 */
export function followPlace(
  tree: Tree,
  movedIds: readonly string[],
  { parentId, index }: Place
): (now: Tree) => Place {
  const siblingIds = (nodes: Tree) =>
    childrenOf(nodes, parentId)
      .map(({ id }) => id)
      .filter((id) => !movedIds.includes(id))
  const siblings = siblingIds(tree)
  const next = siblings[index]
  const previous = siblings[index - 1]

  return (now) => {
    const ids = siblingIds(now)
    if (next && ids.includes(next))
      return { parentId, index: ids.indexOf(next) }
    if (previous && ids.includes(previous))
      return { parentId, index: ids.indexOf(previous) + 1 }
    return { parentId, index: next ? Math.min(index, ids.length) : ids.length }
  }
}
