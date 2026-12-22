import { act, fireEvent, render, screen, within } from "@testing-library/react"
import {
  makeGoal,
  makeGroup,
  makeTile,
} from "@/components/goal-setup/__tests__/fixtures"
import { GoalCanvas } from "@/components/goals/goal-canvas"
import "./dom-polyfills"

jest.mock("@/app/actions/goal-groups", () => ({}))
jest.mock("@/app/actions/bingo", () => ({}))
jest.mock("@/app/actions/osrs-items", () => ({}))

type Goals = NonNullable<Parameters<typeof makeTile>[0]["goals"]>
type Groups = NonNullable<Parameters<typeof makeTile>[0]["goalGroups"]>

const tileWith = (goals: Goals, goalGroups: Groups = []) =>
  makeTile({ id: "t1", index: 0, title: "God Wars", goals, goalGroups })

const goal = (
  id: string,
  orderIndex: number,
  options: Partial<Parameters<typeof makeGoal>[0]> = {}
) => makeGoal({ id, tileId: "t1", description: id, orderIndex, ...options })

const manyGoals = (count: number, parentGroupId: string | null = null) =>
  Array.from({ length: count }, (_, i) =>
    goal(`goal ${i + 1}`, i, { parentGroupId })
  )

// jsdom has no layout, so the sizes the canvas reads are given here.
let view = { width: 1048, height: 680 }
let item = { width: 280, height: 220 }
let tileSize = { width: 800, height: 400 }

function mockSize(
  property: "clientWidth" | "clientHeight" | "offsetWidth" | "offsetHeight",
  read: (element: HTMLElement) => number
) {
  return jest
    .spyOn(HTMLElement.prototype, property, "get")
    .mockImplementation(function (this: HTMLElement) {
      return read(this)
    })
}

beforeEach(() => {
  view = { width: 1048, height: 680 }
  item = { width: 280, height: 220 }
  tileSize = { width: 800, height: 400 }
  const size = (element: HTMLElement) => (element.dataset.id ? item : tileSize)
  for (const property of ["clientWidth", "clientHeight"] as const) {
    // They live on Element, where the spy cannot follow an HTMLElement.
    Object.defineProperty(HTMLElement.prototype, property, {
      configurable: true,
      get: () => 0,
    })
  }
  mockSize("clientWidth", () => view.width)
  mockSize("clientHeight", () => view.height)
  mockSize("offsetWidth", (element) => size(element).width)
  mockSize("offsetHeight", (element) => size(element).height)
  // jsdom has neither; without PointerEvent the events carry no position.
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.getAnimations = () => []
  window.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent
})
afterEach(() => jest.restoreAllMocks())

function open(tile = tileWith([goal("Nex", 0)])) {
  const onBack = jest.fn()
  const utils = render(
    <GoalCanvas tile={tile} onBack={onBack} onRefresh={jest.fn()} womLinked />
  )
  return {
    onBack,
    container: utils.container,
    update: (next: typeof tile) =>
      utils.rerender(
        <GoalCanvas
          tile={next}
          onBack={onBack}
          onRefresh={jest.fn()}
          womLinked
        />
      ),
  }
}

const zoom = () => screen.getByText(/^\d+%$/).textContent
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }))
const columns = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("[data-canvas-column]")).map((column) =>
    Array.from(column.querySelectorAll("[data-id]")).map(
      (node) => (node as HTMLElement).dataset.id
    )
  )
const world = (container: HTMLElement) =>
  container.querySelector<HTMLElement>("[data-canvas-world]")!

describe("GoalCanvas tree", () => {
  it("shows Goals and groups nested and in the shared order", () => {
    const { container } = open(
      tileWith(
        [
          goal("Nex", 0),
          goal("Photo", 2),
          goal("Whip", 1, { parentGroupId: "outer" }),
          goal("Hilt", 0, { parentGroupId: "inner" }),
        ],
        [
          makeGroup("outer", "t1", "AND", 1, null, 1),
          makeGroup("inner", "t1", "OR", 1, "outer", 0),
        ]
      )
    )
    expect(columns(container).flat()).toEqual([
      "Nex",
      "outer",
      "inner",
      "Hilt",
      "Whip",
      "Photo",
    ])
    const outer = screen.getByRole("group", {
      name: "AND group: Group, 2 inside",
    })
    const inner = within(outer).getByRole("group", {
      name: "OR group: Group, 1 inside",
    })
    expect(within(inner).getByText("Hilt")).toBeInTheDocument()
    expect(within(inner).queryByText("Whip")).not.toBeInTheDocument()
    expect(within(outer).queryByText("Nex")).not.toBeInTheDocument()
  })

  it("names the Tile and says that everything in it is required", () => {
    open()
    expect(
      screen.getByRole("heading", { name: "Goals: God Wars" })
    ).toBeInTheDocument()
    expect(screen.getByText("All required")).toBeInTheDocument()
  })

  it("shows the number of an OR and a SUM group, but not of an AND group", () => {
    open(
      tileWith(
        [],
        [
          makeGroup("a", "t1", "AND", 7),
          makeGroup("b", "t1", "OR", 2),
          makeGroup("c", "t1", "SUM", 1500),
        ]
      )
    )
    expect(screen.getByText("Min: 2")).toBeInTheDocument()
    expect(screen.getByText("Target: 1,500")).toBeInTheDocument()
    expect(screen.queryByText(/: 7$/)).not.toBeInTheDocument()
  })

  it("shows each kind of Goal with its amount, item images through the proxy", () => {
    const whip = goal("Abyssal whip", 0, { kind: "item", targetValue: 2 })
    whip.itemGoal!.imageUrl =
      "https://oldschool.runescape.wiki/images/Abyssal_whip.png"
    const { container } = open(
      tileWith([
        whip,
        goal("kc", 1, {
          kind: "metric",
          targetValue: 50,
          metric: { metricType: "boss", metricName: "zulrah" },
        }),
        goal("Take a photo", 2),
      ])
    )
    expect(
      screen.getByRole("group", { name: "Goal: Abyssal whip, × 2" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", { name: "Goal: Zulrah, 50 kills" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", { name: "Goal: Take a photo, × 1" })
    ).toBeInTheDocument()
    const src = container.querySelector("img")!.getAttribute("src")!
    expect(decodeURIComponent(src)).toContain("/api/osrs-image/")
    expect(src).not.toContain("runescape.wiki")
  })

  it("says what completes the Tile", () => {
    open(tileWith([goal("Nex", 0), goal("Photo", 1)]))
    expect(screen.getByText("Complete all of: Nex, Photo")).toBeInTheDocument()
  })

  it("explains an empty Tile and an empty group", () => {
    const { update } = open(tileWith([]))
    expect(screen.getByText(/^No goals yet/)).toBeInTheDocument()
    update(tileWith([], [makeGroup("g", "t1", "AND", 1)]))
    expect(screen.queryByText(/^No goals yet/)).not.toBeInTheDocument()
    expect(
      screen.getByText(
        "Empty groups never complete. Add a goal or drop one here."
      )
    ).toBeInTheDocument()
  })

  it("puts a group of more than 8 Goals in two columns, read down first", () => {
    const rows = (container: HTMLElement) =>
      container.querySelector<HTMLElement>("[data-canvas-children]")!.style
        .gridTemplateRows
    const group = makeGroup("g", "t1", "AND", 1)
    const { container, update } = open(tileWith(manyGoals(9, "g"), [group]))
    expect(rows(container)).toBe("repeat(5, auto)")
    update(tileWith(manyGoals(8, "g"), [group]))
    expect(rows(container)).toBe("")
    update(
      tileWith(manyGoals(9, "g"), [
        group,
        makeGroup("nested", "t1", "AND", 1, "g"),
      ])
    )
    expect(rows(container)).toBe("")
  })

  it("has the controls of every group and Goal", () => {
    open(tileWith(manyGoals(2, "g"), [makeGroup("g", "t1", "OR", 1)]))
    expect(
      screen
        .getAllByRole("button")
        .map(
          (button) => button.getAttribute("aria-label") ?? button.textContent
        )
    ).toEqual([
      "Back to board",
      "Add to the top level",
      "Move Group",
      "Rename group: Group",
      "Min: 1",
      "Delete group: Group",
      "Move goal 1",
      "Edit goal: goal 1",
      "Delete goal: goal 1",
      "Move goal 2",
      "Edit goal: goal 2",
      "Delete goal: goal 2",
      "Add to Group",
      "Shortcuts",
      "Zoom out",
      "Zoom in",
      "Fit to screen",
    ])
  })

  it("lists the shortcuts", () => {
    open()
    press("Shortcuts")
    const list = within(
      screen.getByRole("dialog", { name: "Canvas shortcuts" })
    )
    expect(list.getAllByRole("term").map((term) => term.textContent)).toEqual([
      "Move between goals and groups",
      "First / last goal or group",
      "Buttons of the focused item",
      "Edit goal, or rename group",
      "Pick up; arrows choose a place, Space drops",
      "Select or unselect",
      "Add to this group",
      "Delete",
      "Cancel a move, or clear the selection",
      "Zoom in, zoom out, fit",
      "Pan (or scroll)",
      "Zoom at the pointer",
      "Select several",
    ])
  })

  it("goes back to the Board", () => {
    const { onBack } = open()
    press("Back to board")
    expect(onBack).toHaveBeenCalled()
  })
})

describe("GoalCanvas columns", () => {
  it("opens with the number of columns that can be shown largest", () => {
    const { container } = open(tileWith(manyGoals(6)))
    expect(columns(container)).toEqual([
      ["goal 1", "goal 2"],
      ["goal 3", "goal 4"],
      ["goal 5", "goal 6"],
    ])
  })

  it("keeps the count when Goals go, until Fit to screen", () => {
    const { container, update } = open(tileWith(manyGoals(6)))
    item = { width: 280, height: 40 }
    update(tileWith(manyGoals(5)))
    expect(columns(container)).toHaveLength(3)
    press("Fit to screen")
    expect(columns(container)).toHaveLength(1)
  })

  it("adds columns once the Tile no longer fits at 70%, without losing a Goal", () => {
    const { container, update } = open(tileWith(manyGoals(2)))
    expect(columns(container)).toHaveLength(1)
    update(tileWith(manyGoals(8)))
    expect(columns(container)).toHaveLength(4)
    expect(columns(container).flat()).toHaveLength(8)
  })

  it("chooses again when the window width changes, but not its height", () => {
    const { container } = open(tileWith(manyGoals(6)))
    const resize = (width: number, height: number) => {
      view = { width, height }
      act(() => {
        window.innerWidth = width
        window.dispatchEvent(new Event("resize"))
      })
    }
    const width = window.innerWidth
    view = { width: 400, height: 1500 }
    act(() => void window.dispatchEvent(new Event("resize")))
    expect(columns(container)).toHaveLength(3)
    resize(400, 1500)
    expect(columns(container)).toHaveLength(1)
    window.innerWidth = width
  })
})

describe("GoalCanvas zoom", () => {
  it("opens at 100% at most and at 70% at least; Fit to screen goes on to 40%", () => {
    const first = render(
      <GoalCanvas
        tile={tileWith([])}
        onBack={jest.fn()}
        onRefresh={jest.fn()}
        womLinked
      />
    )
    expect(zoom()).toBe("100%")
    first.unmount()

    // 1000 px of the view are free for it: 50%.
    tileSize = { width: 2000, height: 400 }
    open()
    expect(zoom()).toBe("70%")
    press("Fit to screen")
    expect(zoom()).toBe("50%")

    tileSize = { width: 9000, height: 400 }
    press("Fit to screen")
    expect(zoom()).toBe("40%")
  })

  it("zooms with the buttons between 40% and 150%", () => {
    open()
    press("Zoom in")
    expect(zoom()).toBe("120%")
    for (let i = 0; i < 5; i++) press("Zoom in")
    expect(zoom()).toBe("150%")
    for (let i = 0; i < 12; i++) press("Zoom out")
    expect(zoom()).toBe("40%")
  })

  it("zooms with + and -, and fits with 0, from anywhere on the canvas", () => {
    const { container } = open()
    const item = container.querySelector<HTMLElement>("[data-id]")!
    fireEvent.keyDown(item, { key: "+" })
    expect(zoom()).toBe("120%")
    fireEvent.keyDown(screen.getByText("Zoom in"), { key: "=" })
    expect(zoom()).toBe("144%")
    fireEvent.keyDown(item, { key: "-" })
    expect(zoom()).toBe("120%")
    fireEvent.keyDown(item, { key: "0" })
    expect(zoom()).toBe("100%")
  })

  it("leaves those keys to fields and to the browser's own zoom", () => {
    const { container } = open()
    const item = container.querySelector<HTMLElement>("[data-id]")!
    fireEvent.keyDown(item, { key: "+", ctrlKey: true })
    const field = document.createElement("input")
    item.append(field)
    fireEvent.keyDown(field, { key: "+" })
    expect(zoom()).toBe("100%")
  })

  it("zooms at the pointer with Ctrl and the wheel, and scrolls without", () => {
    const { container } = open()
    // Centred: (1048 - 800) / 2 and (680 - 32 - 400) / 2.
    expect(world(container).style.transform).toBe(
      "translate(124px, 124px) scale(1)"
    )
    const surface = world(container).parentElement!
    // -462.1 px of wheel is a factor of 2, held back at 150%.
    fireEvent.wheel(surface, {
      ctrlKey: true,
      deltaY: -462.1,
      clientX: 224,
      clientY: 324,
    })
    // The point that was 100, 200 into the Tile is still under the pointer.
    expect(world(container).style.transform).toBe(
      "translate(74px, 24px) scale(1.5)"
    )
    fireEvent.wheel(surface, { deltaX: 10, deltaY: 30 })
    expect(world(container).style.transform).toBe(
      "translate(64px, -6px) scale(1.5)"
    )
  })

  it("pans when dragged, and only while the button is down", () => {
    const { container } = open()
    const surface = world(container).parentElement!
    const at = (clientX: number, clientY: number) => ({
      clientX,
      clientY,
      button: 0,
      pointerId: 1,
    })
    fireEvent.pointerMove(surface, at(10, 10))
    fireEvent.pointerDown(surface, at(10, 10))
    fireEvent.pointerMove(surface, at(40, 5))
    fireEvent.pointerUp(surface, at(40, 5))
    fireEvent.pointerMove(surface, at(400, 400))
    expect(world(container).style.transform).toBe(
      "translate(154px, 119px) scale(1)"
    )
  })
})
