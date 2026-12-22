"use client"

import { useContext, type MouseEvent, type PointerEvent } from "react"
import { useDraggable } from "@dnd-kit/core"
import { GripVertical } from "lucide-react"
import type { GoalGroup, GoalTreeNode } from "@/app/actions/goal-groups"
import { cn } from "@/lib/utils"
import { AddMenu, GoalControls, GroupControls } from "./canvas-controls"
import { GROUP_GAP, GROUP_PADDING_X } from "./canvas-drop"
import { CanvasStateContext } from "./canvas-state"
import { GoalCardContent, describeGoalCard } from "./goal-row-content"
import type { GoalNodeData, GroupOperator } from "./types"
import { isOnControl } from "./use-canvas-view"

/** A longer list of Goals reads better in two columns than as a tower. */
const MAX_SINGLE_COLUMN = 8

/** `--op` is the group's colour. */
const OPERATOR_COLORS: Record<GroupOperator, string> = {
  AND: "[--op:var(--info)]",
  OR: "[--op:var(--chart-5)]",
  SUM: "[--op:var(--success)]",
}

/** Around the box that a drop would go into. */
export const DROP_TARGET = "ring-2 ring-ring/75"

/** Beside the outline of the focus, so that both can be seen. */
const SELECTED =
  "ring-2 ring-info ring-offset-1 ring-offset-background outline-offset-4"

/** Dragging, focus and state of an item's box. The grip and handle move it. */
function useCanvasItem(id: string, name: string) {
  const state = useContext(CanvasStateContext)
  const { movedIds, tabStopId, onPickUp, onFocusItem } = state
  const isSelected = state.selectedIds.includes(id)
  // Not its `attributes`: they are for dnd-kit's own keyboard dragging.
  const { setNodeRef, listeners } = useDraggable({ id })
  const isTarget = state.dropParentId === id

  return {
    box: {
      ref: setNodeRef,
      "data-id": id,
      "data-drop-target": isTarget || undefined,
      tabIndex: id === tabStopId ? 0 : -1,
      "aria-keyshortcuts": "M Space Enter A Delete",
    },
    /** Ends the item's name for a screen reader; a group has no such state. */
    selectedSuffix: isSelected ? ", selected" : "",
    className: cn(
      "focus-visible:outline-ring outline-offset-2 focus-visible:outline-3",
      movedIds.includes(id) && "opacity-35",
      isSelected && SELECTED,
      isTarget && DROP_TARGET
    ),
    /** Drags the item. Panning does not start here. */
    handle: {
      "data-drag-handle": "",
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (!isOnControl(event)) listeners?.onPointerDown?.(event)
      },
      // Capturing, so that such a click on the name does not rename the group.
      onClickCapture: (event: MouseEvent<HTMLElement>) => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) return
        const control = (event.target as Element).closest("input, button")
        if (control && !control.matches("[data-grip], [data-control^=name]"))
          return
        event.stopPropagation()
        onFocusItem(id)
        state.onToggleSelected(id)
      },
    },
    grip: (
      // The keyboard uses M on the item; a screen reader can press this.
      <button
        type="button"
        data-grip=""
        tabIndex={-1}
        aria-label={`Move ${name}`}
        onClick={(event) =>
          event.detail === 0 ? onPickUp(id) : onFocusItem(id)
        }
        className="text-muted-foreground grid h-7 w-5 shrink-0 cursor-grab place-items-center"
      >
        <GripVertical aria-hidden="true" className="size-4" />
      </button>
    ),
  }
}

/**
 * A Goal or a group with everything in it. `data-id` marks its box: the layout
 * is measured with it. Sizes in px have to match `canvas-columns.ts` and
 * `canvas-drop.ts`.
 */
export function CanvasNode({ node }: { node: GoalTreeNode }) {
  return node.type === "group" ? (
    <CanvasGroup group={node.data as GoalGroup}>
      {node.children ?? []}
    </CanvasGroup>
  ) : (
    <CanvasGoal goal={node.data as GoalNodeData} />
  )
}

function CanvasGoal({ goal }: { goal: GoalNodeData }) {
  const { label, target } = describeGoalCard(goal)
  const { box, className, handle, grip, selectedSuffix } = useCanvasItem(
    goal.id,
    label
  )
  return (
    <div
      {...box}
      {...handle}
      role="group"
      aria-label={`Goal: ${label}, ${target}${selectedSuffix}`}
      className={cn(
        "osrs-panel group/card relative flex min-h-10 min-w-[266px] cursor-grab items-center gap-2 rounded-md py-1 pr-2.5 pl-0.5",
        className
      )}
    >
      {grip}
      <GoalCardContent goal={goal} />
      <GoalControls id={goal.id} label={label} />
    </div>
  )
}

function CanvasGroup({
  group,
  children,
}: {
  group: GoalGroup
  children: GoalTreeNode[]
}) {
  const { logicalOperator: operator } = group
  const name = group.name || "Group"
  const { box, className, handle, grip, selectedSuffix } = useCanvasItem(
    group.id,
    name
  )
  const inTwoColumns =
    children.length > MAX_SINGLE_COLUMN &&
    children.every((child) => child.type === "goal")

  return (
    <div
      {...box}
      role="group"
      aria-label={`${operator} group: ${name}, ${children.length} inside${selectedSuffix}`}
      className={cn(
        "min-w-[344px] rounded-md border border-t-[3px] border-[hsl(var(--op)/0.6)] border-t-[hsl(var(--op))] bg-[color-mix(in_srgb,hsl(var(--op))_7%,hsl(var(--background)))]",
        OPERATOR_COLORS[operator],
        className
      )}
    >
      {/* Contained, so neither the name nor renaming it changes the width. */}
      <div
        {...handle}
        className="flex h-10 cursor-grab items-center gap-1.5 pr-1.5 pl-1 contain-inline-size"
      >
        {grip}
        <GroupControls group={group} />
      </div>
      <div
        data-canvas-children
        style={{
          gap: GROUP_GAP,
          padding: `2px ${GROUP_PADDING_X}px 8px`,
          ...(inTwoColumns && {
            gridTemplateRows: `repeat(${Math.ceil(children.length / 2)}, auto)`,
          }),
        }}
        className={
          inTwoColumns
            ? "grid auto-cols-[minmax(290px,1fr)] grid-flow-col"
            : "flex flex-col"
        }
      >
        {children.map((child) => (
          <CanvasNode key={child.id} node={child} />
        ))}
        {children.length === 0 && (
          <p className="border-muted-foreground/70 text-muted-foreground rounded-md border border-dashed px-3 py-2.5 text-[13px]">
            Empty groups never complete. Add a goal or drop one here.
          </p>
        )}
      </div>
      <AddMenu
        parentId={group.id}
        parentName={name}
        className="mx-1.5 mb-1.5"
      />
    </div>
  )
}
