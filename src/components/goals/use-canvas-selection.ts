"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { shouldHandlePageShortcut } from "@/components/event-workspace/keyboard"
import { listNodes, nameOf, type Tree } from "./canvas-moves"

export const countSelected = (count: number) =>
  `${count} ${count === 1 ? "item" : "items"} selected`

interface CanvasSelectionOptions {
  /** During a move Escape cancels that and leaves the selection. */
  isMoving: boolean
  announce: (text: string) => void
  focusTabStop: () => void
}

/** The Goals and groups that are selected on the canvas. */
export function useCanvasSelection(
  tree: Tree,
  { isMoving, announce, focusTabStop }: CanvasSelectionOptions
) {
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([])
  const selected = useMemo(
    () => listNodes(tree).filter(({ node }) => selectedIds.includes(node.id)),
    [tree, selectedIds]
  )
  // An item that is gone leaves the selection for good, also when it returns.
  if (selected.length !== selectedIds.length)
    setSelectedIds(selected.map(({ node }) => node.id))

  const toggle = useCallback(
    (id: string) => {
      const item = listNodes(tree).find(({ node }) => node.id === id)
      if (!item) return
      const isSelected = selectedIds.includes(id)
      const next = isSelected
        ? selectedIds.filter((other) => other !== id)
        : [...selectedIds, id]
      setSelectedIds(next)
      announce(
        `${nameOf(item.node)} ${isSelected ? "unselected" : "selected"}. ${countSelected(next.length)}.`
      )
    },
    [tree, selectedIds, announce]
  )
  const clear = useCallback(() => setSelectedIds([]), [])

  const barRef = useRef<HTMLDivElement>(null)
  const isEmpty = selectedIds.length === 0
  const clearByUser = useCallback(() => {
    if (isEmpty) return
    // The bar goes away, and must not take the focus along.
    if (barRef.current?.contains(document.activeElement)) focusTabStop()
    clear()
    announce("Selection cleared.")
  }, [isEmpty, clear, announce, focusTabStop])

  // On the window, because a click on the background leaves nothing focused.
  // Capturing, so that it still sees what this Escape is about to close.
  const isListening = !isEmpty && !isMoving
  useEffect(() => {
    if (!isListening) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && shouldHandlePageShortcut(event))
        clearByUser()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [isListening, clearByUser])

  const parents = new Set(selected.map(({ parentId }) => parentId))
  return {
    selectedIds,
    toggle,
    clear,
    clearByUser,
    barRef,
    /** Why the selection cannot be grouped, `null` when it can. */
    groupingHint:
      parents.size > 1
        ? "Only items side by side in one group can be grouped"
        : selected.length < 2
          ? "Select another to group them"
          : null,
  }
}
