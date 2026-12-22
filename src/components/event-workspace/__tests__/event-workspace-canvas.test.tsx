import { fireEvent, render, screen } from "@testing-library/react"
import { usePathname, useSearchParams } from "next/navigation"
import "@/components/goals/__tests__/dom-polyfills"
import { EventWorkspace } from "@/components/event-workspace/event-workspace"
import { makeGoal, makeTile } from "@/components/goal-setup/__tests__/fixtures"
import type { EventCapabilities } from "@/lib/authz/capabilities"
import type { Bingo } from "@/types/model"

// These tests are about what fills the Board area, not about its neighbours.
jest.mock("@/components/bingogrid", () => ({
  __esModule: true,
  default: () => <div data-testid="board" />,
}))
jest.mock("@/components/event-workspace/board-header", () => ({
  BoardHeader: () => null,
}))
jest.mock("@/components/goal-setup/goal-setup-view", () => ({
  GoalSetupView: () => null,
}))
jest.mock("@/components/quick-submission-modal", () => ({
  QuickSubmissionModal: () => null,
}))
jest.mock("@/components/tile-details-tab", () => ({
  TileDetailsTab: () => null,
}))
jest.mock("@/components/submissions-tab", () => ({
  SubmissionsTab: () => null,
}))
jest.mock("@/components/goal-tree-editor", () => ({
  GoalTreeEditor: () => null,
}))
jest.mock("@/app/actions/bingo", () => ({}))
jest.mock("@/app/actions/goal-groups", () => ({}))
jest.mock("@/app/actions/osrs-items", () => ({}))

const PATH = "/events/e1"

const bingo = {
  id: "b1",
  title: "Winter Bingo",
  rows: 1,
  columns: 3,
  bingoType: "standard",
  visible: true,
  locked: false,
  tiles: [
    makeTile({
      id: "t1",
      index: 0,
      title: "Fire cape",
      goals: [makeGoal({ id: "g1", tileId: "t1", description: "Beat Jad" })],
    }),
    makeTile({
      id: "t2",
      index: 1,
      title: "Zulrah",
      goals: [
        makeGoal({ id: "g2", tileId: "t2", description: "Kill a snake" }),
      ],
    }),
  ],
} as unknown as Bingo

let pushState: jest.SpyInstance
const originalMatchMedia = window.matchMedia

beforeEach(() => {
  pushState = jest.spyOn(window.history, "pushState").mockImplementation()
})
afterEach(() => {
  pushState.mockRestore()
  window.matchMedia = originalMatchMedia
})

function workspace(query: string, canEditBoard: boolean) {
  ;(usePathname as jest.Mock).mockReturnValue(PATH)
  ;(useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams(query))
  return (
    <EventWorkspace
      event={{
        id: "e1",
        startDate: new Date("2026-01-01T00:00:00Z"),
        timezone: "UTC",
        gameType: "osrs",
        bingos: [bingo],
        teams: [],
      }}
      capabilities={{ canEditBoard } as EventCapabilities}
      currentTeam={null}
      selectableUsers={[]}
      tierData={null}
      teamsPanel={null}
      prizePanel={null}
      infoPanel={null}
    />
  )
}

function open(
  query: string,
  {
    manager = true,
    desktop = true,
  }: { manager?: boolean; desktop?: boolean } = {}
) {
  window.matchMedia = jest.fn().mockImplementation((media: string) => ({
    media,
    matches: media.includes("min-width") && desktop,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
  }))
  const utils = render(workspace(query, manager))
  return {
    goTo: (next: string) => utils.rerender(workspace(next, manager)),
  }
}

const canvas = () => screen.queryByRole("region", { name: /^Goal canvas/ })
const board = () => screen.queryByTestId("board")

/** The Tile panel's tabs react to mouse down, like every Radix tab. */
const openGoalsTab = () =>
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Goals (edit)" }))

describe("Goal canvas in the Event workspace", () => {
  it("replaces the Board for a manager", () => {
    open("tile=t1&view=canvas")
    expect(canvas()).toBeInTheDocument()
    expect(screen.getByText("Beat Jad")).toBeInTheDocument()
    expect(board()).not.toBeInTheDocument()
  })

  it("is not for players, who get the Board", () => {
    open("tile=t1&view=canvas", { manager: false })
    expect(canvas()).not.toBeInTheDocument()
    expect(board()).toBeInTheDocument()
  })

  it.each(["view=canvas", "view=canvas&tile=gone"])(
    "shows the Board when there is no such Tile (%s)",
    (query) => {
      open(query)
      expect(canvas()).not.toBeInTheDocument()
      expect(board()).toBeInTheDocument()
    }
  )

  it("shows the other Tile's canvas when the selection changes", () => {
    const { goTo } = open("tile=t1&view=canvas")
    goTo("tile=t2&view=canvas")
    expect(screen.getByText("Kill a snake")).toBeInTheDocument()
    expect(screen.queryByText("Beat Jad")).not.toBeInTheDocument()
  })

  it("goes back to the Board and keeps the Tile", () => {
    open("tile=t1&view=canvas")
    fireEvent.click(screen.getByRole("button", { name: "Back to board" }))
    expect(pushState).toHaveBeenCalledWith(null, "", `${PATH}?tile=t1`)
  })

  it("stays open on Escape, which cancels things on the canvas", () => {
    const replaceState = jest
      .spyOn(window.history, "replaceState")
      .mockImplementation()
    open("tile=t1&view=canvas")
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(replaceState).not.toHaveBeenCalled()
    replaceState.mockRestore()
  })

  it("opens from the Goals tab", () => {
    open("tile=t1")
    openGoalsTab()
    fireEvent.click(screen.getByRole("button", { name: "Open canvas" }))
    expect(pushState).toHaveBeenCalledWith(
      null,
      "",
      `${PATH}?tile=t1&view=canvas`
    )
  })

  it("offers no canvas on a phone, where its URL shows the Board and the Tile", () => {
    open("tile=t1&view=canvas", { desktop: false })
    expect(canvas()).not.toBeInTheDocument()
    expect(board()).toBeInTheDocument()
    openGoalsTab()
    expect(screen.getByText("Goals Management")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open canvas" })
    ).not.toBeInTheDocument()
  })
})
