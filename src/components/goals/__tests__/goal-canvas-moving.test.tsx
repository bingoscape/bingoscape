import { act, fireEvent, screen } from "@testing-library/react"
import { placeGoalItems } from "@/app/actions/goal-groups"
import { toast } from "@/hooks/use-toast"
import {
  VIEW,
  box,
  camera,
  focus,
  installLayout,
  key,
  open,
  rectOf,
  settle,
  shown,
  spoken,
  tileOf,
  type Spec,
} from "./canvas-page"

jest.mock("@/app/actions/bingo", () => ({}))
jest.mock("@/app/actions/osrs-items", () => ({}))
jest.mock("@/app/actions/goal-groups", () => ({ placeGoalItems: jest.fn() }))
jest.mock("@/hooks/use-toast", () => ({ toast: jest.fn() }))

const save = jest.mocked(placeGoalItems)

beforeAll(installLayout)
beforeEach(() => {
  save.mockReset().mockResolvedValue({ success: true })
  jest.mocked(toast).mockClear()
  jest.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

/** Saves that finish when the test says so. */
function holdSaves() {
  const waiting: ((result: { success: boolean; error?: string }) => void)[] = []
  save.mockImplementation(
    () => new Promise((resolve) => waiting.push(resolve as never))
  )
  return {
    finish: (result: { success: boolean; error?: string }) =>
      act(async () => waiting.shift()!(result)),
  }
}

describe("Goal canvas focus", () => {
  const spec: Spec = ["A", { G: ["B", { H: ["C"] }] }, "D"]

  it("is one tab stop, and from there leads to the controls of that item", () => {
    open(spec)
    const stops = () =>
      Array.from(
        document.querySelectorAll<HTMLElement>("[data-canvas-column] *")
      )
        .filter((element) => element.tabIndex === 0)
        .map((element) => element.dataset.id ?? element.dataset.control)
    expect(stops()).toEqual(["A"])
    focus("H")
    expect(stops()).toEqual(["H", "name:H", "operator:H", "delete:H", "add:H"])
    act(() => screen.getByLabelText("elsewhere").focus())
    expect(stops()).toEqual(["H"])
  })

  it("moves through siblings, into groups and out of them", () => {
    open(spec)
    focus("A")
    const after = (name: string) => {
      key(name)
      return (document.activeElement as HTMLElement).dataset.id
    }
    expect(after("ArrowDown")).toBe("G")
    expect(after("ArrowRight")).toBe("B")
    expect(after("ArrowDown")).toBe("H")
    expect(after("ArrowRight")).toBe("C")
    expect(after("ArrowDown")).toBe("D")
    expect(after("ArrowUp")).toBe("G")
    expect(after("End")).toBe("D")
    expect(after("Home")).toBe("A")
    expect(after("ArrowUp")).toBe("A")
    focus("C")
    expect(after("ArrowLeft")).toBe("H")
    expect(after("ArrowLeft")).toBe("G")
  })

  it("brings a focused item into view", () => {
    open(Array.from({ length: 30 }, (_, i) => `goal ${i}`))
    focus("goal 0")
    key("End")
    const { top, bottom } = rectOf(box("goal 29"))
    expect(top).toBeGreaterThan(0)
    // The buttons at the bottom would hide it: 12 px off the edge, 36 px high.
    expect(bottom).toBeLessThan(VIEW.height - 48)
  })

  it("does nothing while typing in a field on the canvas", () => {
    open(spec)
    const field = document.createElement("input")
    box("A").append(field)
    field.focus()
    key("m", "ArrowDown", " ")
    expect(document.activeElement).toBe(field)
    expect(screen.queryByText(/^Moving/)).not.toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
  })

  it("leaves key combinations to the browser", () => {
    open(spec)
    focus("A")
    fireEvent.keyDown(box("A"), { key: "m", ctrlKey: true })
    expect(screen.queryByText(/^Moving/)).not.toBeInTheDocument()
  })
})

describe("Goal canvas keyboard moves", () => {
  it("steps through every legal place in reading order", () => {
    open(["A", { G: ["B", { H: [] }] }, "D"])
    focus("A")
    key("m")
    const places = [
      spoken()!
        .replace(/^Picked up A\. /, "")
        .split(".")[0],
    ]
    for (let i = 0; i < 8; i++) {
      key("ArrowDown")
      places.push(spoken()!)
    }
    expect(places).toEqual([
      "Stays here",
      "Into G, place 1",
      "Into G, place 2",
      "Into H, place 1",
      "Into G, place 3",
      "Into the top level, place 2",
      "Into the top level, place 3",
      "Into the top level, place 3",
      "Into the top level, place 3",
    ])
    key("ArrowUp")
    expect(spoken()).toBe("Into the top level, place 2")
  })

  it("never offers a group its own inside", () => {
    open([{ G: ["B", { H: ["C"] }] }, "D"])
    focus("G")
    key("m", "ArrowDown")
    expect(spoken()).toBe("Into the top level, place 2")
    key("ArrowDown", " ")
    expect(shown()).toEqual(["D", { G: ["B", { H: ["C"] }] }])
  })

  it("drops with Space, saves the place and keeps the focus on the item", async () => {
    open(["A", { G: ["B"] }])
    focus("A")
    key("m", "ArrowDown", "ArrowDown", " ")
    expect(shown()).toEqual([{ G: ["B", "A"] }])
    expect(document.activeElement).toBe(box("A"))
    expect(spoken()).toBe("Moved into G, place 2.")
    await settle()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith("t1", ["A"], { parentId: "G", index: 1 })
  })

  it("cancels with Escape, and saves nothing for the same place", () => {
    open(["A", "B"])
    focus("A")
    key("m", "ArrowDown", "Escape")
    expect(spoken()).toBe("Move cancelled.")
    key("m", " ")
    expect(spoken()).toBe("Not moved.")
    expect(shown()).toEqual(["A", "B"])
    expect(save).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(box("A"))
  })

  it("shows the place, the target box and how to go on", () => {
    open(["A", { G: ["B"] }])
    focus("A")
    key("m", "ArrowDown")
    expect(screen.getByText(/^Moving/)).toHaveTextContent(
      "Moving A: Into G, place 1"
    )
    const marker = screen.getByTestId("drop-marker")
    const { y } = camera()
    // Half a gap above B, 4 px thick.
    expect(marker.style.top).toBe(`${rectOf(box("B")).top - 4 - 2}px`)
    expect(y).toBeDefined()
    expect(box("G")).toHaveAttribute("data-drop-target")
    key("Escape")
    expect(screen.queryByTestId("drop-marker")).not.toBeInTheDocument()
    expect(box("G")).not.toHaveAttribute("data-drop-target")
  })

  it("scrolls the place into view", () => {
    open(Array.from({ length: 30 }, (_, i) => `goal ${i}`))
    focus("goal 0")
    key("m", ...Array<string>(29).fill("ArrowDown"))
    const top = parseFloat(screen.getByTestId("drop-marker").style.top)
    expect(top).toBeGreaterThan(0)
    expect(top).toBeLessThan(VIEW.height)
  })

  it("cancels when the focus goes elsewhere", () => {
    open(["A", "B"])
    focus("A")
    key("m", "ArrowDown")
    act(() => screen.getByLabelText("elsewhere").focus())
    expect(screen.queryByText(/^Moving/)).not.toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByLabelText("elsewhere"))
    expect(shown()).toEqual(["A", "B"])
  })

  it("picks up from the grip, as a screen reader presses it", () => {
    open(["A", "B"])
    fireEvent.click(screen.getByRole("button", { name: "Move A" }))
    expect(screen.getByText(/^Moving/)).toBeInTheDocument()
    expect(document.activeElement).toBe(box("A"))
  })
})

describe("Goal canvas saving", () => {
  /** Moves the first item of the top level to its end. */
  const firstToEnd = (id: string, steps: number) => {
    focus(id)
    key("m", ...Array<string>(steps).fill("ArrowDown"), " ")
  }

  it("says Saving... until the page has the change", async () => {
    const saves = holdSaves()
    const page = open(["A", "B"])
    expect(screen.getByText("All changes saved")).toBeInTheDocument()
    firstToEnd("A", 1)
    expect(screen.getByText("Saving...")).toBeInTheDocument()
    await settle()
    page.server = tileOf(["B", "A"])
    await saves.finish({ success: true })
    expect(screen.getByText("All changes saved")).toBeInTheDocument()
    expect(shown()).toEqual(["B", "A"])
    expect(toast).not.toHaveBeenCalled()
  })

  it("puts the item back and says why when saving fails", async () => {
    save.mockResolvedValue({ success: false, error: "No longer on this tile" })
    open(["A", { G: ["B"] }])
    firstToEnd("A", 1)
    expect(shown()).toEqual([{ G: ["A", "B"] }])
    await settle()
    expect(shown()).toEqual(["A", { G: ["B"] }])
    expect(toast).toHaveBeenCalledWith({
      title: "Failed to move goal",
      description: "No longer on this tile",
      variant: "destructive",
    })
    expect(document.activeElement).toBe(box("A"))
    expect(screen.getByText("All changes saved")).toBeInTheDocument()
  })

  it("puts the item back when the action throws", async () => {
    save.mockRejectedValue(new Error("fetch failed"))
    open([{ G: ["B"] }, "A"])
    firstToEnd("G", 1)
    await settle()
    expect(shown()).toEqual([{ G: ["B"] }, "A"])
    expect(toast).toHaveBeenCalledWith({
      title: "Failed to move group",
      description: "Your change was undone. Try again.",
      variant: "destructive",
    })
  })

  it("does not refresh while the server cannot be reached", async () => {
    // A refresh without a network replaces the page with the browser's error.
    const page = open(["A", "B", "C"])
    save.mockResolvedValueOnce({ success: true })
    save.mockRejectedValueOnce(new Error("fetch failed"))
    firstToEnd("A", 2)
    firstToEnd("B", 2)
    await settle()
    expect(page.refresh).not.toHaveBeenCalled()
    expect(shown()).toEqual(["B", "C", "A"])
    expect(screen.getByText("All changes saved")).toBeInTheDocument()

    page.server = tileOf(["C", "A", "B"])
    firstToEnd("B", 2)
    await settle()
    expect(page.refresh).toHaveBeenCalledTimes(1)
    expect(shown()).toEqual(["C", "A", "B"])
  })

  it("loads the page data again when the server refuses", async () => {
    save.mockResolvedValue({ success: false, error: "Gone" })
    const page = open(["A", { G: [] }])
    page.server = tileOf(["A"])
    firstToEnd("A", 1)
    await settle()
    expect(shown()).toEqual(["A"])
  })

  it("does not jump back when older page data arrives while saving", async () => {
    holdSaves()
    const page = open(["A", "B"])
    firstToEnd("A", 1)
    await settle()
    page.receive(["A", "B"])
    expect(shown()).toEqual(["B", "A"])
  })

  it("saves quick moves one after another", async () => {
    const saves = holdSaves()
    const page = open(["A", "B", "C"])
    firstToEnd("A", 2)
    firstToEnd("B", 2)
    expect(shown()).toEqual(["C", "A", "B"])
    await settle()
    expect(save).toHaveBeenCalledTimes(1)
    await saves.finish({ success: true })
    expect(save).toHaveBeenLastCalledWith("t1", ["B"], {
      parentId: null,
      index: 2,
    })
    expect(shown()).toEqual(["C", "A", "B"])
    page.server = tileOf(["C", "A", "B"])
    await saves.finish({ success: true })
    expect(shown()).toEqual(["C", "A", "B"])
    expect(page.refresh).toHaveBeenCalledTimes(1)
  })

  it("keeps a later move beside its neighbour when an earlier one fails", async () => {
    const saves = holdSaves()
    const page = open(["A", "B", "C", "D"])
    firstToEnd("A", 3)
    // D goes above C: place 2 of "B C A D", but place 3 of "A B C D".
    focus("D")
    key("m", "ArrowUp", " ")
    expect(shown()).toEqual(["B", "D", "C", "A"])
    await settle()
    await saves.finish({ success: false, error: "No" })
    expect(shown()).toEqual(["A", "B", "D", "C"])
    expect(save).toHaveBeenLastCalledWith("t1", ["D"], {
      parentId: null,
      index: 2,
    })
    page.server = tileOf(["A", "B", "D", "C"])
    await saves.finish({ success: true })
    expect(shown()).toEqual(["A", "B", "D", "C"])
    expect(toast).toHaveBeenCalledTimes(1)
  })

  it("keeps a move made while the page refreshes", async () => {
    const saves = holdSaves()
    const page = open(["A", "B", "C"])
    let arrive = () => {}
    page.arrival = new Promise((resolve) => (arrive = resolve))
    firstToEnd("A", 2)
    await settle()
    await saves.finish({ success: true })
    firstToEnd("B", 2)
    expect(shown()).toEqual(["C", "A", "B"])
    page.server = tileOf(["B", "C", "A"])
    await act(async () => arrive())
    expect(shown()).toEqual(["C", "A", "B"])
  })
})

describe("Goal canvas pointer moves", () => {
  // The edge of the canvas pans in animation frames, run here by hand.
  let frames: FrameRequestCallback[]
  beforeEach(() => {
    holdSaves()
    frames = []
    jest
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => frames.push(callback))
    jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
      frames = []
    })
  })
  const runFrames = (count: number) => {
    let now = performance.now()
    for (let i = 0; i < count; i++) {
      act(() => frames.splice(0).forEach((frame) => frame((now += 16))))
    }
  }

  const at = (x: number, y: number) => ({ clientX: x, clientY: y, button: 0 })
  const middle = (id: string) => {
    const { left, right, top, bottom } = rectOf(box(id))
    return { x: (left + right) / 2, y: (top + bottom) / 2 }
  }
  const moveTo = (x: number, y: number) =>
    act(() => void fireEvent.pointerMove(document, at(x, y)))
  const grab = async (handle: Element, id: string) => {
    const { x, y } = middle(id)
    fireEvent.pointerDown(handle, at(x, y))
    moveTo(x + 6, y)
    await settle()
  }
  const release = async (x: number, y: number) => {
    await act(async () => void fireEvent.pointerUp(document, at(x, y)))
  }
  const handleOf = (id: string) =>
    box(id).matches("[data-drag-handle]")
      ? box(id)
      : box(id).querySelector("[data-drag-handle]")!
  const chip = (text: string) => screen.queryByText(text)

  it("drags a Goal into a group, naming and marking the place", async () => {
    open(["A", { G: ["B", "C"] }])
    await grab(handleOf("A"), "A")
    expect(chip("Stays here")).toBeInTheDocument()
    expect(screen.queryByTestId("drop-marker")).not.toBeInTheDocument()

    const { x, y } = middle("C")
    moveTo(x, y - 5)
    expect(chip("Into G, place 2")).toBeInTheDocument()
    expect(screen.getByTestId("drop-marker")).toBeInTheDocument()
    expect(box("G")).toHaveAttribute("data-drop-target")

    await release(x, y - 5)
    expect(shown()).toEqual([{ G: ["B", "A", "C"] }])
    expect(save).toHaveBeenCalledWith("t1", ["A"], { parentId: "G", index: 1 })
    expect(screen.queryByTestId("drop-marker")).not.toBeInTheDocument()
  })

  it("uses the place of the release, not of the last move", async () => {
    open(["A", "B", "C"])
    await grab(handleOf("A"), "A")
    const { x, y } = middle("C")
    await release(x, y + 10)
    expect(shown()).toEqual(["B", "C", "A"])
  })

  it("drags a group by its header, but not into itself", async () => {
    open([{ G: ["B"] }, "D"])
    await grab(handleOf("G"), "G")
    moveTo(middle("B").x, middle("B").y)
    expect(chip("Stays here")).toBeInTheDocument()
    const { x, y } = middle("D")
    await release(x, y + 10)
    expect(shown()).toEqual(["D", { G: ["B"] }])
  })

  it("drops nothing outside the Tile", async () => {
    open(["A", "B"])
    await grab(handleOf("A"), "A")
    moveTo(990, 300)
    expect(chip("Can't drop here")).toBeInTheDocument()
    await release(990, 300)
    expect(shown()).toEqual(["A", "B"])
    expect(save).not.toHaveBeenCalled()
  })

  it("cancels with Escape", async () => {
    open(["A", "B"])
    await grab(handleOf("A"), "A")
    moveTo(middle("B").x, middle("B").y + 10)
    await act(async () => void fireEvent.keyDown(document, { code: "Escape" }))
    expect(chip("Into the top level, place 2")).not.toBeInTheDocument()
    await release(middle("B").x, middle("B").y + 10)
    expect(shown()).toEqual(["A", "B"])
    expect(save).not.toHaveBeenCalled()
  })

  it("pans from the background, but not from cards, headers and buttons", async () => {
    open(["A", { G: ["B"] }])
    const before = camera()
    const drag = (from: Element) => {
      fireEvent.pointerDown(from, at(500, 300))
      fireEvent.pointerMove(from, at(520, 310))
      fireEvent.pointerUp(from, at(520, 310))
    }
    drag(box("A"))
    drag(handleOf("G"))
    drag(screen.getByRole("button", { name: "Move B" }))
    await settle()
    expect(camera()).toEqual(before)
    drag(box("G").querySelector("[data-canvas-children]")!)
    expect(camera()).toEqual({ ...before, x: before.x + 20, y: before.y + 10 })
  })

  it("pans while the pointer rests at the edge, as long as there is more to see", async () => {
    open([{ G: Array.from({ length: 30 }, (_, i) => `goal ${i}`) }, "Z"])
    await grab(handleOf("goal 0"), "goal 0")
    const x = middle("goal 0").x
    moveTo(x, VIEW.height - 10)
    const place = () => screen.getByText(/^Into G, place/).textContent
    const [before, first] = [camera().y, place()]
    runFrames(20)
    expect(camera().y).toBeLessThan(before - 100)
    expect(place()).not.toBe(first)
    runFrames(400)
    // The end of the Tile is in view, and stays there.
    const end = camera().y
    const world = document.querySelector<HTMLElement>("[data-canvas-world]")!
    expect(rectOf(world).bottom).toBeGreaterThan(VIEW.height / 2)
    runFrames(20)
    expect(camera().y).toBe(end)
  })

  it("keeps the columns during a drag, also when page data arrives", async () => {
    const columns = () =>
      document.querySelectorAll("[data-canvas-column]").length
    const page = open(["A", "B"])
    await grab(handleOf("A"), "A")
    const many = Array.from({ length: 30 }, (_, i) => `goal ${i}`)
    page.receive(["A", "B", ...many])
    expect(columns()).toBe(1)
    await release(990, 300)
    expect(columns()).toBeGreaterThan(1)
  })

  it("lets go of an item that was deleted meanwhile", async () => {
    const page = open(["A", "B"])
    await grab(handleOf("A"), "A")
    page.receive(["B"])
    await release(middle("B").x, middle("B").y + 10)
    expect(shown()).toEqual(["B"])
    expect(save).not.toHaveBeenCalled()
  })
})
