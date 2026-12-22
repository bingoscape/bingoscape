"use client"

import { useCallback, useMemo, useRef, useState } from "react"
import type { RefObject } from "react"
import { createGoals, deleteGoal, type NewGoalInput } from "@/app/actions/bingo"
import {
  createGoalGroup,
  deleteGoalGroup,
  groupGoalItems,
  updateGoalGroup,
  type GoalTreeNode,
} from "@/app/actions/goal-groups"
import {
  appendNode,
  groupNodes,
  hasNode,
  neighbourOf,
  newGoal,
  newGroup,
  removeNode,
  updateGoalValues,
  updateGroup,
  type GroupUpdate,
} from "./canvas-edits"
import { listNodes, topMost, type Tree } from "./canvas-moves"
import { saveGoal } from "./goal-edit-form"
import type { useItemFocus } from "./use-canvas-moves"
import type { TreeChange } from "./use-optimistic-tree"
import type { AddGoalResult } from "./use-pending-goals"

/** The one thing that is open for editing on the canvas. */
export type Editing =
  /** The "+ Add" menu and the quick-add popover of a parent; `null` is the Tile. */
  | { kind: "menu" | "quick-add"; id: string | null }
  | { kind: "name" | "operator" | "number"; id: string }
  | { kind: "goal" | "delete"; id: string }

/** Text being typed on the canvas, with its selection. */
export interface Draft {
  text: string
  start: number
  end: number
}

/** The control names of `data-control`; the Tile itself is "root". */
export const controlKey = (
  control: "add" | "name" | "operator" | "number" | "edit" | "delete",
  id: string | null
) => `${control}:${id ?? "root"}`

interface CanvasEditsOptions {
  tileId: string
  tree: Tree
  focusElement: ReturnType<typeof useItemFocus>["focusElement"]
  change: (change: TreeChange) => void
}

/**
 * Adding, editing and deleting on the canvas. What is open and typed is kept
 * here, because an item is mounted again when it changes its column.
 */
export function useCanvasEdits({
  tileId,
  tree,
  focusElement,
  change,
}: CanvasEditsOptions) {
  const [opened, setEditing] = useState<Editing | null>(null)
  // An item that is gone (deleted elsewhere) cannot be edited on.
  const editing =
    opened && (opened.id === null || hasNode(tree, opened.id)) ? opened : null
  const [drawer, setDrawer] = useState<{
    isOpen: boolean
    parentId: string | null
  }>({ isOpen: false, parentId: null })
  const draft = useRef<Draft>({ text: "", start: 0, end: 0 })
  /** Item or control that gets the focus once everything is closed. */
  const opener = useRef<string | null>(null)

  /** For `onCloseAutoFocus`. A click elsewhere has already moved the focus. */
  const returnFocus = useCallback(
    (event: Event) => {
      event.preventDefault()
      const { activeElement } = document
      if (activeElement && activeElement !== document.body) return
      if (opener.current) focusElement(opener.current)
    },
    [focusElement]
  )

  const actions = useMemo(() => {
    /** A change of an item. Nothing to save when creating that item failed. */
    const changeItem = (
      id: string,
      {
        save,
        ...rest
      }: Omit<TreeChange, "save"> & {
        save: () => ReturnType<TreeChange["save"]>
      }
    ) =>
      change({
        ...rest,
        save: async (now) =>
          hasNode(now, id) ? await save() : { success: true },
      })
    const editText = (kind: "name" | "number", id: string, text: string) => {
      draft.current = { text, start: 0, end: text.length }
      setEditing({ kind, id })
    }

    return {
      /** `from` gets the focus back. */
      open: (next: Editing, from?: string) => {
        if (from) opener.current = from
        setEditing(next)
      },
      /** Closes it, unless something else was opened since. */
      close: (kind: Editing["kind"]) =>
        setEditing((now) => (now?.kind === kind ? null : now)),
      openDrawer: (parentId: string | null) => {
        setEditing(null)
        setDrawer({ isOpen: true, parentId })
      },
      closeDrawer: () => setDrawer((now) => ({ ...now, isOpen: false })),
      editText,
      keepDraft: (now: Draft) => {
        draft.current = now
      },

      updateGroup: (id: string, update: GroupUpdate) =>
        changeItem(id, {
          apply: (now) => updateGroup(now, id, update),
          save: () => updateGoalGroup(id, update),
          failure: "Failed to update group",
        }),
      updateGoal: (id: string, input: NewGoalInput) =>
        changeItem(id, {
          apply: (now) => updateGoalValues(now, id, input),
          save: () => saveGoal(id, input),
          failure: "Failed to update goal",
        }),
      remove: ({ id, type }: GoalTreeNode) => {
        opener.current = neighbourOf(tree, id) ?? controlKey("add", null)
        changeItem(id, {
          apply: (now) => removeNode(now, id),
          save: () => (type === "group" ? deleteGoalGroup(id) : deleteGoal(id)),
          failure: `Failed to delete ${type}`,
        })
      },

      // New items get their id here, so they can be edited and moved at once:
      // those changes are saved later, when the server knows the id too.
      addGoal: (parentId: string | null, input: NewGoalInput) =>
        new Promise<AddGoalResult>((resolve) => {
          const id = crypto.randomUUID()
          const node = newGoal(id, tileId, parentId, input)
          const failed = {
            success: false,
            error: "Failed to add goal",
          } as const
          change({
            apply: (now) => appendNode(now, parentId, node),
            save: async () => {
              try {
                const result = await createGoals(tileId, [input], {
                  parentGroupId: parentId,
                  goalId: id,
                })
                resolve(result.success ? { success: true } : failed)
                return result
              } catch (error) {
                resolve(failed)
                throw error
              }
            },
            failure: failed.error,
          })
        }),
      addGroup: (parentId: string | null) => {
        const id = crypto.randomUUID()
        const node = newGroup(id, tileId, parentId)
        change({
          apply: (now) => appendNode(now, parentId, node),
          save: () => createGoalGroup(tileId, "AND", parentId, 1, id),
          failure: "Failed to create group",
        })
        editText("name", id, "")
      },
      /** For at least two items with the same parent. */
      groupItems: (selectedIds: readonly string[]) => {
        const ids = topMost(tree, selectedIds)
        const parentId =
          listNodes(tree).find(({ node }) => node.id === ids[0])?.parentId ??
          null
        const id = crypto.randomUUID()
        const group = newGroup(id, tileId, parentId)
        change({
          apply: (now) => groupNodes(now, ids, group),
          save: () => groupGoalItems(tileId, ids, id),
          failure: "Failed to group items",
        })
        editText("name", id, "")
      },
    }
  }, [change, tileId, tree])

  return {
    editing,
    drawer,
    draft: draft as RefObject<Draft>,
    actions,
    returnFocus,
  }
}

export type CanvasEdits = ReturnType<typeof useCanvasEdits>
