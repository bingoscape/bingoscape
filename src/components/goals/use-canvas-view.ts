"use client"

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import type { KeyboardEvent, PointerEvent, RefObject } from "react"
import type { GoalTreeNode } from "@/app/actions/goal-groups"
import { isTypingTarget } from "@/components/event-workspace/keyboard"
import {
  MIN_ZOOM,
  fitCamera,
  revealPlace,
  zoomAt,
  type Camera,
} from "./canvas-camera"
import {
  READABLE_ZOOM,
  balanceColumns,
  bestColumnCount,
  nextColumnCount,
  type ColumnRun,
  type Size,
} from "./canvas-columns"
import type { Point } from "./canvas-drop"

const BUTTON_ZOOM_STEP = 1.2
/** Zoom per px of wheel movement (exponential). */
const WHEEL_ZOOM_SPEED = 0.0015

const innerSize = (element: HTMLElement): Size => ({
  width: element.clientWidth,
  height: element.clientHeight,
})
const outerSize = (element: HTMLElement): Size => ({
  width: element.offsetWidth,
  height: element.offsetHeight,
})

/**
 * Whether a press belongs to a button or field, or to a list that one of them
 * opened: React passes on the events of those although they are drawn elsewhere.
 */
export const isOnControl = ({
  target,
  currentTarget,
}: PointerEvent<HTMLElement>) =>
  !currentTarget.contains(target as Element) ||
  !!(target as Element).closest("input, button:not([data-grip])")

/** The boxes of all Goals and groups. */
export const canvasItems = (world: HTMLElement): HTMLElement[] =>
  Array.from(world.querySelectorAll<HTMLElement>("[data-id]"))

/**
 * The natural size of every top-level item. A column stretches its items to
 * its own width, so that is lifted while measuring; the sizes then do not
 * depend on the current columns.
 */
function measureItems(world: HTMLElement): Size[] {
  const items = Array.from(
    world.querySelectorAll<HTMLElement>("[data-canvas-column] > [data-id]")
  )
  for (const item of items) item.style.width = "min-content"
  const sizes = items.map(outerSize)
  for (const item of items) item.style.width = ""
  return sizes
}

type Places = ReadonlyMap<string, Point>

/** Where an item is in the Tile, without pan, zoom or running animations. */
function measurePlace(world: HTMLElement, element: HTMLElement): Point {
  let x = 0
  let y = 0
  let parent: HTMLElement | null = element
  while (parent && parent !== world) {
    x += parent.offsetLeft
    y += parent.offsetTop
    parent = parent.offsetParent as HTMLElement | null
  }
  return { x, y }
}

const measurePlaces = (world: HTMLElement): Places =>
  new Map(
    canvasItems(world).map((element) => [
      element.dataset.id!,
      measurePlace(world, element),
    ])
  )

/** Lets every item that has a new place glide there from its old one. */
function animateMoves(world: HTMLElement, before: Places, after: Places) {
  const shift = (id: string | undefined): Point => {
    const from = id && before.get(id)
    const to = id && after.get(id)
    return from && to ? { x: from.x - to.x, y: from.y - to.y } : { x: 0, y: 0 }
  }
  const moves = canvasItems(world).flatMap((element) => {
    // A group already carries its children along.
    const group = element.parentElement?.closest<HTMLElement>("[data-id]")
    const own = shift(element.dataset.id)
    const carried = shift(group?.dataset.id)
    const x = own.x - carried.x
    const y = own.y - carried.y
    return x || y ? [{ element, x, y }] : []
  })
  if (
    moves.length === 0 ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return
  for (const { element, x, y } of moves) {
    element.animate(
      [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }],
      { duration: 200, easing: "ease-out" }
    )
  }
}

interface CanvasViewOptions {
  /** On the visible part of the canvas. */
  viewRef: RefObject<HTMLDivElement | null>
  /** On the element inside it that pan and zoom transform. */
  worldRef: RefObject<HTMLDivElement | null>
  /** Keeps columns and camera as they are, during a drag. */
  isFrozen: boolean
  /** Runs when the items of a new tree are in their places. */
  onLayout: () => void
  /** A click on the background, as opposed to a pan. */
  onBackgroundClick: () => void
}

/** Columns, pan and zoom of the Goal canvas. */
export function useCanvasView(
  tree: readonly GoalTreeNode[],
  {
    viewRef,
    worldRef,
    isFrozen,
    onLayout,
    onBackgroundClick,
  }: CanvasViewOptions
) {
  const [columns, setColumns] = useState<ColumnRun[]>([])
  /** `null` until the Tile was measured. */
  const [camera, setCamera] = useState<Camera | null>(null)
  // A new object asks for the best column count and for fitting the Tile.
  const [fit, setFit] = useState({ minZoom: READABLE_ZOOM })
  const fitted = useRef<typeof fit | null>(null)
  const places = useRef<Places>(new Map())

  // Runs again after setColumns, with the same sizes, and then finishes.
  useLayoutEffect(() => {
    const view = viewRef.current
    const world = worldRef.current
    if (!view || !world) return
    if (isFrozen) return onLayout()

    const items = measureItems(world)
    const isFitting = fitted.current !== fit
    const count = isFitting
      ? bestColumnCount(items, innerSize(view))
      : nextColumnCount(columns.length, items, innerSize(view))
    const next = balanceColumns(
      items.map((item) => item.height),
      count
    )
    if (
      next.length !== columns.length ||
      next.some((run, i) => run.end !== columns[i]!.end)
    ) {
      setColumns(next)
      return
    }

    if (isFitting) {
      fitted.current = fit
      setCamera(fitCamera(outerSize(world), innerSize(view), fit.minZoom))
    }
    const now = measurePlaces(world)
    animateMoves(world, places.current, now)
    places.current = now
    onLayout()
  }, [tree, columns, fit, isFrozen, viewRef, worldRef, onLayout])

  useEffect(() => {
    let width = window.innerWidth
    const onResize = () => {
      if (window.innerWidth === width) return
      width = window.innerWidth
      setFit({ minZoom: READABLE_ZOOM })
    }
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  // Not `onWheel`: React's wheel listener is passive, so the page would zoom.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const { deltaX, deltaY, shiftKey } = event
      if (event.ctrlKey || event.metaKey) {
        const { left, top } = view.getBoundingClientRect()
        const at = { x: event.clientX - left, y: event.clientY - top }
        const factor = Math.exp(-deltaY * WHEEL_ZOOM_SPEED)
        setCamera((now) => now && zoomAt(now, now.zoom * factor, at))
        return
      }
      // Shift turns a plain wheel sideways; some browsers already did that.
      const sideways = shiftKey && deltaX === 0
      setCamera(
        (now) =>
          now && {
            ...now,
            x: now.x - (sideways ? deltaY : deltaX),
            y: now.y - (sideways ? 0 : deltaY),
          }
      )
    }
    view.addEventListener("wheel", onWheel, { passive: false })
    return () => view.removeEventListener("wheel", onWheel)
  }, [viewRef])

  const panBy = useCallback(
    (x: number, y: number) =>
      setCamera((now) => now && { ...now, x: now.x + x, y: now.y + y }),
    []
  )
  /** Pans until a part of the canvas, in unscaled px, is in view. */
  const reveal = useCallback(
    (place: Point & Size) => {
      const view = viewRef.current
      if (view)
        setCamera((now) => now && revealPlace(now, place, innerSize(view)))
    },
    [viewRef]
  )
  const revealItem = useCallback(
    (item: HTMLElement) => {
      const world = worldRef.current
      if (world) reveal({ ...measurePlace(world, item), ...outerSize(item) })
    },
    [worldRef, reveal]
  )

  const zoomBy = (factor: number) => {
    const view = viewRef.current
    if (!view) return
    const { width, height } = innerSize(view)
    setCamera(
      (now) =>
        now && zoomAt(now, now.zoom * factor, { x: width / 2, y: height / 2 })
    )
  }

  const zoomIn = () => zoomBy(BUTTON_ZOOM_STEP)
  const zoomOut = () => zoomBy(1 / BUTTON_ZOOM_STEP)
  const fitToScreen = () => setFit({ minZoom: MIN_ZOOM })

  /** For the view, so that it works on the items and on the zoom buttons. */
  const onZoomKey = (event: KeyboardEvent<HTMLElement>) => {
    const { target, currentTarget, key } = event
    if (event.ctrlKey || event.metaKey || event.altKey) return
    // Lists of the controls are drawn elsewhere; React still tells about them.
    if (!currentTarget.contains(target as Element) || isTypingTarget(target))
      return
    if (key === "+" || key === "=") zoomIn()
    else if (key === "-") zoomOut()
    else if (key === "0") fitToScreen()
    else return
    event.preventDefault()
  }

  /** The last pointer position of a running pan. */
  const panFrom = useRef<Point | null>(null)
  /** How far it went, as the hand is never quite still during a click. */
  const panned = useRef(0)
  const endPan = () => {
    panFrom.current = null
  }

  return {
    columns,
    camera,
    panBy,
    reveal,
    revealItem,
    zoomIn,
    zoomOut,
    fitToScreen,
    onZoomKey,
    /** For the element behind the Tile. */
    panHandlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0 || isOnControl(event)) return
        // Those are dragged.
        if ((event.target as Element).closest("[data-drag-handle]")) return
        event.currentTarget.setPointerCapture(event.pointerId)
        panFrom.current = { x: event.clientX, y: event.clientY }
        panned.current = 0
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const from = panFrom.current
        if (!from) return
        const to = { x: event.clientX, y: event.clientY }
        panFrom.current = to
        panned.current += Math.hypot(to.x - from.x, to.y - from.y)
        panBy(to.x - from.x, to.y - from.y)
      },
      onPointerUp: () => {
        if (panFrom.current && panned.current < 5) onBackgroundClick()
        endPan()
      },
      onPointerCancel: endPan,
    },
  }
}
