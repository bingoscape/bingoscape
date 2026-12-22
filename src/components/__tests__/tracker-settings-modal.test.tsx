import { act, fireEvent, render, screen } from "@testing-library/react"
import { TrackerSettingsModal } from "@/components/tracker-settings-modal"
import {
  refreshTrackerPlayers,
  setTrackerAutoSync,
} from "@/app/actions/tracker"
import { toast } from "@/hooks/use-toast"

const refresh = jest.fn()
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: jest.fn() }),
}))
jest.mock("@/hooks/use-toast", () => ({
  toast: jest.fn(() => ({ id: "t", update: jest.fn() })),
}))
jest.mock("@/app/actions/tracker", () => ({
  linkWiseOldManCompetition: jest.fn(),
  createWiseOldManCompetition: jest.fn(),
  unlinkWiseOldManCompetition: jest.fn(),
  syncTrackerProgress: jest.fn(),
  setTrackerTeamLink: jest.fn(),
  setTrackerAutoSync: jest.fn(),
  refreshTrackerPlayers: jest.fn(),
}))
// Live Statistics come from WOM; not what these tests are about.
jest.mock("@/app/actions/wiseoldman", () => ({
  fetchCompetitionFromWOM: jest.fn(() => new Promise(() => {})),
}))

// Local times, so the exact-time text does not depend on the machine's zone.
const now = new Date(2026, 11, 22, 14, 15)
const healthy = {
  trackerAutoSync: true,
  trackerLastSyncedAt: new Date(2026, 11, 22, 14, 8),
  trackerLastSyncSource: "scheduled" as const,
  trackerLastRefreshedAt: new Date(2026, 11, 22, 12, 0),
  trackerSyncError: null,
  womStartsAt: new Date(2026, 11, 1, 18, 0),
  womEndsAt: new Date(2027, 0, 17, 18, 0),
}

function renderModal(sync: Partial<typeof healthy> | object = {}) {
  return render(
    <TrackerSettingsModal
      bingoId="b1"
      womCompetitionId={84213}
      womVerificationCode="code"
      teams={[]}
      sync={{ ...healthy, ...sync }}
      isOpen
      onClose={jest.fn()}
    />
  )
}

const refreshButton = () =>
  screen.getByRole("button", { name: /Refresh Players/ })

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(now)
  jest.clearAllMocks()
})
afterEach(() => jest.useRealTimers())

describe("TrackerSettingsModal: scheduled sync", () => {
  it("shows when the Board last synced and when players were refreshed", () => {
    renderModal()
    expect(screen.getByRole("switch", { name: "Scheduled sync" })).toBeChecked()
    expect(
      screen.getByText("22 Dec, 14:08 · 7 minutes ago · scheduled")
    ).toBeInTheDocument()
    expect(screen.getByText("22 Dec, 12:00 · 2 hours ago")).toBeInTheDocument()
  })

  it("says when nothing synced or refreshed yet", () => {
    renderModal({ trackerLastSyncedAt: null, trackerLastRefreshedAt: null })
    expect(screen.getByText("Not synced yet")).toBeInTheDocument()
    expect(screen.getByText("Never")).toBeInTheDocument()
  })

  it("turns scheduled sync off and refreshes the view", async () => {
    jest.mocked(setTrackerAutoSync).mockResolvedValue({ success: true })
    renderModal()
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "Scheduled sync" }))
    })
    expect(setTrackerAutoSync).toHaveBeenCalledWith("b1", false)
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Scheduled sync turned off" })
    )
    expect(refresh).toHaveBeenCalled()
  })

  it("explains when scheduled sync runs while now is outside the window", () => {
    renderModal({
      womStartsAt: new Date(2027, 0, 3, 18, 0),
      womEndsAt: new Date(2027, 0, 17, 18, 0),
    })
    expect(screen.getByText(/Scheduled sync runs from/)).toHaveTextContent(
      "Scheduled sync runs from 3 Jan 2027, 18:00 until 24 hours after 17 Jan 2027, 18:00."
    )
  })

  it("has no window note while the competition runs", () => {
    renderModal()
    expect(
      screen.queryByText(/Scheduled sync runs from/)
    ).not.toBeInTheDocument()
  })

  it("shows why scheduled sync stopped, with the fix, and blocks Refresh Players", () => {
    renderModal({
      trackerAutoSync: false,
      trackerSyncError: "Wise Old Man competition not found",
    })
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("Scheduled sync stopped")
    expect(alert).toHaveTextContent("Wise Old Man competition not found.")
    expect(alert).toHaveTextContent(
      "Check that competition 84213 still exists on Wise Old Man."
    )
    expect(
      screen.getByRole("switch", { name: "Scheduled sync" })
    ).not.toBeChecked()
    expect(refreshButton()).toBeDisabled()
  })

  it("gives the fix for a rejected verification code", () => {
    renderModal({
      trackerAutoSync: false,
      trackerSyncError: "Verification code rejected",
    })
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unlink and link the competition again with the current verification code"
    )
  })
})

describe("TrackerSettingsModal: Refresh Players", () => {
  it("is disabled during the 1 hour cooldown and says when it is available", () => {
    renderModal({ trackerLastRefreshedAt: new Date(2026, 11, 22, 13, 57) })
    expect(refreshButton()).toBeDisabled()
    expect(refreshButton()).toHaveAccessibleDescription(
      "Refresh Players available in 42 min"
    )
  })

  it("asks Wise Old Man to refresh players and reports the result", async () => {
    jest
      .mocked(refreshTrackerPlayers)
      .mockResolvedValue({ success: true, count: 5 })
    renderModal()
    await act(async () => {
      fireEvent.click(refreshButton())
    })
    expect(refreshTrackerPlayers).toHaveBeenCalledWith("b1")
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "Wise Old Man is updating 5 players.",
      })
    )
    expect(refresh).toHaveBeenCalled()
  })

  it("shows a destructive toast when the refresh fails", async () => {
    jest.mocked(refreshTrackerPlayers).mockResolvedValue({
      success: false,
      error: "Wise Old Man rate limit reached. Please try again later.",
      retryable: true,
    })
    renderModal()
    await act(async () => {
      fireEvent.click(refreshButton())
    })
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "Wise Old Man rate limit reached. Please try again later.",
        variant: "destructive",
      })
    )
  })
})
