import type { ComponentProps } from "react"
import type { DndContext } from "@dnd-kit/core"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import "./dom-polyfills"
import { placeGoalItems, type GoalTreeNode } from "@/app/actions/goal-groups"
import { GoalTreeEditor } from "@/components/goal-tree-editor"
import { toast } from "@/hooks/use-toast"

jest.mock("@/app/actions/goal-groups", () => ({
  placeGoalItems: jest.fn(),
}))
jest.mock("@/app/actions/bingo", () => ({}))
jest.mock("@/app/actions/osrs-items", () => ({ searchOsrsItems: jest.fn() }))
jest.mock("@/hooks/use-toast", () => ({ toast: jest.fn() }))
// jsdom has no layout to drag across, so the tests report the drop themselves.
let dnd: ComponentProps<typeof DndContext>
jest.mock("@dnd-kit/core", () => {
  const actual = jest.requireActual("@dnd-kit/core")
  return {
    ...actual,
    DndContext: (props: ComponentProps<typeof DndContext>) => {
      dnd = props
      return <actual.DndContext {...props} />
    },
  }
})

const place = jest.mocked(placeGoalItems)

const node = (id: string, children?: GoalTreeNode[]): GoalTreeNode =>
  ({
    type: children ? "group" : "goal",
    id,
    data: children
      ? { id, name: id, logicalOperator: "AND", minRequiredGoals: 1 }
      : { id, description: id, targetValue: 1, goalType: "generic" },
    children,
  }) as GoalTreeNode

/** "A G[B C] D E", with G open. */
function renderEditor() {
  const onRefresh = jest.fn()
  render(
    <GoalTreeEditor
      tileId="t1"
      tree={[
        node("A"),
        node("G", [node("B"), node("C")]),
        node("D"),
        node("E"),
      ]}
      hasSufficientRights
      onRefresh={onRefresh}
      onDeleteGoal={jest.fn()}
      womLinked
    />
  )
  fireEvent.click(screen.getByRole("button", { name: "Expand group: G" }))
  return { onRefresh }
}

async function drop(active: string, over: string) {
  await act(async () => {
    dnd.onDragStart?.({ active: { id: active } } as never)
  })
  await act(async () => {
    dnd.onDragEnd?.({ active: { id: active }, over: { id: over } } as never)
  })
}

const select = (name: string) =>
  fireEvent.keyDown(
    screen.getByRole("button", {
      name: new RegExp(`^${name}\\b`),
      pressed: false,
    }),
    { key: " " }
  )

describe("the highlighted row", () => {
  const rect = (left: number, top: number) => ({
    left,
    top,
    width: 300,
    height: 40,
    right: left + 300,
    bottom: top + 40,
  })
  const rows = { G: rect(0, 0), B: rect(60, 50), D: rect(0, 100) }

  /** The row that is highlighted while the 130 px wide preview is dragged. */
  const highlighted = (
    preview: { left: number; top: number },
    pointer: { x: number; y: number } | null
  ) =>
    dnd.collisionDetection?.({
      active: { id: "A" },
      collisionRect: {
        ...rect(preview.left, preview.top),
        width: 130,
        right: preview.left + 130,
      },
      droppableRects: new Map(Object.entries(rows)),
      droppableContainers: Object.entries(rows).map(([id, r]) => ({
        id,
        rect: { current: r },
      })),
      pointerCoordinates: pointer,
    } as never)[0]?.id

  it("is the one under the pointer, also when another row's centre is nearer", () => {
    renderEditor()

    expect(highlighted({ left: 0, top: 28 }, { x: 80, y: 60 })).toBe("B")
    // Left of the indented row.
    expect(highlighted({ left: 0, top: 28 }, { x: 10, y: 60 })).toBe("B")
  })

  it("is the nearest one between two rows and without a pointer", () => {
    renderEditor()

    expect(highlighted({ left: 0, top: 97 }, { x: 10, y: 97 })).toBe("D")
    expect(highlighted({ left: 0, top: 0 }, null)).toBe("G")
  })
})

describe("dropping an item in the list", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    place.mockResolvedValue({ success: true })
  })

  it.each<
    [string, string, string, { parentId: string | null; index?: number }]
  >([
    ["above a Goal when dragged up", "E", "D", { parentId: null, index: 2 }],
    ["below a Goal when dragged down", "A", "D", { parentId: null, index: 2 }],
    ["above a Goal in a group", "E", "C", { parentId: "G", index: 1 }],
    ["below a Goal in a group", "A", "B", { parentId: "G", index: 1 }],
    ["out of a group", "B", "D", { parentId: null, index: 3 }],
    ["at the start of an open group", "D", "G", { parentId: "G", index: 0 }],
  ])("places it %s", async (_, active, over, target) => {
    const { onRefresh } = renderEditor()

    await drop(active, over)

    expect(place).toHaveBeenCalledTimes(1)
    expect(place).toHaveBeenCalledWith("t1", [active], target)
    await waitFor(() => expect(onRefresh).toHaveBeenCalled())
  })

  it("places it at the end of a closed group", async () => {
    renderEditor()
    fireEvent.click(screen.getByRole("button", { name: "Collapse group: G" }))

    await drop("D", "G")

    expect(place).toHaveBeenCalledWith("t1", ["D"], { parentId: "G" })
  })

  it("moves the whole selection and does not count it in the index", async () => {
    renderEditor()
    select("A")
    select("D")

    await drop("A", "E")

    // Of "A G D E" only G and E stay, and the items go behind E.
    expect(place).toHaveBeenCalledWith("t1", ["A", "D"], {
      parentId: null,
      index: 2,
    })
    expect(screen.queryByText("2 items selected")).not.toBeInTheDocument()
  })

  it.each([
    [
      "refused",
      () =>
        place.mockResolvedValue({
          success: false,
          error: "No",
          code: "INVALID",
        }),
      "No",
    ],
    [
      "unreachable",
      () => place.mockRejectedValue(new Error("offline")),
      "Failed to move items",
    ],
  ])("shows an error when the server is %s", async (_, arrange, message) => {
    arrange()
    jest.spyOn(console, "error").mockImplementation(() => undefined)
    const { onRefresh } = renderEditor()

    await drop("E", "D")

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: message, variant: "destructive" })
    )
    expect(onRefresh).toHaveBeenCalled()
  })
})
