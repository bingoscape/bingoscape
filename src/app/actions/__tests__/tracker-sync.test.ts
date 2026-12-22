/**
 * @jest-environment node
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { and, eq, inArray } from "drizzle-orm"

import {
  createWiseOldManCompetition,
  linkWiseOldManCompetition,
  refreshTrackerPlayers,
  setTrackerAutoSync,
  setTrackerTeamLink,
  syncTrackerProgress,
} from "@/app/actions/tracker"
import { getServerAuthSession } from "@/server/auth"
import { runTrackerRefresh, runTrackerSync } from "@/server/tracker-sync"
import { WomPausedError } from "@/server/wom-budget"
import { db } from "@/server/db"
import {
  bingos,
  goals,
  metricGoals,
  teamGoalProgress,
  teamMembers,
  teamTileSubmissions,
  teams,
  users,
} from "@/server/db/schema"
import {
  createBattleshipFixture,
  type BattleshipFixture,
} from "@/server/__tests__/helpers/battleship-fixture"

const mockGetCompetitionDetails = jest.fn()
const mockCreateCompetition = jest.fn()
const mockUpdateAll = jest.fn()
jest.mock("@wise-old-man/utils", () => ({
  ...jest.requireActual("@wise-old-man/utils"),
  // wiseoldman.ts builds its client at import, before this file's consts exist.
  WOMClient: jest.fn(() => ({
    competitions: {
      getCompetitionDetails: (...args: unknown[]) =>
        mockGetCompetitionDetails(...args),
      createCompetition: (...args: unknown[]) => mockCreateCompetition(...args),
      updateAll: (...args: unknown[]) => mockUpdateAll(...args),
    },
  })),
}))
jest.mock("@/server/auth", () => ({ getServerAuthSession: jest.fn() }))
jest.mock("next/cache", () => ({
  revalidatePath: jest.fn(),
  unstable_noStore: jest.fn(),
}))
jest.mock("@/lib/discord-webhook", () => ({
  ...jest.requireActual("@/lib/discord-webhook"),
  sendDiscordWebhook: jest.fn(),
}))
jest.mock("@/lib/logger", () => ({
  logger: {
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  },
}))

const session = getServerAuthSession as jest.Mock

/** What the WOM client throws for an HTTP error: an Error with `statusCode`. */
function womHttpError(statusCode: number, message = "WOM error") {
  return Object.assign(new Error(message), { statusCode })
}

/** WOM competition 168806 ("J's Jingles" vs "Feliese Navidad") fetched with `?metrics=farming`. */
const competition168806Json = JSON.parse(
  readFileSync(
    join(__dirname, "fixtures/wom-competition-168806-farming.json"),
    "utf8"
  )
)
// The WOM client turns the competition's date strings into Dates.
const competition168806 = {
  ...competition168806Json,
  startsAt: new Date(competition168806Json.startsAt),
  endsAt: new Date(competition168806Json.endsAt),
}
const STARTS_AT = new Date("2026-12-01T07:00:00.000Z")
const ENDS_AT = new Date("2027-01-07T21:00:00.000Z")
const DAY_MS = 24 * 60 * 60 * 1000

/** competition168806 with its start and end moved relative to now. */
function competitionAround(startOffsetMs: number, endOffsetMs: number) {
  return {
    ...competition168806,
    startsAt: new Date(Date.now() + startOffsetMs),
    endsAt: new Date(Date.now() + endOffsetMs),
  }
}

async function trackerWindowOf(bingoId: string) {
  const bingo = await db.query.bingos.findFirst({
    where: eq(bingos.id, bingoId),
    columns: { womStartsAt: true, womEndsAt: true },
  })
  return bingo && { startsAt: bingo.womStartsAt, endsAt: bingo.womEndsAt }
}

async function syncStateOf(bingoId: string) {
  return db.query.bingos.findFirst({
    where: eq(bingos.id, bingoId),
    columns: {
      trackerAutoSync: true,
      trackerLastSyncedAt: true,
      trackerLastSyncSource: true,
      trackerLastRefreshedAt: true,
      trackerSyncError: true,
    },
  })
}

// Summed by hand (jq) from the fixture's farming deltas.
const JS_JINGLES_FARMING = 5047149
const FELIESE_NAVIDAD_FARMING = 5338765

// The fixture's players minus bi0chemistry, jhinnysinner and fe amethyst,
// who have no Bingoscape account and must still count for their WOM team.
const JRING_RSNS = ["Grieve_R", "jring", "mrdr0pbear", "keanucat"]
const LIESE_RSNS = [
  "sinner-died",
  "cvcu nurse",
  "biscoffbean",
  "qrollop",
  "hazelhorse96",
]

describe("syncTrackerProgress", () => {
  let fx: BattleshipFixture
  let extraUserIds: string[]
  let goalId: string

  beforeEach(async () => {
    mockGetCompetitionDetails.mockReset()
    fx = await createBattleshipFixture({ bingoType: "standard" })
    session.mockResolvedValue({ user: { id: fx.managerId } })

    await db
      .update(teams)
      .set({ name: "JRING Team" })
      .where(eq(teams.id, fx.teamAId))
    await db
      .update(teams)
      .set({ name: "LIESE Team" })
      .where(eq(teams.id, fx.teamBId))
    await db
      .update(bingos)
      .set({ womCompetitionId: 168806 })
      .where(eq(bingos.id, fx.bingoId))

    const suffix = Math.random().toString(36).slice(2)
    const members = [
      ...JRING_RSNS.map((rsn) => ({ rsn, teamId: fx.teamAId })),
      ...LIESE_RSNS.map((rsn) => ({ rsn, teamId: fx.teamBId })),
    ]
    const created = await db
      .insert(users)
      .values(
        members.map(({ rsn }, i) => ({
          name: rsn,
          email: `rsn${i}-${suffix}@example.test`,
          runescapeName: rsn,
        }))
      )
      .returning({ id: users.id })
    extraUserIds = created.map((u) => u.id)
    await db.insert(teamMembers).values(
      members.map(({ teamId }, i) => ({
        teamId,
        eventId: fx.eventId,
        userId: created[i]!.id,
      }))
    )

    const [goal] = await db
      .insert(goals)
      .values({
        tileId: fx.tileIds[0]!,
        description: "Farm",
        targetValue: 100_000_000,
        goalType: "metric",
      })
      .returning({ id: goals.id })
    goalId = goal!.id
    await db.insert(metricGoals).values({ goalId, metricName: "farming" })
  })

  afterEach(async () => {
    await fx.cleanup()
    await db.delete(users).where(inArray(users.id, extraUserIds))
  })

  async function progressOf(teamId: string) {
    return db.query.teamGoalProgress.findFirst({
      where: and(
        eq(teamGoalProgress.teamId, teamId),
        eq(teamGoalProgress.goalId, goalId)
      ),
    })
  }

  it("stores each WOM team's farming gains on the matched team and saves the link", async () => {
    mockGetCompetitionDetails.mockResolvedValue(competition168806)

    const result = await syncTrackerProgress(fx.bingoId)

    expect(result).toMatchObject({ success: true })
    expect(mockGetCompetitionDetails).toHaveBeenCalledWith(168806, ["farming"])
    expect((await progressOf(fx.teamAId))?.currentValue).toBe(
      JS_JINGLES_FARMING
    )
    expect((await progressOf(fx.teamBId))?.currentValue).toBe(
      FELIESE_NAVIDAD_FARMING
    )
    const stored = await db.query.teams.findMany({
      where: inArray(teams.id, [fx.teamAId, fx.teamBId]),
    })
    expect(
      Object.fromEntries(stored.map((t) => [t.name, t.trackerTeamName]))
    ).toEqual({ "JRING Team": "J's Jingles", "LIESE Team": "Feliese Navidad" })
  })

  it("stores the competition's start and end from the sync's read", async () => {
    mockGetCompetitionDetails.mockResolvedValue(competition168806)

    await syncTrackerProgress(fx.bingoId)

    expect(await trackerWindowOf(fx.bingoId)).toEqual({
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
    })
  })

  it("writes nothing and returns the error when the WOM request fails", async () => {
    mockGetCompetitionDetails.mockRejectedValue(
      new Error("429 Too Many Requests")
    )
    await db
      .insert(teamGoalProgress)
      .values({ teamId: fx.teamAId, goalId, currentValue: 42 })

    const result = await syncTrackerProgress(fx.bingoId)

    expect(result).toEqual({
      success: false,
      error: "Failed to fetch competition data from WiseOldMan.",
      retryable: true,
    })
    expect((await progressOf(fx.teamAId))?.currentValue).toBe(42)
    expect(await progressOf(fx.teamBId)).toBeUndefined()
    const stored = await db.query.teams.findMany({
      where: inArray(teams.id, [fx.teamAId, fx.teamBId]),
    })
    expect(stored.map((t) => t.trackerTeamName)).toEqual([null, null])
  })

  it("runs a scheduled sync without a session and records when and how it synced", async () => {
    mockGetCompetitionDetails.mockResolvedValue(
      competitionAround(-DAY_MS, DAY_MS)
    )
    session.mockResolvedValue(null)
    const before = Date.now()

    const result = await runTrackerSync(fx.bingoId, "scheduled")

    expect(result).toMatchObject({ success: true })
    expect((await progressOf(fx.teamAId))?.currentValue).toBe(
      JS_JINGLES_FARMING
    )
    const bingo = await syncStateOf(fx.bingoId)
    expect(bingo?.trackerLastSyncSource).toBe("scheduled")
    expect(bingo?.trackerLastSyncedAt?.getTime()).toBeGreaterThanOrEqual(before)
  })

  // Boards linked before their dates were stored get one scheduled read: an
  // Event that ended long ago must not complete Tiles or ping Discord.
  it("stores the dates but writes no progress when a scheduled sync finds the competition ended", async () => {
    const ended = competitionAround(-30 * DAY_MS, -2 * DAY_MS)
    mockGetCompetitionDetails.mockResolvedValue(ended)

    const result = await runTrackerSync(fx.bingoId, "scheduled")

    expect(result).toMatchObject({ success: true })
    expect(await progressOf(fx.teamAId)).toBeUndefined()
    expect(await trackerWindowOf(fx.bingoId)).toEqual({
      startsAt: ended.startsAt,
      endsAt: ended.endsAt,
    })
    expect((await syncStateOf(fx.bingoId))?.trackerLastSyncedAt).toBeNull()
  })

  it("still writes progress when a manager syncs an ended competition", async () => {
    mockGetCompetitionDetails.mockResolvedValue(
      competitionAround(-30 * DAY_MS, -2 * DAY_MS)
    )

    await syncTrackerProgress(fx.bingoId)

    expect((await progressOf(fx.teamAId))?.currentValue).toBe(
      JS_JINGLES_FARMING
    )
  })

  // A refresh can stop scheduled sync (rejected code) right before a read that succeeds:
  // the reason must stay until a manager turns scheduled sync back on.
  it("records a manual sync and keeps a stored sync error", async () => {
    mockGetCompetitionDetails.mockResolvedValue(competition168806)
    await db
      .update(bingos)
      .set({
        trackerAutoSync: false,
        trackerSyncError: "Verification code rejected",
      })
      .where(eq(bingos.id, fx.bingoId))

    expect(await syncTrackerProgress(fx.bingoId)).toMatchObject({
      success: true,
    })

    expect(await syncStateOf(fx.bingoId)).toMatchObject({
      trackerLastSyncSource: "manual",
      trackerAutoSync: false,
      trackerSyncError: "Verification code rejected",
    })
  })

  it.each([
    [404, "Wise Old Man competition not found"],
    [403, "Verification code rejected"],
  ])(
    "turns scheduled sync off and stores the reason when WOM answers %i",
    async (status, reason) => {
      mockGetCompetitionDetails.mockRejectedValue(womHttpError(status))

      const result = await runTrackerSync(fx.bingoId, "scheduled")

      expect(result).toEqual({
        success: false,
        error: reason,
        retryable: false,
      })
      expect(await syncStateOf(fx.bingoId)).toMatchObject({
        trackerAutoSync: false,
        trackerSyncError: reason,
        trackerLastSyncedAt: null,
      })
    }
  )

  it.each([
    [
      "a 5xx",
      womHttpError(503),
      "Failed to fetch competition data from WiseOldMan.",
    ],
    [
      "a 429",
      womHttpError(429),
      "Wise Old Man rate limit reached. Please try again later.",
    ],
    [
      "a paused budget",
      new WomPausedError(new Date(Date.now() + 60_000)),
      "Wise Old Man rate limit reached. Please try again later.",
    ],
  ])(
    "returns a retryable failure and changes nothing on %s",
    async (_, error, message) => {
      mockGetCompetitionDetails.mockRejectedValue(error)

      const result = await runTrackerSync(fx.bingoId, "scheduled")

      expect(result).toEqual({
        success: false,
        error: message,
        retryable: true,
      })
      expect(await syncStateOf(fx.bingoId)).toMatchObject({
        trackerAutoSync: true,
        trackerSyncError: null,
        trackerLastSyncedAt: null,
      })
    }
  )

  it("overwrites stored progress with a lower value or 0, keeping completions", async () => {
    const feliesePlaysNoFarming = {
      ...competition168806,
      participations: competition168806.participations.map(
        (p: { teamName: string; deltas: { values: object }[] }) =>
          p.teamName === "Feliese Navidad"
            ? {
                ...p,
                deltas: p.deltas.map((d) => ({
                  ...d,
                  values: { ...d.values, gained: 0 },
                })),
              }
            : p
      ),
    }
    mockGetCompetitionDetails.mockResolvedValue(feliesePlaysNoFarming)
    const completedAt = new Date("2026-12-01T12:00:00Z")
    await db.insert(teamGoalProgress).values([
      {
        teamId: fx.teamAId,
        goalId,
        currentValue: 200_000_000,
        completedAt,
        notificationSent: true,
      },
      { teamId: fx.teamBId, goalId, currentValue: 123 },
    ])
    await db.insert(teamTileSubmissions).values({
      tileId: fx.tileIds[0]!,
      teamId: fx.teamAId,
      status: "completed",
      completedAt,
    })

    expect(await syncTrackerProgress(fx.bingoId)).toMatchObject({
      success: true,
    })

    expect(await progressOf(fx.teamAId)).toMatchObject({
      currentValue: JS_JINGLES_FARMING,
      completedAt,
    })
    expect((await progressOf(fx.teamBId))?.currentValue).toBe(0)
    const tile = await db.query.teamTileSubmissions.findFirst({
      where: and(
        eq(teamTileSubmissions.tileId, fx.tileIds[0]!),
        eq(teamTileSubmissions.teamId, fx.teamAId)
      ),
    })
    expect(tile?.status).toBe("completed")
  })
})

describe("setTrackerTeamLink", () => {
  let fx: BattleshipFixture

  beforeEach(async () => {
    fx = await createBattleshipFixture({ bingoType: "standard" })
    session.mockResolvedValue({ user: { id: fx.managerId } })
  })

  afterEach(async () => {
    await fx.cleanup()
  })

  async function linkOf(teamId: string) {
    const team = await db.query.teams.findFirst({
      where: eq(teams.id, teamId),
    })
    return team?.trackerTeamName
  }

  it("saves the organiser's WOM team for a team", async () => {
    const result = await setTrackerTeamLink(
      fx.bingoId,
      fx.teamAId,
      "J's Jingles"
    )

    expect(result).toEqual({ success: true })
    expect(await linkOf(fx.teamAId)).toBe("J's Jingles")
  })

  it("clears the link for Automatic", async () => {
    await db
      .update(teams)
      .set({ trackerTeamName: "J's Jingles" })
      .where(eq(teams.id, fx.teamAId))

    const result = await setTrackerTeamLink(fx.bingoId, fx.teamAId, null)

    expect(result).toEqual({ success: true })
    expect(await linkOf(fx.teamAId)).toBeNull()
  })

  it("rejects a team from another event", async () => {
    const other = await createBattleshipFixture({ bingoType: "standard" })
    try {
      const result = await setTrackerTeamLink(
        fx.bingoId,
        other.teamAId,
        "J's Jingles"
      )

      expect(result).toMatchObject({
        success: false,
        error: "Team not found in this event",
      })
      expect(await linkOf(other.teamAId)).toBeNull()
    } finally {
      await other.cleanup()
    }
  })

  it("rejects a user who cannot manage the board", async () => {
    session.mockResolvedValue({ user: { id: fx.memberAId } })

    const result = await setTrackerTeamLink(
      fx.bingoId,
      fx.teamAId,
      "J's Jingles"
    )

    expect(result).toMatchObject({ success: false, code: "FORBIDDEN" })
    expect(await linkOf(fx.teamAId)).toBeNull()
  })
})

describe("linking and creating a Tracker", () => {
  let fx: BattleshipFixture

  beforeEach(async () => {
    mockGetCompetitionDetails.mockReset()
    mockCreateCompetition.mockReset()
    fx = await createBattleshipFixture({ bingoType: "standard" })
    session.mockResolvedValue({ user: { id: fx.managerId } })
  })

  afterEach(async () => {
    await fx.cleanup()
  })

  it("stores the competition's start and end when linking", async () => {
    mockGetCompetitionDetails.mockResolvedValue(competition168806)

    const result = await linkWiseOldManCompetition(fx.bingoId, 168806, "code")

    expect(result).toEqual({ success: true })
    expect(await trackerWindowOf(fx.bingoId)).toEqual({
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
    })
  })

  it("stores the created competition's start and end", async () => {
    mockCreateCompetition.mockResolvedValue({
      competition: { id: 999, startsAt: STARTS_AT, endsAt: ENDS_AT },
      verificationCode: "123-456-789",
    })

    const result = await createWiseOldManCompetition(fx.bingoId, "farming")

    expect(result).toEqual({ success: true, womCompetitionId: 999 })
    expect(await trackerWindowOf(fx.bingoId)).toEqual({
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
    })
  })
})

describe("refreshing a Tracker's players", () => {
  let fx: BattleshipFixture

  beforeEach(async () => {
    mockUpdateAll.mockReset()
    fx = await createBattleshipFixture({ bingoType: "standard" })
    session.mockResolvedValue({ user: { id: fx.managerId } })
    await db
      .update(bingos)
      .set({ womCompetitionId: 168806, womVerificationCode: "123-456-789" })
      .where(eq(bingos.id, fx.bingoId))
  })

  afterEach(async () => {
    await fx.cleanup()
  })

  it("asks WOM to update the competition's players and records when", async () => {
    mockUpdateAll.mockResolvedValue({ count: 7, message: "7 players updated" })
    const before = Date.now()

    const result = await refreshTrackerPlayers(fx.bingoId)

    expect(result).toEqual({ success: true, count: 7 })
    expect(mockUpdateAll).toHaveBeenCalledWith(168806, "123-456-789")
    const state = await syncStateOf(fx.bingoId)
    expect(state?.trackerLastRefreshedAt?.getTime()).toBeGreaterThanOrEqual(
      before
    )
  })

  it("refuses a second refresh within the hour, saying how long to wait", async () => {
    await db
      .update(bingos)
      .set({ trackerLastRefreshedAt: new Date(Date.now() - 20 * 60_000) })
      .where(eq(bingos.id, fx.bingoId))

    const result = await refreshTrackerPlayers(fx.bingoId)

    expect(result).toMatchObject({
      success: false,
      error: "Players were refreshed recently. Try again in 40 minutes.",
    })
    expect(mockUpdateAll).not.toHaveBeenCalled()
  })

  it("needs the verification code and does not call WOM without it", async () => {
    await db
      .update(bingos)
      .set({ womVerificationCode: null })
      .where(eq(bingos.id, fx.bingoId))

    const result = await refreshTrackerPlayers(fx.bingoId)

    expect(result).toMatchObject({
      success: false,
      error: "Add the competition's verification code to refresh its players",
    })
    expect(mockUpdateAll).not.toHaveBeenCalled()
  })

  it("rejects a user who cannot manage the board", async () => {
    session.mockResolvedValue({ user: { id: fx.memberAId } })

    const result = await refreshTrackerPlayers(fx.bingoId)

    expect(result).toMatchObject({ success: false, code: "FORBIDDEN" })
    expect(mockUpdateAll).not.toHaveBeenCalled()
  })

  it("counts WOM having no outdated players as a refresh", async () => {
    mockUpdateAll.mockRejectedValue(
      Object.assign(
        new Error("This competition has no outdated participants."),
        { statusCode: 400 }
      )
    )

    const result = await runTrackerRefresh(fx.bingoId)

    expect(result).toEqual({ success: true, count: 0 })
    expect(
      (await syncStateOf(fx.bingoId))?.trackerLastRefreshedAt
    ).not.toBeNull()
  })

  it("turns scheduled sync off when WOM rejects the verification code", async () => {
    mockUpdateAll.mockRejectedValue(
      Object.assign(new Error("Incorrect verification code."), {
        statusCode: 403,
      })
    )

    const result = await runTrackerRefresh(fx.bingoId)

    expect(result).toEqual({
      success: false,
      error: "Verification code rejected",
      retryable: false,
    })
    expect(await syncStateOf(fx.bingoId)).toMatchObject({
      trackerAutoSync: false,
      trackerSyncError: "Verification code rejected",
      trackerLastRefreshedAt: null,
    })
  })

  it("leaves everything as it was when WOM is down", async () => {
    mockUpdateAll.mockRejectedValue(
      Object.assign(new Error("Bad gateway"), { statusCode: 502 })
    )

    const result = await runTrackerRefresh(fx.bingoId)

    expect(result).toMatchObject({ success: false, retryable: true })
    expect(await syncStateOf(fx.bingoId)).toMatchObject({
      trackerAutoSync: true,
      trackerSyncError: null,
      trackerLastRefreshedAt: null,
    })
  })
})

describe("setTrackerAutoSync", () => {
  let fx: BattleshipFixture

  beforeEach(async () => {
    fx = await createBattleshipFixture({ bingoType: "standard" })
    session.mockResolvedValue({ user: { id: fx.managerId } })
    await db
      .update(bingos)
      .set({
        trackerAutoSync: false,
        trackerSyncError: "Verification code rejected",
      })
      .where(eq(bingos.id, fx.bingoId))
  })

  afterEach(async () => {
    await fx.cleanup()
  })

  it("turns scheduled sync back on and clears the stored error", async () => {
    expect(await setTrackerAutoSync(fx.bingoId, true)).toEqual({
      success: true,
    })

    expect(await syncStateOf(fx.bingoId)).toMatchObject({
      trackerAutoSync: true,
      trackerSyncError: null,
    })
  })

  it("turns scheduled sync off", async () => {
    await db
      .update(bingos)
      .set({ trackerAutoSync: true, trackerSyncError: null })
      .where(eq(bingos.id, fx.bingoId))

    expect(await setTrackerAutoSync(fx.bingoId, false)).toEqual({
      success: true,
    })

    expect((await syncStateOf(fx.bingoId))?.trackerAutoSync).toBe(false)
  })

  it("rejects a user who cannot manage the board", async () => {
    session.mockResolvedValue({ user: { id: fx.memberAId } })

    const result = await setTrackerAutoSync(fx.bingoId, true)

    expect(result).toMatchObject({ success: false, code: "FORBIDDEN" })
    expect((await syncStateOf(fx.bingoId))?.trackerAutoSync).toBe(false)
  })
})
