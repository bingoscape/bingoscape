import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import {
  createGoals,
  deleteGoal,
  updateGoal,
  type NewGoalInput,
} from "@/app/actions/bingo"
import {
  createGoalGroup,
  deleteGoalGroup,
  placeGoalItems,
  updateGoalGroup,
} from "@/app/actions/goal-groups"
import { resetQuickAddMemory } from "@/components/goals/quick-add-bar"
import { toast } from "@/hooks/use-toast"
import {
  box,
  camera,
  focus,
  installLayout,
  key,
  open,
  settle,
  shown,
  type Spec,
} from "./canvas-page"

jest.mock("@/app/actions/goal-groups", () => ({
  createGoalGroup: jest.fn(),
  deleteGoalGroup: jest.fn(),
  placeGoalItems: jest.fn(),
  updateGoalGroup: jest.fn(),
}))
jest.mock("@/app/actions/bingo", () => ({
  createGoals: jest.fn(),
  deleteGoal: jest.fn(),
  updateGoal: jest.fn(),
}))
jest.mock("@/app/actions/osrs-items", () => ({
  searchOsrsItems: jest.fn().mockResolvedValue([]),
}))
jest.mock("@/hooks/use-toast", () => ({ toast: jest.fn() }))

const actions = [
  createGoalGroup,
  deleteGoalGroup,
  placeGoalItems,
  updateGoalGroup,
  createGoals,
  deleteGoal,
  updateGoal,
].map((action) => action as unknown as jest.Mock)

let ids = 0
beforeAll(() => {
  installLayout()
  // jsdom has no randomUUID.
  window.crypto.randomUUID = (() => `new-${++ids}`) as Crypto["randomUUID"]
})
beforeEach(() => {
  ids = 0
  resetQuickAddMemory()
  for (const action of actions)
    action.mockReset().mockResolvedValue({ success: true })
  jest.mocked(toast).mockClear()
  jest.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

/** Lets the test decide when and how an action ends. */
function hold(action: unknown) {
  const waiting: ((result: unknown) => void)[] = []
  ;(action as jest.Mock).mockImplementation(
    () => new Promise((resolve) => waiting.push(resolve))
  )
  return (result: unknown = { success: true }) =>
    act(async () => waiting.shift()!(result))
}

const button = (name: string | RegExp) => screen.getByRole("button", { name })
const press = (name: string | RegExp) => fireEvent.click(button(name))
const type = (value: string) =>
  fireEvent.change(document.activeElement!, { target: { value } })
const focused = () => {
  const { id, control } = (document.activeElement as HTMLElement).dataset
  return id ?? control
}
const afterClosing = async (id: string) =>
  waitFor(() => expect(focused()).toBe(id))
const choose = async (menuName: string, item: string) => {
  fireEvent.keyDown(button(menuName), { key: "Enter" })
  fireEvent.click(
    await screen.findByRole("menuitem", { name: new RegExp(`^${item}`) })
  )
}
const failed = (title: string, description = "No") =>
  expect(toast).toHaveBeenCalledWith({
    title,
    description,
    variant: "destructive",
  })
const refused = { success: false, error: "No" }

describe("Goal canvas: group header", () => {
  it("renames in place, at once and trimmed", async () => {
    open([{ G: ["A"] }])
    press("Rename group: G")
    expect(document.activeElement).toBe(screen.getByLabelText("Group name"))
    expect(document.activeElement).toHaveValue("G")
    type("  Bandos ")
    key("Enter")
    expect(button("Rename group: Bandos")).toBeInTheDocument()
    expect(focused()).toBe("G")
    await settle()
    expect(updateGoalGroup).toHaveBeenCalledTimes(1)
    expect(updateGoalGroup).toHaveBeenCalledWith("G", { name: "Bandos" })
    expect(toast).not.toHaveBeenCalled()
  })

  it("saves when the focus leaves, and nothing on Escape or without a change", async () => {
    open([{ G: ["A"] }])
    press("Rename group: G")
    type("Other")
    key("Escape")
    expect(focused()).toBe("G")
    press("Rename group: G")
    key("Enter")
    await settle()
    expect(updateGoalGroup).not.toHaveBeenCalled()

    press("Rename group: G")
    type("Other")
    act(() => screen.getByLabelText("elsewhere").focus())
    await settle()
    expect(updateGoalGroup).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(screen.getByLabelText("elsewhere"))
  })

  it("goes back to the old name when saving fails", async () => {
    jest.mocked(updateGoalGroup).mockResolvedValue(refused as never)
    open([{ G: [] }])
    press("Rename group: G")
    type("Other")
    key("Enter")
    await settle()
    expect(button("Rename group: G")).toBeInTheDocument()
    failed("Failed to update group")
  })

  it("keeps a half typed name when the columns change under it", () => {
    const page = open(["A", { G: ["B"] }])
    press("Rename group: G")
    type("Half")
    const before = document.activeElement
    page.receive([...Array.from({ length: 30 }, (_, i) => `n${i}`), { G: [] }])
    expect(
      document.querySelectorAll("[data-canvas-column]").length
    ).toBeGreaterThan(1)
    expect(document.activeElement).not.toBe(before)
    expect(document.activeElement).toBe(screen.getByLabelText("Group name"))
    expect(document.activeElement).toHaveValue("Half")
    expect(updateGoalGroup).not.toHaveBeenCalled()
  })

  const setOperator = async (operator: string) => {
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" })
    fireEvent.keyDown(
      await screen.findByRole("option", { name: new RegExp(`^${operator}`) }),
      { key: "Enter" }
    )
  }

  it("changes the operator and shows the reset of the number for SUM at once", async () => {
    const finish = hold(updateGoalGroup)
    open([{ G: ["A"] }])
    await setOperator("OR")
    press("Min: 1")
    type("3")
    key("Enter")
    expect(button("Min: 3")).toBeInTheDocument()
    await setOperator("SUM")
    expect(button("Target: 1")).toBeInTheDocument()
    await finish()
    await finish()
    expect(jest.mocked(updateGoalGroup).mock.calls).toEqual([
      ["G", { logicalOperator: "OR" }],
      ["G", { minRequiredGoals: 3 }],
      ["G", { logicalOperator: "SUM" }],
    ])
  })

  it("takes only a whole number of at least 1, shorthand included", async () => {
    const finish = hold(updateGoalGroup)
    open([{ G: ["A"] }])
    await setOperator("SUM")
    press("Target: 1")
    for (const wrong of ["0", "-2", "1.5", "", "many"]) {
      type(wrong)
      key("Enter")
      expect(document.activeElement).toBeInvalid()
    }
    expect(toast).toHaveBeenCalledTimes(5)
    type("1.5k")
    key("Enter")
    expect(button("Target: 1,500")).toBeInTheDocument()
    press("Target: 1,500")
    type("0")
    act(() => screen.getByLabelText("elsewhere").focus())
    expect(button("Target: 1,500")).toBeInTheDocument()
    await finish()
    await finish()
    expect(updateGoalGroup).toHaveBeenCalledTimes(2)
    expect(updateGoalGroup).toHaveBeenLastCalledWith("G", {
      minRequiredGoals: 1500,
    })
  })
})

describe("Goal canvas: adding", () => {
  const task = (description: string): NewGoalInput => ({
    type: "generic",
    description,
    targetValue: 1,
  })
  const quickAdd = (name: string) => {
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: name },
    })
    fireEvent.submit(screen.getByLabelText("Description"))
  }

  it("adds Goals at the end of a group from a popover that stays open", async () => {
    const finish = hold(createGoals)
    open([{ G: ["A"] }, "B"])
    await choose("Add to G", "Goal")
    const popover = screen.getByRole("dialog", { name: "Add to G" })
    fireEvent.click(within(popover).getByRole("radio", { name: "Other" }))
    quickAdd("C")
    quickAdd("D")
    expect(shown()).toEqual([{ G: ["A", "new-1", "new-2"] }, "B"])
    expect(box("new-1")).toHaveAccessibleName("Goal: C, × 1")
    await settle()
    await finish()
    expect(jest.mocked(createGoals).mock.calls).toEqual([
      ["t1", [task("C")], { parentGroupId: "G", goalId: "new-1" }],
      ["t1", [task("D")], { parentGroupId: "G", goalId: "new-2" }],
    ])
    expect(popover).toBeInTheDocument()
    fireEvent.click(within(popover).getByRole("button", { name: "Close" }))
    await afterClosing("add:G")
    expect(popover).not.toBeInTheDocument()
  })

  it("takes a refused Goal back and keeps what was typed", async () => {
    jest.mocked(createGoals).mockResolvedValue(refused as never)
    open(["B"])
    await choose("Add to the top level", "Goal")
    fireEvent.click(screen.getByRole("radio", { name: "Other" }))
    quickAdd("C")
    expect(shown()).toEqual(["B", "new-1"])
    await settle()
    expect(shown()).toEqual(["B"])
    failed("Failed to add goal")
    expect(screen.getByLabelText("Description")).toHaveValue("C")
  })

  it("does not show a new Goal twice when the page data has it early", async () => {
    hold(createGoals)
    const page = open(["B"])
    await choose("Add to the top level", "Goal")
    fireEvent.click(screen.getByRole("radio", { name: "Other" }))
    quickAdd("C")
    page.receive(["B", "new-1"])
    expect(shown()).toEqual(["B", "new-1"])
  })

  it("adds an empty AND group with its name ready to type, before it is saved", async () => {
    const finish = hold(createGoalGroup)
    open([{ G: ["A"] }])
    await choose("Add to G", "Group")
    expect(shown()).toEqual([{ G: ["A", { "new-1": [] }] }])
    expect(document.activeElement).toBe(screen.getByLabelText("Group name"))
    type("Parts")
    key("Enter")
    expect(focused()).toBe("new-1")
    // Moving it works right away as well.
    key("m", "ArrowUp", " ")
    expect(shown()).toEqual([{ G: [{ "new-1": [] }, "A"] }])
    await settle()
    expect(updateGoalGroup).not.toHaveBeenCalled()
    await finish()
    expect(createGoalGroup).toHaveBeenCalledWith("t1", "AND", "G", 1, "new-1")
    expect(updateGoalGroup).toHaveBeenCalledWith("new-1", { name: "Parts" })
    expect(placeGoalItems).toHaveBeenCalledWith("t1", ["new-1"], {
      parentId: "G",
      index: 0,
    })
  })

  it("does not try to rename a group that could not be created", async () => {
    const finish = hold(createGoalGroup)
    open(["A"])
    await choose("Add to the top level", "Group")
    type("Parts")
    key("Enter")
    await settle()
    await finish(refused)
    expect(shown()).toEqual(["A"])
    expect(updateGoalGroup).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledTimes(1)
    failed("Failed to create group")
  })

  it("opens the drawer for several Goals of that group", async () => {
    open([{ G: ["A"] }])
    await choose("Add to G", "Several goals")
    expect(
      screen.getByRole("dialog", { name: "Add New Goal to Group" })
    ).toBeInTheDocument()
    press("Done")
    await afterClosing("add:G")
  })

  it("offers both on an empty Tile", async () => {
    open([])
    press("Add goal")
    expect(
      screen.getByRole("dialog", { name: "Add to the top level" })
    ).toBeInTheDocument()
    key("Escape")
    await afterClosing("add:root")
    press("Create Group")
    expect(shown()).toEqual([{ "new-1": [] }])
    expect(document.activeElement).toBe(screen.getByLabelText("Group name"))
    await settle()
    expect(createGoalGroup).toHaveBeenCalledWith("t1", "AND", null, 1, "new-1")
  })
})

describe("Goal canvas: editing a Goal", () => {
  it("edits in a popover, shows it at once and gives the focus back", async () => {
    const finish = hold(updateGoal)
    open([{ G: ["A"] }])
    press("Edit goal: A")
    const popover = screen.getByRole("dialog", { name: "Edit goal" })
    fireEvent.change(within(popover).getByLabelText("Description"), {
      target: { value: "Better" },
    })
    fireEvent.change(within(popover).getByLabelText("Target"), {
      target: { value: "2k" },
    })
    fireEvent.click(within(popover).getByRole("button", { name: "Save" }))
    expect(popover).not.toBeInTheDocument()
    expect(box("A")).toHaveAccessibleName("Goal: Better, × 2,000")
    await afterClosing("A")
    expect(updateGoal).toHaveBeenCalledWith("A", {
      description: "Better",
      targetValue: 2000,
    })
    await finish(refused)
    expect(box("A")).toHaveAccessibleName("Goal: A, × 1")
    failed("Failed to update goal")
  })

  it("keeps the popover and what was typed when page data arrives", () => {
    const page = open(["A"])
    press("Edit goal: A")
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Half" },
    })
    page.receive([{ G: ["A"] }, "B"])
    expect(screen.getByLabelText("Description")).toHaveValue("Half")
    page.receive(["B"])
    expect(screen.queryByLabelText("Description")).not.toBeInTheDocument()
  })
})

describe("Goal canvas: deleting", () => {
  it("asks first, and Cancel returns to the item", async () => {
    open(["A", "B"])
    press("Delete goal: A")
    expect(
      screen.getByRole("alertdialog", { name: 'Delete "A"?' })
    ).toHaveTextContent("along with any progress teams have recorded")
    press("Cancel")
    await afterClosing("A")
    expect(deleteGoal).not.toHaveBeenCalled()
  })

  it.each<[string, Spec, string, string]>([
    ["the next item", ["A", "B", "C"], "B", "C"],
    ["the one before, at the end", ["A", "B"], "B", "A"],
    ["the group, when it is empty now", [{ G: ["A"] }], "A", "G"],
  ])("deletes a Goal and focuses %s", async (_, spec, id, next) => {
    open(spec)
    focus(id)
    key("Delete")
    press("Delete goal")
    expect(box(id)).toBeNull()
    await afterClosing(next)
    expect(deleteGoal).toHaveBeenCalledWith(id)
  })

  it("leaves the focus on Add goal when nothing is left", async () => {
    open(["A"])
    focus("A")
    key("Delete")
    press("Delete goal")
    await afterClosing("add:root")
  })

  it("puts the contents of a group in its place", async () => {
    open(["A", { G: ["B", { H: ["C"] }] }, "D"])
    press("Delete group: G")
    expect(
      screen.getByRole("alertdialog", { name: 'Delete group "G"?' })
    ).toHaveTextContent("are kept and move up to the level above")
    press("Delete group")
    expect(shown()).toEqual(["A", "B", { H: ["C"] }, "D"])
    await afterClosing("B")
    expect(deleteGoalGroup).toHaveBeenCalledWith("G")
    expect(toast).not.toHaveBeenCalled()
  })

  it("brings a group back with its contents when deleting fails", async () => {
    jest.mocked(deleteGoalGroup).mockResolvedValue(refused as never)
    open([{ G: ["B"] }])
    press("Delete group: G")
    press("Delete group")
    await settle()
    expect(shown()).toEqual([{ G: ["B"] }])
    failed("Failed to delete group")
  })
})

describe("Goal canvas: keyboard and pointer on controls", () => {
  it("edits with Enter, adds with A and returns to the item", async () => {
    open([{ G: ["A"] }])
    focus("A")
    key("Enter")
    expect(screen.getByRole("dialog", { name: "Edit goal" })).toBeVisible()
    key("Escape")
    await afterClosing("A")

    key("a")
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Goal/ }))
    expect(screen.getByRole("dialog", { name: "Add to G" })).toBeVisible()
    key("Escape")
    await afterClosing("A")

    focus("G")
    key("Enter")
    expect(document.activeElement).toBe(screen.getByLabelText("Group name"))
  })

  it("does not take typed letters for shortcuts", async () => {
    open([{ G: ["A"] }])
    press("Rename group: G")
    key("a", "m", "Delete", "ArrowDown", " ")
    expect(document.activeElement).toBe(screen.getByLabelText("Group name"))
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.queryByText(/^Moving/)).not.toBeInTheDocument()
  })

  it("never drags or pans from a control", async () => {
    open([{ G: ["A"] }])
    const before = camera()
    const at = (x: number) => ({ clientX: x, clientY: 100, button: 0 })
    const drag = async (from: Element) => {
      fireEvent.pointerDown(from, at(100))
      fireEvent.pointerMove(document, at(150))
      fireEvent.pointerMove(from, at(150))
      await settle()
      expect(screen.queryByText("Stays here")).not.toBeInTheDocument()
      expect(camera()).toEqual(before)
      fireEvent.pointerUp(document, at(150))
    }
    await drag(button("Rename group: G"))
    await drag(button("Delete group: G"))
    await drag(button("Edit goal: A"))
    await drag(screen.getByRole("combobox"))
    key("Escape")
    press("Rename group: G")
    await drag(screen.getByLabelText("Group name"))
    // The select's list is drawn elsewhere, but React bubbles through the header.
    key("Escape")
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" })
    await drag(await screen.findByRole("option", { name: /^OR/ }))
  })
})
