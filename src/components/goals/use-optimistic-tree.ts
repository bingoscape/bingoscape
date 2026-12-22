"use client"

import {
  startTransition,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { toast } from "@/hooks/use-toast"
import type { Tree } from "./canvas-moves"

/** One change to the Goal tree: shown at once, then saved. */
export interface TreeChange {
  /**
   * The tree with the change. Runs again whenever the page data or an earlier
   * change is different, so find items by id, and return the tree as it is
   * when there is nothing to change (any more).
   */
  apply: (tree: Tree) => Tree
  /**
   * Saves it. `tree` is what the server has by now: without this change, and
   * without earlier ones that failed.
   */
  save: (tree: Tree) => Promise<{ success: boolean; error?: string }>
  /** Title of the toast when saving fails. */
  failure: string
}

/**
 * The page's Goal tree with the changes that are not in it yet. They are saved
 * one after another. After the last one the page data is refreshed, and the
 * changes go in the same render that brings the new data, so nothing jumps.
 */
export function useOptimisticTree(saved: Tree, onRefresh: () => void) {
  /** The saved ones in the order of saving, then the ones still to be saved. */
  const [changes, setChanges] = useState<readonly TreeChange[]>([])
  // How many of them the page data has. A state of its own: only transitions
  // set it. In one queue with urgent updates, React would make a new list on
  // every render while a refresh is running.
  const [absorbed, setAbsorbed] = useState(0)
  const [isSaving, setIsSaving] = useState(false)
  const tree = useMemo(
    () =>
      changes.slice(absorbed).reduce((now, change) => change.apply(now), saved),
    [changes, absorbed, saved]
  )

  const page = useRef({ saved, absorbed, onRefresh })
  useLayoutEffect(() => {
    page.current = { saved, absorbed, onRefresh }
  }, [saved, absorbed, onRefresh])
  const done = useRef<TreeChange[]>([])
  const queue = useRef({ length: 0, last: Promise.resolve() })

  const change = useCallback((next: TreeChange) => {
    const fail = (reason?: string) => {
      setChanges((now) => now.filter((other) => other !== next))
      toast({
        title: next.failure,
        description: reason || "Your change was undone. Try again.",
        variant: "destructive",
      })
    }
    const run = async () => {
      let isReachable = true
      try {
        const { saved, absorbed } = page.current
        const result = await next.save(
          done.current
            .slice(absorbed)
            .reduce((now, earlier) => earlier.apply(now), saved)
        )
        if (result.success) done.current.push(next)
        else fail(result.error)
      } catch (error) {
        console.error("Error saving a goal change:", error)
        fail()
        isReachable = false
      }
      if (--queue.current.length > 0) return
      // Without a network, a refresh would replace the page with the browser's
      // error page. What was saved stays shown on top of the old page data.
      if (!isReachable) return setIsSaving(false)
      startTransition(() => {
        page.current.onRefresh()
        setAbsorbed(done.current.length)
        setIsSaving(false)
      })
    }
    setIsSaving(true)
    setChanges((now) => [...now, next])
    queue.current.length++
    queue.current.last = queue.current.last.then(run)
  }, [])

  return { tree, isSaving, change }
}
