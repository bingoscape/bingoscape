/**
 * @jest-environment node
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { and, eq, inArray } from "drizzle-orm"

import {
  createWiseOldManCompetition,
  linkWiseOldManCompetition,
  setTrackerTeamLink,
  syncTrackerProgress,
} from "@/app/actions/tracker"
import { getServerAuthSession } from "@/server/auth"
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
jest.mock("@wise-old-man/utils", () => ({
  ...jest.requireActual("@wise-old-man/utils"),
  // wiseoldman.ts builds its client at import, before this file's consts exist.
  WOMClient: jest.fn(() => ({
    competitions: {
      getCompetitionDetails: (...args: unknown[]) =>
        mockGetCompetitionDetails(...args),
      createCompetition: (...args: unknown[]) => mockCreateCompetition(...args),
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

async function trackerWindowOf(bingoId: string) {
  const bingo = await db.query.bingos.findFirst({
    where: eq(bingos.id, bingoId),
    columns: { womStartsAt: true, womEndsAt: true },
  })
  return bingo && { startsAt: bingo.womStartsAt, endsAt: bingo.womEndsAt }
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
    })
    expect((await progressOf(fx.teamAId))?.currentValue).toBe(42)
    expect(await progressOf(fx.teamBId)).toBeUndefined()
    const stored = await db.query.teams.findMany({
      where: inArray(teams.id, [fx.teamAId, fx.teamBId]),
    })
    expect(stored.map((t) => t.trackerTeamName)).toEqual([null, null])
  })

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
