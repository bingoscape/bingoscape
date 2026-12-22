/**
 * @jest-environment node
 */
import { GET } from "@/app/api/cron/tracker-sync/route"
import { db } from "@/server/db"
import { bingos, goals, metricGoals, tiles } from "@/server/db/schema"
import { runTrackerRefresh, runTrackerSync } from "@/server/tracker-sync"
import { womPausedUntil } from "@/server/wom-budget"
import {
  createBattleshipFixture,
  type BattleshipFixture,
} from "@/server/__tests__/helpers/battleship-fixture"

jest.mock("@/server/tracker-sync", () => ({
  ...jest.requireActual("@/server/tracker-sync"),
  runTrackerSync: jest.fn(),
  runTrackerRefresh: jest.fn(),
}))
jest.mock("@/server/wom-budget", () => ({
  ...jest.requireActual("@/server/wom-budget"),
  womPausedUntil: jest.fn(),
}))
jest.mock("@/lib/logger", () => ({
  logger: {
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  },
}))

const sync = runTrackerSync as jest.Mock
const refresh = runTrackerRefresh as jest.Mock
const paused = womPausedUntil as jest.Mock

const SECRET = "test-cron-secret"
const MIN = 60_000
const HOUR = 60 * MIN
const ago = (ms: number) => new Date(Date.now() - ms)
const ahead = (ms: number) => new Date(Date.now() + ms)

function cronRequest(auth = `Bearer ${SECRET}`) {
  return new Request("http://localhost/api/cron/tracker-sync", {
    headers: { authorization: auth },
  })
}

describe("GET /api/cron/tracker-sync", () => {
  let fx: BattleshipFixture

  beforeEach(async () => {
    process.env.CRON_SECRET = SECRET
    sync.mockReset().mockResolvedValue({ success: true })
    refresh.mockReset().mockResolvedValue({ success: true, count: 3 })
    paused.mockReset().mockReturnValue(null)
    fx = await createBattleshipFixture({ bingoType: "standard" })
  })

  /** A Board in the fixture's event with a linked Tracker and, unless `goal` is "generic", a metric goal. */
  async function addBoard(
    values: Partial<typeof bingos.$inferInsert> = {},
    goal: "metric" | "generic" = "metric"
  ) {
    const [bingo] = await db
      .insert(bingos)
      .values({
        eventId: fx.eventId,
        title: "Tracked",
        rows: 1,
        columns: 1,
        codephrase: "codephrase",
        bingoType: "standard",
        womCompetitionId: 1000,
        ...values,
      })
      .returning({ id: bingos.id })
    const [tile] = await db
      .insert(tiles)
      .values({
        bingoId: bingo!.id,
        title: "Tile",
        description: "Tile",
        weight: 1,
        index: 0,
      })
      .returning({ id: tiles.id })
    const [g] = await db
      .insert(goals)
      .values({
        tileId: tile!.id,
        description: "Farm",
        targetValue: 1000,
        goalType: goal,
      })
      .returning({ id: goals.id })
    if (goal === "metric") {
      await db
        .insert(metricGoals)
        .values({ goalId: g!.id, metricName: "farming" })
    }
    return bingo!.id
  }

  /** Board ids `runTrackerSync` was called with, in order, among `mine` (other suites share the database). */
  function syncedAmong(mine: string[]) {
    return sync.mock.calls
      .map(([id]) => id as string)
      .filter((id) => mine.includes(id))
  }

  afterEach(async () => {
    await fx.cleanup()
    delete process.env.CRON_SECRET
  })

  it("rejects a wrong secret and fails closed without CRON_SECRET", async () => {
    expect((await GET(cronRequest("Bearer nope"))).status).toBe(401)
    delete process.env.CRON_SECRET
    expect((await GET(cronRequest("Bearer undefined"))).status).toBe(401)
    expect(sync).not.toHaveBeenCalled()
  })

  it("skips the run and calls nothing while WOM is paused", async () => {
    paused.mockReturnValue(new Date(Date.now() + 60_000))

    const res = await GET(cronRequest())

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      success: true,
      paused: true,
      synced: 0,
      refreshed: 0,
      failed: 0,
    })
    expect(sync).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
  })

  it("syncs only Boards that are linked, switched on, have a metric goal, are in their window and not synced in the last 15 minutes", async () => {
    const eligible = [
      await addBoard(),
      await addBoard({ womStartsAt: ago(HOUR), womEndsAt: ahead(HOUR) }),
      await addBoard({
        womStartsAt: ago(48 * HOUR),
        womEndsAt: ago(12 * HOUR),
      }),
      await addBoard({ trackerLastSyncedAt: ago(20 * MIN) }),
    ]
    const notEligible = [
      await addBoard({ womCompetitionId: null }),
      await addBoard({ trackerAutoSync: false }),
      await addBoard({}, "generic"),
      await addBoard({ womStartsAt: ahead(HOUR), womEndsAt: ahead(48 * HOUR) }),
      await addBoard({
        womStartsAt: ago(72 * HOUR),
        womEndsAt: ago(25 * HOUR),
      }),
      await addBoard({ trackerLastSyncedAt: ago(5 * MIN) }),
    ]

    const res = await GET(cronRequest())

    expect(res.status).toBe(200)
    expect(syncedAmong([...eligible, ...notEligible]).sort()).toEqual(
      [...eligible].sort()
    )
    expect(sync).toHaveBeenCalledWith(eligible[0], "scheduled")
  })

  it("syncs at most 10 Boards per run, stalest first", async () => {
    // Index 0 never synced, then 1 h, 2 h, … ago: stalest is 0, then 10, 9, …
    const boards: string[] = []
    for (let i = 0; i < 12; i++) {
      boards.push(
        await addBoard({ trackerLastSyncedAt: i === 0 ? null : ago(i * HOUR) })
      )
    }
    const stalestFirst = [boards[0]!, ...boards.slice(1).reverse()]

    await GET(cronRequest())

    expect(sync.mock.calls.length).toBeLessThanOrEqual(10)
    const mine = syncedAmong(boards)
    expect(mine.length).toBeGreaterThanOrEqual(8)
    expect(mine).toEqual(stalestFirst.slice(0, mine.length))
  })

  it("refreshes players first when the Board has a verification code and is due", async () => {
    const due = await addBoard({ womVerificationCode: "111-111-111" })
    const fresh = await addBoard({
      womVerificationCode: "222-222-222",
      trackerLastRefreshedAt: ago(HOUR),
    })
    const noCode = await addBoard()

    const res = await GET(cronRequest())

    const refreshed = refresh.mock.calls.map(([id]) => id as string)
    expect(refreshed).toContain(due)
    expect(refreshed).not.toContain(fresh)
    expect(refreshed).not.toContain(noCode)
    expect(syncedAmong([due, fresh, noCode]).sort()).toEqual(
      [due, fresh, noCode].sort()
    )
    expect(
      refresh.mock.invocationCallOrder[refreshed.indexOf(due)]
    ).toBeLessThan(
      sync.mock.invocationCallOrder[
        sync.mock.calls.findIndex(([id]) => id === due)
      ]!
    )
    expect((await res.json()).refreshed).toBeGreaterThanOrEqual(1)
  })

  it("stops the run on the first rate-limit failure and leaves the rest for later", async () => {
    const boards = [await addBoard(), await addBoard(), await addBoard()]
    // The 429 pauses the budget: from then on womPausedUntil() is set.
    sync.mockImplementationOnce(async () => {
      paused.mockReturnValue(new Date(Date.now() + 60_000))
      return {
        success: false,
        error: "Wise Old Man rate limit reached. Please try again later.",
        retryable: true,
      }
    })

    const res = await GET(cronRequest())

    expect(sync).toHaveBeenCalledTimes(1)
    const body = await res.json()
    expect(body).toMatchObject({ paused: true, synced: 0, failed: 1 })
    expect(body.skipped).toBeGreaterThanOrEqual(boards.length - 1)
  })

  it("logs a failed Board and goes on with the next one", async () => {
    const boards = [await addBoard(), await addBoard()]
    sync.mockResolvedValueOnce({
      success: false,
      error: "Failed to fetch competition data from WiseOldMan.",
      retryable: true,
    })

    const res = await GET(cronRequest())

    expect(res.status).toBe(200)
    expect(syncedAmong(boards)).toHaveLength(2)
    expect(await res.json()).toMatchObject({ success: true, failed: 1 })
  })

  it("answers 500 when every attempted Tracker Sync failed, so Coolify alerts", async () => {
    await addBoard()
    sync.mockResolvedValue({
      success: false,
      error: "Failed to fetch competition data from WiseOldMan.",
      retryable: true,
    })

    const res = await GET(cronRequest())

    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ success: false, synced: 0 })
  })
})
