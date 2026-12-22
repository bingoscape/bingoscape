"use client"

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { FocusEvent, KeyboardEvent, RefObject } from "react"
import {
  PointerSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type Modifier,
} from "@dnd-kit/core"
import { getEventCoordinates } from "@dnd-kit/utilities"
import { placeGoalItems, type GoalGroup } from "@/app/actions/goal-groups"
import type { Camera } from "./canvas-camera"
import type { Size } from "./canvas-columns"
import {
  dropMarker,
  findDropPosition,
  isSamePlace,
  type CanvasGeometry,
  type DropPosition,
  type Point,
} from "./canvas-drop"
import {
  followPlace,
  listNodes,
  listPlaces,
  moveNodes,
  nameOf,
  topMost,
  type Place,
  type Tree,
} from "./canvas-moves"
import { controlKey, type CanvasEdits } from "./use-canvas-edits"
import type { useCanvasSelection } from "./use-canvas-selection"
import { canvasItems } from "./use-canvas-view"
import type { TreeChange } from "./use-optimistic-tree"

/** The canvas pans while a drag is this close to its edge, on either side. */
const EDGE = 36
/** Speed of that, in px per second. */
const EDGE_SPEED = 500
/** From the pointer to the corner of the drag chip. */
const CHIP_OFFSET = { x: 14, y: 12 }

/** Items being moved, by pointer or keyboard. */
export interface Move {
  /** Never an item together with a group it is in. */
  ids: readonly string[]
  by: "pointer" | "keyboard"
  /** Where a drop would put them; `null` where nothing can be dropped. */
  place: DropPosition | null
}

interface CanvasMovesOptions {
  tileId: string
  tree: Tree
  viewRef: RefObject<HTMLDivElement | null>
  worldRef: RefObject<HTMLDivElement | null>
  camera: Camera | null
  panBy: (x: number, y: number) => void
  reveal: (place: Point & Size) => void
  revealItem: (item: HTMLElement) => void
  focus: ReturnType<typeof useItemFocus>
  move: Move | null
  setMove: (move: Move | null) => void
  selection: Pick<
    ReturnType<typeof useCanvasSelection>,
    "selectedIds" | "toggle" | "clear"
  >
  announce: (text: string) => void
  change: (change: TreeChange) => void
  edits: CanvasEdits["actions"]
}

/** Whether an element lost the focus only because the window did. */
const isWindowBlur = (event: FocusEvent) =>
  document.activeElement === event.target

const isSame = (a: DropPosition | null, b: DropPosition | null) =>
  a?.parentId === b?.parentId &&
  a?.index === b?.index &&
  a?.atColumnEnd === b?.atColumnEnd

/**
 * The focus on the canvas, on an item or one of its controls. The key of an
 * element is its `data-id` or `data-control`. An item that changes its column
 * or parent is mounted again, which loses the focus, so `restoreFocus` runs
 * after every layout.
 */
export function useItemFocus(worldRef: RefObject<HTMLDivElement | null>) {
  /** The focused element, also while it is not mounted. */
  const focusedKey = useRef<string | null>(null)
  const rememberFocus = useCallback((key: string | null) => {
    focusedKey.current = key
  }, [])
  const elementOf = useCallback(
    (key: string) =>
      worldRef.current?.querySelector<HTMLElement>(
        `[data-id="${key}"], [data-control="${key}"]`
      ) ?? undefined,
    [worldRef]
  )
  const focusElement = useCallback(
    (key: string) => elementOf(key)?.focus({ preventScroll: true }),
    [elementOf]
  )
  const restoreFocus = useCallback(() => {
    if (focusedKey.current && document.activeElement === document.body)
      focusElement(focusedKey.current)
  }, [focusElement])
  const focusTabStop = useCallback(
    () =>
      worldRef.current
        ?.querySelector<HTMLElement>('[data-id][tabindex="0"]')
        ?.focus({ preventScroll: true }),
    [worldRef]
  )
  return { rememberFocus, elementOf, focusElement, focusTabStop, restoreFocus }
}

/** Moving Goals and groups on the canvas, by pointer (dnd-kit) and keyboard. */
export function useCanvasMoves({
  tileId,
  tree,
  viewRef,
  worldRef,
  camera,
  panBy,
  reveal,
  revealItem,
  focus: { rememberFocus, elementOf, focusElement },
  move,
  setMove,
  selection,
  announce,
  change,
  edits,
}: CanvasMovesOptions) {
  const [marker, setMarker] = useState<ReturnType<typeof dropMarker> | null>(
    null
  )
  const [lastFocusedId, setLastFocusedId] = useState<string | null>(null)
  const [isFocusInside, setIsFocusInside] = useState(false)
  const pointer = useRef<Point>({ x: 0, y: 0 })
  const dragStart = useRef<Point>({ x: 0, y: 0 })

  const nodes = useMemo(() => listNodes(tree), [tree])
  const find = useCallback(
    (id: string | null) => nodes.find(({ node }) => node.id === id),
    [nodes]
  )
  /** The one item that Tab reaches. */
  const tabStopId = find(lastFocusedId)?.node.id ?? tree[0]?.id ?? null

  const nameAll = (ids: readonly string[]) => {
    const first = find(ids[0]!)
    return ids.length > 1
      ? `${ids.length} items`
      : first
        ? nameOf(first.node)
        : ""
  }

  const describePlace = (ids: readonly string[], place: Place | null) => {
    if (!place) return "Can't drop here"
    if (isSamePlace(tree, { ...place, atColumnEnd: false }, ids))
      return "Stays here"
    const parent = find(place.parentId)
    return `Into ${parent ? nameOf(parent.node) : "the top level"}, place ${place.index + 1}`
  }

  /** Rectangles read while an item glides to its place would be wrong. */
  const finishAnimations = useCallback(() => {
    if (!worldRef.current) return
    for (const item of canvasItems(worldRef.current))
      for (const animation of item.getAnimations()) animation.finish()
  }, [worldRef])

  const zoom = camera?.zoom ?? 1
  const readGeometry = useCallback((): CanvasGeometry | null => {
    if (!viewRef.current || !worldRef.current) return null
    return {
      view: viewRef.current.getBoundingClientRect(),
      tile: worldRef.current.getBoundingClientRect(),
      nodes: new Map(
        canvasItems(worldRef.current).map((item) => [
          item.dataset.id!,
          item.getBoundingClientRect(),
        ])
      ),
      zoom,
    }
  }, [viewRef, worldRef, zoom])

  /** Finds the place under the pointer, for the items as they are right now. */
  const placeUnderPointer = useCallback(
    (ids: readonly string[]) => {
      const geometry = readGeometry()
      return geometry && findDropPosition(tree, geometry, pointer.current, ids)
    },
    [readGeometry, tree]
  )
  const track = useCallback(() => {
    if (move?.by !== "pointer") return
    const place = placeUnderPointer(move.ids)
    if (!isSame(place, move.place)) setMove({ ...move, place })
  }, [move, placeUnderPointer, setMove])

  // Pan, zoom and new page data move the canvas under a pointer that is still.
  useLayoutEffect(track, [camera, track])

  // The marker follows the place, and the canvas when that moves.
  useLayoutEffect(() => {
    const view = viewRef.current
    const geometry = move?.place && readGeometry()
    if (!move?.place || !view || !geometry) return setMarker(null)
    if (move.by === "pointer" && isSamePlace(tree, move.place, move.ids))
      return setMarker(null)
    const line = dropMarker(tree, geometry, move.place, move.ids)
    setMarker({
      ...line,
      left: line.left - geometry.view.left - view.clientLeft,
      top: line.top - geometry.view.top - view.clientTop,
    })
  }, [move, tree, camera, readGeometry, viewRef])

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY }
    }
    window.addEventListener("pointermove", onPointer, true)
    window.addEventListener("pointerup", onPointer, true)
    return () => {
      window.removeEventListener("pointermove", onPointer, true)
      window.removeEventListener("pointerup", onPointer, true)
    }
  }, [])

  // Pans at the edge of the view, also while the pointer rests there.
  const isDragging = move?.by === "pointer"
  useEffect(() => {
    if (!isDragging) return
    let last = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      // A page that was in the background must not jump.
      const distance = (Math.min(now - last, 50) / 1000) * EDGE_SPEED
      last = now
      const view = viewRef.current?.getBoundingClientRect()
      const tile = worldRef.current?.getBoundingClientRect()
      if (view && tile) {
        // Only while there is more of the Tile to see on that side.
        const pan = (
          at: number,
          from: number,
          to: number,
          a: number,
          b: number
        ) =>
          Math.abs(at - from) < EDGE && a < from + EDGE
            ? distance
            : Math.abs(at - to) < EDGE && b > to - EDGE
              ? -distance
              : 0
        const { x, y } = pointer.current
        const panX = pan(x, view.left, view.right, tile.left, tile.right)
        const panY = pan(y, view.top, view.bottom, tile.top, tile.bottom)
        if (panX || panY) panBy(panX, panY)
      }
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [isDragging, panBy, viewRef, worldRef])

  /** A selected item takes the whole selection along. */
  const movedWith = (id: string) =>
    selection.selectedIds.includes(id)
      ? topMost(tree, selection.selectedIds)
      : [id]

  /** Ends a move. Without a place it is cancelled. */
  const drop = (ids: readonly string[], place: Place | null) => {
    setMove(null)
    const names = ids.flatMap((id) => find(id) ?? [])
    if (!place || names.length !== ids.length)
      return announce("Move cancelled.")
    if (isSamePlace(tree, { ...place, atColumnEnd: false }, ids))
      return announce("Not moved.")

    const placeIn = followPlace(tree, ids, place)
    change({
      apply: (now) => moveNodes(now, ids, placeIn(now)),
      save: (now) => placeGoalItems(tileId, [...ids], placeIn(now)),
      failure:
        ids.length > 1
          ? "Failed to move items"
          : `Failed to move ${names[0]!.node.type}`,
    })
    announce(describePlace(ids, place).replace("Into", "Moved into") + ".")
    if (ids.length > 1) selection.clear()
  }

  const startKeyboardMove = (id: string) => {
    const ids = movedWith(id)
    const from = find(ids[0]!)
    if (!from) return
    finishAnimations()
    focusElement(id)
    // `index` does not count the moved items. None is above the first one.
    const { parentId, index } = from
    const place = { parentId, index, atColumnEnd: false }
    setMove({ ids, by: "keyboard", place })
    announce(
      `Picked up ${nameAll(ids)}. ${describePlace(ids, place)}. Arrow keys choose a place, Space drops, Escape cancels.`
    )
  }

  // One function for good, so that the items need no new one on every pan.
  const latestStart = useRef(startKeyboardMove)
  useLayoutEffect(() => {
    latestStart.current = startKeyboardMove
  })
  const pickUp = useCallback((id: string) => latestStart.current(id), [])

  const step = (ids: readonly string[], from: Place, by: 1 | -1) => {
    const places = listPlaces(tree, ids)
    const at = places.findIndex(
      (place) => place.parentId === from.parentId && place.index === from.index
    )
    const to = places[Math.min(Math.max(at + by, 0), places.length - 1)]!
    const place = { ...to, atColumnEnd: false }
    setMove({ ids, by: "keyboard", place })
    announce(describePlace(ids, place))

    const geometry = readGeometry()
    if (!geometry) return
    const line = dropMarker(tree, geometry, place, ids)
    reveal({
      x: (line.left - geometry.tile.left) / zoom,
      y: (line.top - geometry.tile.top) / zoom,
      width: line.width / zoom,
      height: line.height / zoom,
    })
  }

  const moveFocus = (id: string, key: string): string | undefined => {
    const at = nodes.findIndex(({ node }) => node.id === id)
    const { node, parentId, index } = nodes[at]!
    const sibling = (offset: number) =>
      nodes.find((n) => n.parentId === parentId && n.index === index + offset)
        ?.node.id
    const following = nodes[at + 1]?.node.id
    switch (key) {
      case "ArrowDown":
        return sibling(1) ?? following
      case "ArrowUp":
        return sibling(-1) ?? parentId ?? undefined
      case "ArrowRight":
        return node.children?.[0]?.id ?? following
      case "ArrowLeft":
        return parentId ?? sibling(-1)
      case "Home":
        return nodes[0]?.node.id
      case "End":
        return nodes.at(-1)?.node.id
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Only on an item itself, so never while typing or pressing a button in it.
    const { id } = (event.target as HTMLElement).dataset
    if (!id || !find(id)) return
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const { key } = event

    if (move?.by === "keyboard" && move.place) {
      if (key === "Escape") drop(move.ids, null)
      else if (key === " " || key === "Enter") {
        if (!event.repeat) drop(move.ids, move.place)
      } else if (key === "ArrowDown" || key === "ArrowRight")
        step(move.ids, move.place, 1)
      else if (key === "ArrowUp" || key === "ArrowLeft")
        step(move.ids, move.place, -1)
      else return
      event.preventDefault()
      return
    }
    if (move) return

    if (key === "m" || key === "M") {
      event.preventDefault()
      if (!event.repeat) startKeyboardMove(id)
    } else if (key.startsWith("Arrow") || key === "Home" || key === "End") {
      event.preventDefault()
      const next = moveFocus(id, key)
      if (next) focusElement(next)
    } else if (event.repeat) {
      return
    } else if (key === " ") {
      event.preventDefault()
      selection.toggle(id)
    } else if (key === "Enter") {
      event.preventDefault()
      const { node } = find(id)!
      if (node.type === "goal") edits.open({ kind: "goal", id }, id)
      else edits.editText("name", id, (node.data as GoalGroup).name ?? "")
    } else if (key === "a" || key === "A") {
      event.preventDefault()
      const { node, parentId } = find(id)!
      const target = node.type === "group" ? id : parentId
      const button = elementOf(controlKey("add", target))
      if (button) revealItem(button)
      edits.open({ kind: "menu", id: target }, id)
    } else if (key === "Delete" || key === "Backspace") {
      event.preventDefault()
      edits.open({ kind: "delete", id }, id)
    }
  }

  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    // Lists of the controls are drawn elsewhere; React still tells about them.
    if (!event.currentTarget.contains(target)) return
    const item = target.closest<HTMLElement>("[data-id]")
    rememberFocus(target.dataset.control ?? item?.dataset.id ?? null)
    if (item) {
      setLastFocusedId(item.dataset.id!)
      setIsFocusInside(true)
    }
    // A pressed item is where the pointer is; panning would pull it away.
    if (target.matches(":focus-visible")) revealItem(target)
  }
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (isWindowBlur(event)) return
    rememberFocus(null)
    setIsFocusInside(false)
    if (move?.by === "keyboard") drop(move.ids, null)
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  )
  const chipAtPointer: Modifier = useCallback(
    ({ activatorEvent, transform }) => {
      const at = activatorEvent && getEventCoordinates(activatorEvent)
      if (!at) return transform
      return {
        ...transform,
        x: transform.x + at.x - dragStart.current.x + CHIP_OFFSET.x,
        y: transform.y + at.y - dragStart.current.y + CHIP_OFFSET.y,
      }
    },
    []
  )

  return {
    marker,
    tabStopId,
    isFocusInside,
    pickUp,
    finishAnimations,
    /** Names the target, for the drag chip and the bar of a keyboard move. */
    placeText: move ? describePlace(move.ids, move.place) : "",
    movedName: move ? nameAll(move.ids) : "",
    chipAtPointer,
    /** For the element around the Tile. */
    keyHandlers: { onKeyDown, onFocus, onBlur },
    dndProps: {
      sensors,
      autoScroll: false,
      onDragStart: ({ active }: DragStartEvent) => {
        finishAnimations()
        const id = String(active.id)
        const rect = elementOf(id)?.getBoundingClientRect()
        dragStart.current = { x: rect?.left ?? 0, y: rect?.top ?? 0 }
        const ids = movedWith(id)
        setMove({ ids, by: "pointer", place: placeUnderPointer(ids) })
      },
      onDragMove: track,
      // The last `onDragMove` can be older than the release of the button.
      onDragEnd: () =>
        move ? drop(move.ids, placeUnderPointer(move.ids)) : setMove(null),
      onDragCancel: () => (move ? drop(move.ids, null) : setMove(null)),
    },
  }
}
