import { COLUMN_GAP } from "./canvas-columns"
import type { GoalTreeNode } from "@/app/actions/goal-groups"

/** The part of a `GoalTreeNode` that dragging needs. */
export type CanvasNode = Pick<GoalTreeNode, "id" | "type"> & {
  children?: CanvasNode[]
}

export interface Point {
  x: number
  y: number
}

/** A rectangle on screen; a `DOMRect` fits. */
export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Where everything is on screen right now, as `getBoundingClientRect` gives it.
 * Those rectangles already include pan and zoom, so nothing is converted.
 */
export interface CanvasGeometry {
  /** The visible part of the canvas. */
  view: Rect
  tile: Rect
  /** Goals and groups by id. */
  nodes: ReadonlyMap<string, Rect>
  zoom: number
}

export interface DropPosition {
  /** `null` is the top level of the Tile. */
  parentId: string | null
  /** Place among the parent's children, not counting the dragged ones. */
  index: number
  /** Below the last item of a column, not above the first of the next one. */
  atColumnEnd: boolean
}

/** The outer edge of a group belongs to its parent. In px at 100% zoom. */
const GROUP_RIM = 8
/** Half the space between two columns, which goes to the column after it. */
const COLUMN_EDGE = COLUMN_GAP / 2

interface Column {
  left: number
  nodes: { id: string; rect: Rect }[]
}

/** `margin` moves every edge inwards. */
function isInside({ x, y }: Point, rect: Rect, margin = 0): boolean {
  return (
    x > rect.left + margin &&
    x < rect.right - margin &&
    y > rect.top + margin &&
    y < rect.bottom - margin
  )
}

/**
 * The place under the pointer, or `null` when nothing can be dropped there.
 * A dragged group is skipped with everything in it, so it cannot go into itself.
 */
export function findDropPosition(
  tree: readonly CanvasNode[],
  { view, tile, nodes, zoom }: CanvasGeometry,
  pointer: Point,
  draggedIds: readonly string[]
): DropPosition | null {
  if (!isInside(pointer, view) || !isInside(pointer, tile)) return null

  let parentId: string | null = null
  let children = tree
  for (;;) {
    const group = children.find((node) => {
      const rect = nodes.get(node.id)
      return (
        node.type === "group" &&
        !draggedIds.includes(node.id) &&
        rect !== undefined &&
        isInside(pointer, rect, GROUP_RIM * zoom)
      )
    })
    if (!group) break
    parentId = group.id
    children = group.children ?? []
  }

  // Children come column by column. Dragged ones still mark their column.
  const columns: Column[] = []
  for (const { id } of children) {
    const rect = nodes.get(id)
    if (!rect) continue
    const last = columns.at(-1)
    // Rounding while zoomed can put items of one column a hair apart.
    if (last && Math.abs(rect.left - last.left) < 1)
      last.nodes.push({ id, rect })
    else columns.push({ left: rect.left, nodes: [{ id, rect }] })
  }

  const started = columns.filter(
    ({ left }) => left - COLUMN_EDGE * zoom <= pointer.x
  )
  const under = Math.max(0, started.length - 1)
  const staying = (column: Column | undefined) =>
    column?.nodes.filter(({ id }) => !draggedIds.includes(id)) ?? []
  const before = columns.slice(0, under).flatMap(staying)
  const column = staying(columns[under])

  const next = column.findIndex(
    ({ rect }) => pointer.y < (rect.top + rect.bottom) / 2
  )
  return {
    parentId,
    index: before.length + (next === -1 ? column.length : next),
    atColumnEnd: next === -1 && column.length > 0,
  }
}

/** The children of a group, or the top level for `null`. */
export function childrenOf(
  tree: readonly CanvasNode[],
  parentId: string | null
): readonly CanvasNode[] {
  if (parentId === null) return tree
  for (const { id, children = [] } of tree) {
    const found = id === parentId ? children : childrenOf(children, parentId)
    if (found.length > 0) return found
  }
  return []
}

/**
 * Whether dropping here would change nothing. `draggedIds` must not hold an
 * item together with a group it is in: it already travels with that group.
 */
export function isSamePlace(
  tree: readonly CanvasNode[],
  { parentId, index }: DropPosition,
  draggedIds: readonly string[]
): boolean {
  const siblings = childrenOf(tree, parentId).map(({ id }) => id)
  const dragged = siblings.filter((id) => draggedIds.includes(id))
  if (dragged.length !== draggedIds.length) return false
  const result = siblings.filter((id) => !draggedIds.includes(id))
  result.splice(index, 0, ...dragged)
  return result.every((id, i) => id === siblings[i])
}

/** Space between two children of a group, in px at 100% zoom. */
export const GROUP_GAP = 8
/** Padding left and right of a group's children. */
export const GROUP_PADDING_X = 10
/**
 * From the top of a group to the list of its children: the 3 px border and the
 * 40 px header (`border-t-[3px]` and `h-10` in `canvas-node.tsx`).
 */
export const GROUP_HEADER = 43
/** On screen, at every zoom. */
const MARKER_HEIGHT = 4

/** The line that shows where the dragged items will land, in screen px. */
export function dropMarker(
  tree: readonly CanvasNode[],
  { tile, nodes, zoom }: CanvasGeometry,
  { parentId, index, atColumnEnd }: DropPosition,
  draggedIds: readonly string[]
): { left: number; top: number; width: number; height: number } {
  const line = (left: number, right: number, middle: number) => ({
    left,
    top: middle - MARKER_HEIGHT / 2,
    width: right - left,
    height: MARKER_HEIGHT,
  })

  const siblings = childrenOf(tree, parentId).flatMap(({ id }) => {
    const rect = nodes.get(id)
    return rect && !draggedIds.includes(id) ? [rect] : []
  })
  const halfGap = ((parentId === null ? COLUMN_GAP : GROUP_GAP) / 2) * zoom
  const previous = siblings[index - 1]
  const next = siblings[index]
  if (next && !atColumnEnd)
    return line(next.left, next.right, next.top - halfGap)
  if (previous)
    return line(previous.left, previous.right, previous.bottom + halfGap)

  const parent = (parentId !== null && nodes.get(parentId)) || tile
  const inset = GROUP_PADDING_X * zoom
  return line(
    parent.left + inset,
    parent.right - inset,
    parent.top + GROUP_HEADER * zoom + MARKER_HEIGHT / 2
  )
}
