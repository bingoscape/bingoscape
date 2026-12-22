import { act, fireEvent, screen } from "@testing-library/react"
import { deleteGoal } from "@/app/actions/bingo"
import { groupGoalItems, placeGoalItems } from "@/app/actions/goal-groups"
import { toast } from "@/hooks/use-toast"
import {
  box,
  focus,
  installLayout,
  key,
  open,
  rectOf,
  settle,
  shown,
  spoken,
  tileOf,
} from "./canvas-page"

jest.mock("@/app/actions/bingo", () => ({ deleteGoal: jest.fn() }))
jest.mock("@/app/actions/osrs-items", () => ({}))
jest.mock("@/app/actions/goal-groups", () => ({
  groupGoalItems: jest.fn(),
  placeGoalItems: jest.fn(),
  updateGoalGroup: jest.fn().mockResolvedValue({ success: true }),
}))
jest.mock("@/hooks/use-toast", () => ({ toast: jest.fn() }))

beforeAll(() => {
  installLayout()
  // jsdom has no randomUUID.
  window.crypto.randomUUID = (() => "new") as unknown as Crypto["randomUUID"]
})
beforeEach(() => {
  for (const action of [groupGoalItems, placeGoalItems, deleteGoal])
    (action as jest.Mock).mockReset().mockResolvedValue({ success: true })
  jest.mocked(toast).mockClear()
  jest.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

/** What a press on a Goal card or on the header of a group hits. */
const handleOf = (id: string) =>
  box(id).matches("[data-drag-handle]")
    ? box(id)
    : box(id).querySelector("[data-drag-handle]")!
const ctrlClick = (...ids: string[]) =>
  ids.forEach((id) => fireEvent.click(handleOf(id), { ctrlKey: true }))
/** Read from the names, as a screen reader gives them. */
const selected = () =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-id]"))
    .filter((item) => /, selected$/.test(item.getAttribute("aria-label")!))
    .map((item) => item.dataset.id)
const button = (name: string) => screen.getByRole("button", { name })
const surface = () => screen.getByRole("application")

describe("Goal canvas selection", () => {
  it.each(["ctrlKey", "metaKey", "shiftKey"])(
    "selects and unselects by a click with %s",
    (modifier) => {
      open(["A", { G: ["B"] }, "C"])
      fireEvent.click(handleOf("A"), { [modifier]: true })
      fireEvent.click(handleOf("G"), { [modifier]: true })
      expect(selected()).toEqual(["A", "G"])
      expect(screen.getByText("2 items selected")).toBeInTheDocument()
      fireEvent.click(handleOf("A"), { [modifier]: true })
      expect(selected()).toEqual(["G"])
      expect(screen.getByText("1 item selected")).toBeInTheDocument()
    }
  )

  it("does not change with a plain click", () => {
    open(["A", "B"])
    fireEvent.click(handleOf("A"))
    expect(selected()).toEqual([])
    ctrlClick("A")
    fireEvent.click(handleOf("B"))
    expect(selected()).toEqual(["A"])
  })

  it("selects a group by a click on its name, and renames without the key", () => {
    open([{ G: ["B"] }])
    fireEvent.click(button("Rename group: G"), { ctrlKey: true })
    expect(selected()).toEqual(["G"])
    expect(document.activeElement).toBe(box("G"))
    fireEvent.click(button("Rename group: G"))
    expect(screen.getByLabelText("Group name")).toBeInTheDocument()
  })

  it("selects with Space and says so", () => {
    open(["A", "B"])
    focus("A")
    key(" ")
    expect(spoken()).toBe("A selected. 1 item selected.")
    key("ArrowDown", " ")
    expect(selected()).toEqual(["A", "B"])
    expect(spoken()).toBe("B selected. 2 items selected.")
    key(" ")
    expect(spoken()).toBe("B unselected. 1 item selected.")
  })

  it("is cleared with Escape, wherever the focus is", () => {
    open(["A", "B"])
    ctrlClick("A", "B")
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(selected()).toEqual([])
    expect(screen.queryByText(/selected$/)).not.toBeInTheDocument()
    expect(spoken()).toBe("Selection cleared.")
  })

  it("survives an Escape that is for something else", () => {
    open(["A", { G: [] }])
    ctrlClick("A", "G")
    focus("A")
    key("m", "Escape")
    expect(selected()).toEqual(["A", "G"])
    fireEvent.click(button("Rename group: G"))
    key("Escape")
    expect(selected()).toEqual(["A", "G"])
  })

  it("is cleared by a click on the background, but not by panning", () => {
    open(["A", "B"])
    ctrlClick("A")
    const press = (to: number) => {
      const at = (x: number) => ({ clientX: x, clientY: 500, button: 0 })
      fireEvent.pointerDown(surface(), at(800))
      fireEvent.pointerMove(surface(), at(to))
      fireEvent.pointerUp(surface(), at(to))
    }
    press(840)
    expect(selected()).toEqual(["A"])
    press(801)
    expect(selected()).toEqual([])
  })

  it.each([
    ["the button", () => fireEvent.click(button("Clear"))],
    ["Escape", () => key("Escape")],
  ])(
    "is cleared from the bar with %s, which hands the focus on",
    (_, clear) => {
      open(["A", "B"])
      focus("B")
      key(" ")
      act(() => button("Clear").focus())
      clear()
      expect(selected()).toEqual([])
      expect(document.activeElement).toBe(box("B"))
    }
  )

  it("loses items that are gone, also when they come back", () => {
    const page = open(["A", "B"])
    ctrlClick("A", "B")
    page.receive(["B"])
    expect(screen.getByText("1 item selected")).toBeInTheDocument()
    page.receive(["A", "B"])
    expect(selected()).toEqual(["B"])
  })

  it("leaves Delete to the focused item", async () => {
    open(["A", "B", "C"])
    ctrlClick("A", "B")
    focus("B")
    key("Delete")
    fireEvent.click(button("Delete goal"))
    expect(shown()).toEqual(["A", "C"])
    expect(selected()).toEqual(["A"])
    await settle()
    expect(deleteGoal).toHaveBeenCalledTimes(1)
  })
})

describe("Goal canvas moving a selection", () => {
  it("moves all selected items with M, in tree order", async () => {
    open(["A", "B", { G: ["C"] }, "D"])
    ctrlClick("D", "A")
    focus("D")
    key("m")
    expect(screen.getByText(/^Moving/)).toHaveTextContent("Moving 2 items")
    expect(spoken()).toMatch(
      /^Picked up 2 items\. Into the top level, place 1\./
    )
    key("ArrowDown", "ArrowDown", "ArrowDown", " ")
    expect(shown()).toEqual(["B", { G: ["C", "A", "D"] }])
    expect(document.activeElement).toBe(box("D"))
    expect(selected()).toEqual([])
    await settle()
    expect(placeGoalItems).toHaveBeenCalledWith("t1", ["A", "D"], {
      parentId: "G",
      index: 1,
    })
  })

  it("moves an item inside a selected group with that group", () => {
    open([{ G: ["B", "C"] }, "D"])
    ctrlClick("B", "G")
    focus("B")
    key("m", "ArrowDown", " ")
    expect(shown()).toEqual(["D", { G: ["B", "C"] }])
  })

  it("moves only the item itself when it is not selected", () => {
    open(["A", "B", "C"])
    ctrlClick("A", "B")
    focus("C")
    key("m", "ArrowUp", " ")
    expect(shown()).toEqual(["A", "C", "B"])
    expect(selected()).toEqual(["A", "B"])
  })

  it("keeps the selection when nothing was moved", () => {
    open(["A", "B"])
    ctrlClick("A", "B")
    focus("A")
    key("m", " ")
    expect(spoken()).toBe("Not moved.")
    expect(selected()).toEqual(["A", "B"])
  })

  /** By keyboard: dnd-kit ignores clicks for a moment after a drag. */
  const select = (...ids: string[]) =>
    ids.forEach((id) => {
      focus(id)
      key(" ")
    })
  const drag = async (id: string, onto: string) => {
    // Still saving, so the page data does not matter yet.
    jest.mocked(placeGoalItems).mockReturnValue(new Promise(() => {}))
    const at = (target: string, offset: number) => {
      const { left, top, bottom } = rectOf(box(target))
      return {
        clientX: left + 50,
        clientY: (top + bottom) / 2 + offset,
        button: 0,
      }
    }
    fireEvent.pointerDown(handleOf(id), at(id, 0))
    act(() => void fireEvent.pointerMove(document, at(id, 8)))
    await settle()
    act(() => void fireEvent.pointerMove(document, at(onto, 10)))
    const chip = screen.queryByText("2 items")
    await act(async () => void fireEvent.pointerUp(document, at(onto, 10)))
    return chip
  }

  it("drags all selected items by one of them", async () => {
    open(["A", "B", "C", "D"])
    select("C", "A")
    expect(await drag("A", "D")).not.toBeNull()
    expect(shown()).toEqual(["B", "D", "A", "C"])
  })

  it("drags an unselected item alone", async () => {
    open(["A", "B", "C", "D"])
    select("C", "A")
    expect(await drag("B", "D")).toBeNull()
    expect(shown()).toEqual(["A", "C", "D", "B"])
    expect(selected()).toEqual(["A", "C"])
  })
})

describe("Goal canvas group selected", () => {
  it("needs two items with the same parent, and says why", () => {
    open(["A", { G: ["B"] }, "C"])
    ctrlClick("A")
    expect(button("Group selected")).toBeDisabled()
    expect(button("Group selected")).toHaveAccessibleDescription(
      "Select another to group them"
    )
    ctrlClick("B")
    expect(button("Group selected")).toBeDisabled()
    expect(button("Group selected")).toHaveAccessibleDescription(
      "Only items side by side in one group can be grouped"
    )
    ctrlClick("B", "C")
    expect(button("Group selected")).toBeEnabled()
    expect(button("Group selected")).not.toHaveAccessibleDescription()
  })

  it("puts them into a new group with one save, ready to be named", async () => {
    const page = open(["A", "B", { G: ["C"] }, "D"])
    ctrlClick("D", "B")
    fireEvent.click(button("Group selected"))
    expect(shown()).toEqual(["A", { new: ["B", "D"] }, { G: ["C"] }])
    expect(selected()).toEqual([])
    expect(screen.getByLabelText("Group name")).toHaveFocus()
    page.server = tileOf(["A", { new: ["B", "D"] }, { G: ["C"] }])
    await settle()
    expect(groupGoalItems).toHaveBeenCalledTimes(1)
    expect(groupGoalItems).toHaveBeenCalledWith("t1", ["B", "D"], "new")
    expect(shown()).toEqual(["A", { new: ["B", "D"] }, { G: ["C"] }])
    expect(screen.getByLabelText("Group name")).toHaveFocus()
  })

  it("works inside a group", () => {
    open([{ G: ["A", "B", "C"] }])
    ctrlClick("B", "C")
    fireEvent.click(button("Group selected"))
    expect(shown()).toEqual([{ G: ["A", { new: ["B", "C"] }] }])
  })

  it("takes the group away again when saving fails", async () => {
    jest
      .mocked(groupGoalItems)
      .mockResolvedValue({ success: false, error: "Gone", code: "INVALID" })
    open(["A", "B"])
    ctrlClick("A", "B")
    fireEvent.click(button("Group selected"))
    await settle()
    expect(shown()).toEqual(["A", "B"])
    expect(toast).toHaveBeenCalledWith({
      title: "Failed to group items",
      description: "Gone",
      variant: "destructive",
    })
  })
})
