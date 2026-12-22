"use client"

import { useMemo } from "react"
import { X } from "lucide-react"
import type { GoalGroup } from "@/app/actions/goal-groups"
import { Button } from "@/components/ui/button"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { AddGoalDrawer } from "./add-goal-drawer"
import { listNodes, nameOf, type Tree } from "./canvas-moves"
import {
  ConfirmDeleteDialog,
  deleteGoalText,
  deleteGroupText,
} from "./confirm-delete-dialog"
import { GoalEditForm } from "./goal-edit-form"
import { QuickAddBar } from "./quick-add-bar"
import type { GoalNodeData } from "./types"
import { controlKey, type CanvasEdits } from "./use-canvas-edits"
import { leaveEscapeToField } from "./utils"

const POPOVER_WIDTH = 356
/** That, with its distance to the item and to the edge of the window. */
const POPOVER_SPACE = POPOVER_WIDTH + 16

/**
 * The part of an item that is in the window, narrowed when there is no room for
 * a popover on either side of it: the popover then covers its right end.
 */
function anchorRect(element: HTMLElement | undefined): DOMRect {
  const { innerWidth, innerHeight } = window
  const rect = element?.getBoundingClientRect() ?? new DOMRect()
  const inside = (value: number, max: number) =>
    Math.min(Math.max(value, 0), max)
  const top = inside(rect.top, innerHeight)
  const bottom = inside(rect.bottom, innerHeight)
  let left = inside(rect.left, innerWidth)
  let right = inside(rect.right, innerWidth)
  if (left < POPOVER_SPACE && innerWidth - right < POPOVER_SPACE) {
    right = innerWidth - POPOVER_SPACE
    left = Math.min(left, right)
  }
  return new DOMRect(left, top, right - left, bottom - top)
}

interface CanvasOverlaysProps {
  tileId: string
  tree: Tree
  edits: CanvasEdits
  elementOf: (key: string) => HTMLElement | undefined
  onRefresh: () => void
  womLinked: boolean
  onOpenTrackerSettings?: () => void
}

/**
 * Popovers, dialog and drawer of the canvas. They are outside the element that
 * is zoomed, so they keep their size, and an item that is mounted again does
 * not take them along.
 */
export function CanvasOverlays({
  tileId,
  tree,
  edits: { editing, drawer, actions, returnFocus },
  elementOf,
  onRefresh,
  womLinked,
  onOpenTrackerSettings,
}: CanvasOverlaysProps) {
  const nodes = listNodes(tree)
  const find = (id: string | null) => nodes.find(({ node }) => node.id === id)
  const place = find(editing?.id ?? null)
  const node = place?.node
  const parentName = node ? nameOf(node) : "the top level"

  const anchorKey = editing?.id ?? controlKey("add", null)
  // Looks the element up every time, as it can be a new one by then.
  const anchor = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () => anchorRect(elementOf(anchorKey)),
      },
    }),
    [anchorKey, elementOf]
  )

  const popover = editing?.kind === "quick-add" || editing?.kind === "goal"

  return (
    <>
      {popover && (
        <Popover
          key={`${editing.kind} ${anchorKey}`}
          open
          onOpenChange={(isOpen) => !isOpen && actions.close(editing.kind)}
        >
          <PopoverAnchor virtualRef={anchor} />
          <PopoverContent
            side="right"
            align="start"
            sideOffset={8}
            // Follows the item while the canvas pans, zooms and animates.
            updatePositionStrategy="always"
            onEscapeKeyDown={leaveEscapeToField}
            onCloseAutoFocus={returnFocus}
            aria-label={
              editing.kind === "goal" ? "Edit goal" : `Add to ${parentName}`
            }
            style={{ width: POPOVER_WIDTH }}
            className="max-h-(--radix-popover-content-available-height) overflow-y-auto p-3"
          >
            {editing.kind === "goal" ? (
              node && (
                <>
                  <h4 className="mb-2 text-sm font-semibold">Edit goal</h4>
                  <GoalEditForm
                    goalId={node.id}
                    goalData={node.data as GoalNodeData}
                    parentOperator={
                      (find(place.parentId)?.node.data as GoalGroup | undefined)
                        ?.logicalOperator
                    }
                    onSave={(input) => actions.updateGoal(node.id, input)}
                    onClose={() => actions.close("goal")}
                  />
                </>
              )
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h4 className="min-w-0 truncate text-sm font-semibold">
                    Add to {parentName}
                  </h4>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label="Close"
                    className="size-7 shrink-0 p-0"
                    onClick={() => actions.close("quick-add")}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
                <QuickAddBar
                  onAdd={(input) => actions.addGoal(editing.id, input)}
                  womLinked={womLinked}
                  onOpenTrackerSettings={
                    onOpenTrackerSettings &&
                    (() => {
                      actions.close("quick-add")
                      onOpenTrackerSettings()
                    })
                  }
                  focusOnMount="force"
                />
                <p className="text-muted-foreground mt-2 text-xs">
                  New goals go to the end. This stays open so you can add more.
                </p>
              </>
            )}
          </PopoverContent>
        </Popover>
      )}
      {editing?.kind === "delete" && node && (
        <ConfirmDeleteDialog
          open
          onOpenChange={(isOpen) => !isOpen && actions.close("delete")}
          {...(node.type === "group"
            ? deleteGroupText((node.data as GoalGroup).name)
            : deleteGoalText(nameOf(node)))}
          onConfirm={() => actions.remove(node)}
          onCloseAutoFocus={returnFocus}
        />
      )}
      <AddGoalDrawer
        open={drawer.isOpen}
        onOpenChange={(isOpen) => !isOpen && actions.closeDrawer()}
        tileId={tileId}
        parentGroupId={drawer.parentId}
        onRefresh={onRefresh}
        womLinked={womLinked}
        onOpenTrackerSettings={onOpenTrackerSettings}
        onCloseAutoFocus={returnFocus}
      />
    </>
  )
}
