/**
 * @jest-environment node
 *
 * The live team feed `/api/runelite/v1/stream` on real PostgreSQL: database
 * triggers NOTIFY on drops, completions and board changes; the stream sends
 * `feed` (drops and completions, `id` = feed cursor), `board` and `bye`
 * events, resumes from `Last-Event-ID` and only ever shows the caller's own
 * teams.
 */
import { eq } from "drizzle-orm"

import { GET as getStream } from "@/app/api/runelite/v1/stream/route"
import { GET as getMeta } from "@/app/api/runelite/v1/meta/route"
import { POST as autoSubmitTile } from "@/app/api/runelite/tiles/[tileId]/auto-submissions/route"
import { encodeFeedCursor } from "@/lib/runelite-feed"
import { createApiKeyForUser } from "@/server/api-keys"
import { db } from "@/server/db"
import { bingos, goals, itemGoals, tiles, users } from "@/server/db/schema"
import { resetRateLimits } from "@/server/rate-limit"
import {
  openRuneliteStreamCount,
  runeliteStreamConfig,
  stopRuneliteStreamHub,
} from "@/server/runelite-stream"
import {
  createBattleshipFixture,
  type BattleshipFixture,
} from "@/server/__tests__/helpers/battleship-fixture"
import { SseReader } from "@/app/api/__tests__/helpers/sse-reader"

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

jest.setTimeout(30_000)

const WHIP = 4151
const MAX_UUID = "ffffffff-ffff-ffff-ffff-ffffffffffff"
const DEFAULT_CONFIG = { ...runeliteStreamConfig }

let fx: BattleshipFixture
const keys: Record<string, string> = {}
let controllers: AbortController[] = []

beforeEach(async () => {
  resetRateLimits()
  Object.assign(runeliteStreamConfig, DEFAULT_CONFIG)
  fx = await createBattleshipFixture({ bingoType: "standard" })
  await db.update(bingos).set({ visible: true }).where(eq(bingos.id, fx.bingoId))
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
  controllers.forEach((c) => c.abort())
  controllers = []
  await stopRuneliteStreamHub()
  await fx.cleanup()
})

async function drop(who: "leaderA" | "memberB", tileIndex = 0) {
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
  return ((await response.json()) as { submissionId: string }).submissionId
}

async function open(who: string | null, headers: Record<string, string> = {}, query = "") {
  const controller = new AbortController()
  controllers.push(controller)
  const response = await getStream(
    new Request(`http://localhost/api/runelite/v1/stream${query}`, {
      headers: who ? { Authorization: `Bearer ${keys[who]}`, ...headers } : headers,
      signal: controller.signal,
    })
  )
  return response
}

async function openStream(who: string, headers: Record<string, string> = {}, query = "") {
  const response = await open(who, headers, query)
  expect(response.status).toBe(200)
  expect(response.headers.get("Content-Type")).toMatch(/text\/event-stream/)
  return new SseReader(response)
}

function minuteAgoCursor() {
  const t = new Date(Date.now() - 60_000).toISOString().replace("Z", "000Z")
  return encodeFeedCursor({ drops: { t, id: MAX_UUID }, completions: { t, id: MAX_UUID } })
}

describe("GET /api/runelite/v1/stream", () => {
  it("answers 401 without a credential", async () => {
    expect((await open(null)).status).toBe(401)
  })

  it("starts with a ready event that carries the cursor to resume from", async () => {
    const reader = await openStream("memberA")

    const ready = await reader.nextEvent()

    expect(ready).toMatchObject({ event: "ready" })
    expect(ready!.id).toEqual(expect.any(String))
    expect(ready!.data).toMatchObject({ resync: false })
  })

  it("pushes a teammate's drop and the completion it caused", async () => {
    const reader = await openStream("memberA")
    await reader.nextEvent()

    const submissionId = await drop("leaderA")

    // The completion also announces a board change.
    const events = []
    let feed = await reader.nextEvent(8000)
    while (feed && feed.event !== "feed") {
      events.push(feed)
      feed = await reader.nextEvent(8000)
    }
    expect(events).toContainEqual(
      expect.objectContaining({ event: "board", data: { bingoId: fx.bingoId } })
    )
    expect(feed).toMatchObject({ event: "feed" })
    const data = feed!.data as {
      drops: Array<{ id: string }>
      completions: Array<{ tileId: string }>
    }
    expect(data.drops.map((d) => d.id)).toEqual([submissionId])
    expect(data.completions.map((c) => c.tileId)).toEqual([fx.tileIds[0]])
    expect(feed!.id).toEqual(expect.any(String))
  })

  it("tells the team its board changed", async () => {
    const reader = await openStream("memberA")
    await reader.nextEvent()

    await db.update(tiles).set({ title: "Renamed" }).where(eq(tiles.id, fx.tileIds[3]!))

    expect(await reader.nextEvent(5000)).toMatchObject({
      event: "board",
      data: { bingoId: fx.bingoId },
    })
  })

  it("never shows another team's drops", async () => {
    const reader = await openStream("memberA")
    await reader.nextEvent()

    await drop("memberB", 1)
    const own = await drop("leaderA", 2)

    // Board events may come first; the only feed event holds the own team's drop.
    let feed = await reader.nextEvent(8000)
    while (feed && feed.event !== "feed") feed = await reader.nextEvent(8000)
    const data = feed!.data as { drops: Array<{ id: string }> }
    expect(data.drops.map((d) => d.id)).toEqual([own])
  })

  it("replays what was missed after Last-Event-ID", async () => {
    const missed = await drop("leaderA")
    // Rows show once they are a couple of seconds old.
    await new Promise((resolve) => setTimeout(resolve, 2500))

    const reader = await openStream("memberA", { "Last-Event-ID": minuteAgoCursor() })

    expect(await reader.nextEvent()).toMatchObject({ event: "ready" })
    const first = await reader.nextEvent()
    expect(first).toMatchObject({ event: "feed" })
    expect((first!.data as { drops: Array<{ id: string }> }).drops.map((d) => d.id)).toEqual([
      missed,
    ])
  })

  it("asks for a resync when the position is older than a day", async () => {
    const t = "2020-01-01T00:00:00.000000Z"
    const old = encodeFeedCursor({ drops: { t, id: MAX_UUID }, completions: { t, id: MAX_UUID } })

    const reader = await openStream("memberA", {}, `?since=${old}`)

    const first = await reader.nextEvent()
    expect(first).toMatchObject({ event: "ready", data: { resync: true } })
    expect(first!.id).not.toBe(old)
  })

  it("rejects a malformed position", async () => {
    expect((await open("memberA", { "Last-Event-ID": "garbage" })).status).toBe(400)
  })

  it("ends itself at the lifetime cap with bye", async () => {
    runeliteStreamConfig.maxLifetimeMs = 200
    runeliteStreamConfig.lifetimeJitterMs = 0
    const reader = await openStream("memberA")

    const frames = await reader.collect(2, 3000)

    expect(frames.map((f) => f.event)).toEqual(["ready", "bye"])
    expect(frames[1]!.data).toEqual({ reason: "cap" })
  })

  it("limits how many streams one user holds", async () => {
    const opened = []
    for (let i = 0; i < 3; i++) opened.push(await openStream("memberA"))
    const fourth = await open("memberA")
    expect(fourth.status).toBe(429)
    expect(openRuneliteStreamCount()).toBe(3)
  })
})

describe("GET /api/runelite/v1/meta", () => {
  it("advertises the live stream", async () => {
    expect((await getMeta().json()).features).toMatchObject({ stream: true })
  })
})
