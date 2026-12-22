/**
 * A page with the Goal canvas for tests, and a small fake layout: jsdom has
 * none. Tests mock the server actions themselves.
 */
import { startTransition, useEffect, useState } from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import {
  makeGoal,
  makeGroup,
  makeTile,
} from "@/components/goal-setup/__tests__/fixtures"
import { GoalCanvas } from "@/components/goals/goal-canvas"
import type { Tile } from "@/types/model"
import "./dom-polyfills"

/** Goals by name, groups as `{ name: children }`. */
export type Spec = (string | Record<string, Spec>)[]

export function tileOf(spec: Spec): Tile {
  const goals: ReturnType<typeof makeGoal>[] = []
  const goalGroups: ReturnType<typeof makeGroup>[] = []
  const add = (items: Spec, parent: string | null) =>
    items.forEach((item, orderIndex) => {
      if (typeof item === "string") {
        goals.push(
          makeGoal({
            id: item,
            tileId: "t1",
            description: item,
            orderIndex,
            parentGroupId: parent,
          })
        )
        return
      }
      const [id, children] = Object.entries(item)[0]!
      goalGroups.push(makeGroup(id, "t1", "AND", 1, parent, orderIndex, id))
      add(children, id)
    })
  add(spec, null)
  return makeTile({ id: "t1", index: 0, title: "Tile", goals, goalGroups })
}

export const box = (id: string) =>
  document.querySelector<HTMLElement>(`[data-id="${id}"]`)!

/** What the canvas shows, written like a `Spec`. */
export function shown(): Spec {
  const all = Array.from(document.querySelectorAll<HTMLElement>("[data-id]"))
  const under = (parent: Element | null): Spec =>
    all
      .filter(
        (node) => (node.parentElement!.closest("[data-id]") ?? null) === parent
      )
      .map((node) =>
        node.querySelector("[data-canvas-children]")
          ? { [node.dataset.id!]: under(node) }
          : node.dataset.id!
      )
  return under(null)
}

// jsdom has no layout. This one is a single column: Goals 40 px high, groups
// with the header, padding and gaps of the real canvas.
export const VIEW = { width: 1000, height: 600 }
const parentBox = (node: HTMLElement) =>
  node.parentElement!.closest<HTMLElement>("[data-id]")
const childBoxes = (node: HTMLElement) =>
  Array.from(node.querySelectorAll<HTMLElement>("[data-id]")).filter(
    (child) => parentBox(child) === node
  )
function heightOf(node: HTMLElement): number {
  if (!node.querySelector("[data-canvas-children]")) return 40
  const children = childBoxes(node)
  return children.length === 0
    ? 95
    : 47 + children.reduce((sum, child) => sum + heightOf(child) + 8, 0)
}
function placeOf(node: HTMLElement): { x: number; y: number; width: number } {
  const parent = parentBox(node)
  const siblings = parent
    ? childBoxes(parent)
    : Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-canvas-column] > [data-id]"
        )
      )
  const at = parent ? placeOf(parent) : { x: 6, y: 13, width: 422 }
  const above = siblings
    .slice(0, siblings.indexOf(node))
    .reduce((sum, item) => sum + heightOf(item) + (parent ? 8 : 14), 0)
  return { x: at.x + 11, y: at.y + 45 + above, width: at.width - 22 }
}
function boxOf(element: HTMLElement) {
  if (element.dataset.id) {
    return { ...placeOf(element), height: heightOf(element) }
  }
  const top = Array.from(
    document.querySelectorAll<HTMLElement>("[data-canvas-column] > [data-id]")
  )
  const height = top.reduce((sum, item) => sum + heightOf(item) + 14, 61)
  return { x: 0, y: 0, width: 434, height }
}
export const camera = () => {
  const { transform } = document.querySelector<HTMLElement>(
    "[data-canvas-world]"
  )!.style
  const [x, y, zoom] = transform.match(/-?[\d.]+/g)!.map(Number)
  return { x: x!, y: y!, zoom: zoom! }
}
/** Where something is on screen. */
export function rectOf(element: HTMLElement): DOMRect {
  if (!element.closest("[data-canvas-world]"))
    return new DOMRect(0, 0, VIEW.width, VIEW.height)
  const { x, y, zoom } = camera()
  const at = boxOf(element)
  return new DOMRect(
    x + at.x * zoom,
    y + at.y * zoom,
    at.width * zoom,
    at.height * zoom
  )
}

class FakePointerEvent extends MouseEvent {
  readonly isPrimary = true
  readonly pointerId = 1
}

/** Call once in every test file. */
export const installLayout = () => {
  window.DOMRect ??= class {
    constructor(
      readonly x: number,
      readonly y: number,
      readonly width: number,
      readonly height: number
    ) {}
    get left() {
      return this.x
    }
    get top() {
      return this.y
    }
    get right() {
      return this.x + this.width
    }
    get bottom() {
      return this.y + this.height
    }
  } as unknown as typeof DOMRect
  const define = (name: string, get: (element: HTMLElement) => unknown) =>
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get() {
        return get(this as HTMLElement)
      },
    })
  define("clientWidth", () => VIEW.width)
  define("clientHeight", () => VIEW.height)
  define("offsetWidth", (element) => boxOf(element).width)
  define("offsetHeight", (element) => boxOf(element).height)
  define("offsetLeft", (element) => boxOf(element).x)
  define("offsetTop", (element) => boxOf(element).y)
  define("offsetParent", (element) => element.closest("[data-canvas-world]"))
  HTMLElement.prototype.getBoundingClientRect = function () {
    return rectOf(this)
  }
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.getAnimations = () => []
  Element.prototype.animate = () => ({ finish() {} }) as Animation
  window.PointerEvent = FakePointerEvent as unknown as typeof PointerEvent
  window.matchMedia = ((media: string) => ({
    matches: false,
    media,
  })) as unknown as typeof window.matchMedia
}

/** The page: `server` is what a refresh reads. */
export function open(spec: Spec) {
  const page = {
    server: tileOf(spec),
    /** The network, which a test can make slow. */
    arrival: Promise.resolve(),
    refresh: jest.fn(),
    openTrackerSettings: jest.fn(),
    /** New page data, asked for by something else. */
    receive: (_: Spec) => {},
  }
  function Page() {
    const [tile, setTile] = useState(page.server)
    useEffect(() => {
      page.refresh.mockImplementation(() =>
        // Holds everything in the caller's transition until the data is there.
        startTransition(async () => {
          await page.arrival
          startTransition(() => setTile(page.server))
        })
      )
      page.receive = (next) => act(() => setTile(tileOf(next)))
    }, [])
    return (
      <>
        <GoalCanvas
          tile={tile}
          onBack={jest.fn()}
          onRefresh={() => page.refresh()}
          womLinked
          onOpenTrackerSettings={page.openTrackerSettings}
        />
        <input aria-label="elsewhere" />
      </>
    )
  }
  render(<Page />)
  return page
}

export const focus = (id: string) => act(() => box(id).focus())
export const key = (...keys: string[]) => {
  for (const name of keys) {
    fireEvent.keyDown(document.activeElement!, { key: name })
  }
}
export const settle = () => act(async () => {})
export const spoken = () =>
  screen.getByTestId("canvas-announcement").textContent
