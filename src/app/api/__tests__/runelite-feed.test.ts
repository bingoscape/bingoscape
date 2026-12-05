/**
 * @jest-environment node
 *
 * The unified team feed `/api/runelite/v1/feed`: teammates' drops and the
 * team's tile completions in one poll, with one cursor.
 */
import { eq, inArray, sql } from "drizzle-orm"

import { GET as getFeed } from "@/app/api/runelite/v1/feed/route"
import { GET as getMeta } from "@/app/api/runelite/v1/meta/route"
import { POST as autoSubmitTile } from "@/app/api/runelite/tiles/[tileId]/auto-submissions/route"
import { encodeFeedCursor } from "@/lib/runelite-feed"
import { createApiKeyForUser } from "@/server/api-keys"
import { db } from "@/server/db"
import {
  bingos,
  goals,
  itemGoals,
  submissions,
  teamTileSubmissions,
  users,
} from "@/server/db/schema"
import { resetRateLimits } from "@/server/rate-limit"
import {
  createBattleshipFixture,
  type BattleshipFixture,
} from "@/server/__tests__/helpers/battleship-fixture"

jest.mock("@/server/auth", () => ({ getServerAuthSession: jest.fn() }))
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }))
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}))
jest.mock("@/lib/discord-webhook", () => ({
  sendDiscordWebhook: jest.fn(),
  createSubmissionEmbed: jest.fn(),
}))
jest.mock("fs/promises", () => ({
  __esModule: true,
  default: {
    access: jest.fn(async () => undefined),
    mkdir: jest.fn(async () => undefined),
    writeFile: jest.fn(async () => undefined),
  },
}))

const WHIP = 4151
const MAX_UUID = "ffffffff-ffff-ffff-ffff-ffffffffffff"

let fx: BattleshipFixture
const keys: Record<string, string> = {}

beforeEach(async () => {
  resetRateLimits()
  fx = await createBattleshipFixture({ bingoType: "standard" })
  await db.update(bingos).set({ visible: true }).where(eq(bingos.id, fx.bingoId))
  // Feeds hide battleship boards before the start only; this one is standard.
  for (const [name, id] of [
    ["leaderA", fx.leaderAId],
    ["memberA", fx.memberAId],
    ["memberB", fx.memberBId],
  ] as const) {
    await db.update(users).set({ runescapeName: name }).where(eq(users.id, id))
    keys[name] = (await createApiKeyForUser(id, { name: "plugin" })).key
  }
  const [goal] = await db
    .insert(goals)
    .values({ tileId: fx.tileIds[0]!, description: "Whip", targetValue: 1, goalType: "item" })
    .returning({ id: goals.id })
  await db.insert(itemGoals).values({
    goalId: goal!.id,
    itemId: WHIP,
    baseName: "Abyssal whip",
    imageUrl: "https://example.test/whip.png",
  })
})

afterEach(async () => {
  await fx.cleanup()
})

/** A drop of `who`, 10 s ago; on tile 0 it completes the tile (the goal needs one whip). */
async function drop(who: "leaderA" | "memberA" | "memberB", tileIndex = 0) {
  const tileId = fx.tileIds[tileIndex]!
  const form = new FormData()
  form.set("image", new File([`png-${Math.random()}`], "drop.png", { type: "image/png" }))
  form.set("metadata", JSON.stringify({ itemId: WHIP, accountName: who }))
  const response = await autoSubmitTile(
    new Request(`http://localhost/api/runelite/tiles/${tileId}/auto-submissions`, {
      method: "POST",
      body: form,
      headers: { Authorization: `Bearer ${keys[who]}` },
    }),
    { params: Promise.resolve({ tileId }) }
  )
  expect(response.status).toBe(200)
  const { submissionId } = (await response.json()) as { submissionId: string }
  // The feed only shows rows older than a couple of seconds.
  await db
    .update(submissions)
    .set({ createdAt: sql`now() - interval '10 seconds'` })
    .where(eq(submissions.id, submissionId))
  await db
    .update(teamTileSubmissions)
    .set({ completedAt: sql`now() - interval '10 seconds'` })
    .where(inArray(teamTileSubmissions.tileId, [tileId]))
  return submissionId
}

function minuteAgoCursor() {
  const t = new Date(Date.now() - 60_000).toISOString().replace("Z", "000Z")
  return encodeFeedCursor({ drops: { t, id: MAX_UUID }, completions: { t, id: MAX_UUID } })
}

interface FeedBody {
  cursor: string
  hasMore: boolean
  resync: boolean
  pollIntervalMs: number
  drops: Array<{ id: string; player: { runescapeName: string | null } }>
  completions: Array<{ tileId: string; teamName: string }>
}

async function feed(who: string, query: Record<string, string> = {}) {
  const url = new URL("http://localhost/api/runelite/v1/feed")
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v)
  const response = await getFeed(
    new Request(url, { headers: { Authorization: `Bearer ${keys[who]}` } })
  )
  return { status: response.status, body: (await response.json()) as FeedBody }
}

describe("GET /api/runelite/v1/feed", () => {
  it("hands out a cursor and no backlog on the first poll", async () => {
    await drop("leaderA")

    const { status, body } = await feed("memberA")

    expect(status).toBe(200)
    expect(body).toMatchObject({ drops: [], completions: [], resync: false, hasMore: false })
    expect(body.cursor).toEqual(expect.any(String))
    expect(body.pollIntervalMs).toBeGreaterThan(0)
  })

  it("returns teammates' drops and the team's completions after the cursor, once", async () => {
    const submissionId = await drop("leaderA")

    const first = await feed("memberA", { since: minuteAgoCursor() })

    expect(first.body.drops.map((d) => d.id)).toEqual([submissionId])
    expect(first.body.drops[0]!.player.runescapeName).toBe("leaderA")
    expect(first.body.completions).toEqual([
      expect.objectContaining({ tileId: fx.tileIds[0], teamName: "Team A" }),
    ])

    const again = await feed("memberA", { since: first.body.cursor })
    expect(again.body.drops).toEqual([])
    expect(again.body.completions).toEqual([])
  })

  it("does not show the caller's own drops but does show their completions", async () => {
    await drop("memberA")

    const { body } = await feed("memberA", { since: minuteAgoCursor() })

    expect(body.drops).toEqual([])
    expect(body.completions).toHaveLength(1)
  })

  it("does not show another team's drops or completions", async () => {
    await drop("leaderA")

    const { body } = await feed("memberB", { since: minuteAgoCursor() })

    expect(body.drops).toEqual([])
    expect(body.completions).toEqual([])
  })

  it("pages with limit and says there is more", async () => {
    await drop("leaderA")
    await drop("leaderA", 1)

    const page = await feed("memberA", { since: minuteAgoCursor(), limit: "1" })
    expect(page.body.drops).toHaveLength(1)
    expect(page.body.hasMore).toBe(true)

    const next = await feed("memberA", { since: page.body.cursor, limit: "1" })
    expect(next.body.drops).toHaveLength(1)
    expect(next.body.drops[0]!.id).not.toBe(page.body.drops[0]!.id)
  })

  it("rejects a malformed cursor", async () => {
    expect((await feed("memberA", { since: "nope" })).status).toBe(400)
  })

  it("asks the plugin to resync from a cursor older than a day", async () => {
    const t = "2020-01-01T00:00:00.000000Z"
    const old = encodeFeedCursor({ drops: { t, id: MAX_UUID }, completions: { t, id: MAX_UUID } })

    const { body } = await feed("memberA", { since: old })

    expect(body.resync).toBe(true)
    expect(body.cursor).not.toBe(old)
  })

  it("requires a key", async () => {
    const response = await getFeed(new Request("http://localhost/api/runelite/v1/feed"))
    expect(response.status).toBe(401)
  })
})

describe("GET /api/runelite/v1/meta", () => {
  it("advertises the unified feed", async () => {
    const body = await getMeta().json()

    expect(body.features).toMatchObject({ feed: true })
  })
})
