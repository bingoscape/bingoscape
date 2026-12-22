import { createContext } from "react"
import type { CanvasEdits } from "./use-canvas-edits"

/** What the items show of a running move, of the focus and of editing. */
export interface CanvasState extends Pick<
  CanvasEdits,
  "editing" | "draft" | "actions" | "returnFocus"
> {
  movedIds: readonly string[]
  selectedIds: readonly string[]
  /** The group a drop would go into, `null` for the top level. */
  dropParentId: string | null | undefined
  /** The one item that Tab reaches. */
  tabStopId: string | null
  /** Whether that item or one of its controls has the focus. */
  isFocusInside: boolean
  onPickUp: (id: string) => void
  onFocusItem: (id: string) => void
  onToggleSelected: (id: string) => void
}

// Everything on the canvas is drawn by `GoalCanvas`, which gives the value.
export const CanvasStateContext = createContext<CanvasState>(
  null as unknown as CanvasState
)
