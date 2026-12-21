/**
 * @jest-environment node
 */
import { isRefreshDue } from "@/server/tracker-sync-schedule"

const HOUR = 60 * 60 * 1000
const NOW = new Date("2026-12-22T12:00:00.000Z")
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR)
const ahead = (hours: number) => new Date(NOW.getTime() + hours * HOUR)

const board = {
  womVerificationCode: "123-456-789",
  womEndsAt: ahead(48) as Date | null,
  trackerLastRefreshedAt: ago(1) as Date | null,
}

describe("isRefreshDue", () => {
  it("is due when the players were never refreshed", () => {
    expect(isRefreshDue({ ...board, trackerLastRefreshedAt: null }, NOW)).toBe(
      true
    )
  })

  it("is not due without a verification code", () => {
    expect(
      isRefreshDue(
        { ...board, womVerificationCode: null, trackerLastRefreshedAt: null },
        NOW
      )
    ).toBe(false)
  })

  it("is due 6 hours after the last refresh, not before", () => {
    expect(
      isRefreshDue({ ...board, trackerLastRefreshedAt: ago(6) }, NOW)
    ).toBe(true)
    expect(
      isRefreshDue({ ...board, trackerLastRefreshedAt: ago(5.9) }, NOW)
    ).toBe(false)
  })

  it("is due once inside the last 6 hours before the end", () => {
    const ending = { ...board, womEndsAt: ahead(2) }
    expect(
      isRefreshDue({ ...ending, trackerLastRefreshedAt: ago(5) }, NOW)
    ).toBe(true)
    expect(
      isRefreshDue({ ...ending, trackerLastRefreshedAt: ago(1) }, NOW)
    ).toBe(false)
  })

  it("is not due once the competition has ended", () => {
    expect(
      isRefreshDue(
        { ...board, womEndsAt: ago(1), trackerLastRefreshedAt: ago(10) },
        NOW
      )
    ).toBe(false)
  })

  it("is due without stored dates when the last refresh is old", () => {
    expect(
      isRefreshDue(
        { ...board, womEndsAt: null, trackerLastRefreshedAt: ago(7) },
        NOW
      )
    ).toBe(true)
  })
})
