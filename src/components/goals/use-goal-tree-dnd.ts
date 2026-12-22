"use client"

import { useState, type Dispatch, type SetStateAction } from "react"
import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable"
import { toast } from "@/hooks/use-toast"
import { placeGoalItems } from "@/app/actions/goal-groups"
import type { FlatNode } from "./types"

/** The place in the tree of an item dropped on another row. */
function findListDrop(
  flatTree: FlatNode[],
  activeId: string,
  over: FlatNode,
  movedIds: string[]
): { parentId: string | null; index?: number } {
  if (over.type === "group") {
    const isOpen = flatTree.some((n) => n.parentId === over.id)
    // The first row of an open group; a closed one takes it at the end.
    return { parentId: over.id, index: isOpen ? 0 : undefined }
  }

  // An item dragged down lands below the row it is dropped on and one dragged up
  // lands above it, so every place can be reached.
  const draggedDown =
    flatTree.findIndex((n) => n.id === activeId) < flatTree.indexOf(over)
  const siblings = flatTree.filter((n) => n.parentId === over.parentId)
  const before = siblings.slice(
    0,
    siblings.indexOf(over) + (draggedDown ? 1 : 0)
  )
  return {
    parentId: over.parentId,
    index: before.filter((n) => !movedIds.includes(n.id)).length,
  }
}

interface UseGoalTreeDndOptions {
  tileId: string
  flatTree: FlatNode[]
  selectedNodes: Set<string>
  setSelectedNodes: Dispatch<SetStateAction<Set<string>>>
  onRefresh: () => void
}

/** dnd-kit sensors and drag handlers for reordering and nesting Goals and groups. */
export function useGoalTreeDnd({
  tileId,
  flatTree,
  selectedNodes,
  setSelectedNodes,
  onRefresh,
}: UseGoalTreeDndOptions) {
  const [activeId, setActiveId] = useState<string | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  )

  const handleDragStart = (event: DragStartEvent) => {
    const draggedId = event.active.id as string
    setActiveId(draggedId)

    // If dragging an unselected item and there are selections, auto-select it
    if (!selectedNodes.has(draggedId) && selectedNodes.size > 0) {
      setSelectedNodes((prev) => new Set([...prev, draggedId]))
    }
  }

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event
    setActiveId(null)

    if (!over || active.id === over.id) return

    const activeNode = flatTree.find((n) => n.id === active.id)
    const overNode = flatTree.find((n) => n.id === over.id)

    if (!activeNode || !overNode) return

    const isMultiMove = selectedNodes.has(activeNode.id)
    const movedIds = isMultiMove ? [...selectedNodes] : [activeNode.id]
    const target = findListDrop(flatTree, activeNode.id, overNode, movedIds)

    try {
      const result = await placeGoalItems(tileId, movedIds, target)
      if (!result.success) {
        toast({
          title: "Error",
          description: result.error || "Failed to move items",
          variant: "destructive",
        })
      } else if (isMultiMove) {
        toast({
          title: "Items moved",
          description: `Successfully moved ${movedIds.length} item${movedIds.length !== 1 ? "s" : ""}.`,
        })
        setSelectedNodes(new Set()) // Clear selection after move
      } else if (activeNode.parentId !== target.parentId) {
        toast(
          activeNode.type === "goal"
            ? {
                title: "Goal moved",
                description: "Goal has been moved successfully.",
              }
            : {
                title: "Group moved",
                description: "Group has been moved successfully.",
              }
        )
      }
    } catch (error) {
      console.error("Error moving items:", error)
      toast({
        title: "Error",
        description: "Failed to move items",
        variant: "destructive",
      })
    }
    onRefresh()
  }

  return { sensors, activeId, handleDragStart, handleDragEnd }
}
