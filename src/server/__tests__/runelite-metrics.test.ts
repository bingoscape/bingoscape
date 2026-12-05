/**
 * @jest-environment node
 *
 * The RuneLite connection metrics (super admin report): linking, connected
 * participants, account/RSN matching, auto vs manual approvals and reversals,
 * duplicate screenshots and requests per user per hour. Scoped to one event,
 * so other test files writing at the same time do not change the numbers.
 */
import { eq } from "drizzle-orm"

import { POST as autoSubmitTile } from "@/app/api/runelite/tiles/[tileId]/auto-submissions/route"
import { POST as postCode } from "@/app/api/runelite/v1/device/code/route"
import { POST as postToken } from "@/app/api/runelite/v1/device/token/route"
import { approveDeviceLink } from "@/app/actions/runelite-link"
import { createApiKeyForUser } from "@/server/api-keys"
import { getServerAuthSession } from "@/server/auth"
import { db } from "@/server/db"
import {
  bingos,
  goals,
  itemGoals,
  submissions,
  users,
} from "@/server/db/schema"
import { resetRateLimits } from "@/server/rate-limit"
import {
  getRuneliteMetrics,
  type RuneliteMetrics,
} from "@/server/runelite-metrics"
import {
  createBattleshipFixture,
  type BattleshipFixture,
} from "@/server/__tests__/helpers/battleship-fixture"

jest.mock("@/server/auth", () => ({ getServerAuthSession: jest.fn() }))
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }))
jest.mock("@/lib/logger", () => ({
  logger: {
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  },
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

const session = getServerAuthSession as jest.Mock
const WHIP = 4151
const HOUR_MS = 60 * 60 * 1000

let fx: BattleshipFixture
let tileId: string
let metrics: RuneliteMetrics

function json(path: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function linkDevice(userId: string, rsn: string, accountHash: string) {
  const started = await (
    await postCode(
      json("/api/runelite/v1/device/code", {
        deviceName: "PC",
        rsn,
        accountHash,
      })
    )
  ).json()
  session.mockResolvedValue({ user: { id: userId } })
  await approveDeviceLink({ userCode: started.userCode })
  const tokens = await (
    await postToken(
      json("/api/runelite/v1/device/token", { deviceCode: started.deviceCode })
    )
  ).json()
  return tokens.accessToken as string
}

async function autoSubmit(
  credential: string,
  image: string,
  metadata: Record<string, unknown>,
  headers: Record<string, string> = {}
) {
  const form = new FormData()
  form.set("image", new File([image], "drop.png", { type: "image/png" }))
  form.set("metadata", JSON.stringify({ itemId: WHIP, ...metadata }))
  const response = await autoSubmitTile(
    new Request(
      `http://localhost/api/runelite/tiles/${tileId}/auto-submissions`,
      {
        method: "POST",
        body: form,
        headers: { Authorization: `Bearer ${credential}`, ...headers },
      }
    ),
    { params: Promise.resolve({ tileId }) }
  )
  expect(response.status).toBe(200)
  return (await response.json()) as { submissionId: string }
}

beforeAll(async () => {
  resetRateLimits()
  fx = await createBattleshipFixture({ bingoType: "standard" })
  await db
    .update(bingos)
    .set({ visible: true })
    .where(eq(bingos.id, fx.bingoId))
  tileId = fx.tileIds[0]!
  const [goal] = await db
    .insert(goals)
    .values({ tileId, description: "Whip", targetValue: 5, goalType: "item" })
    .returning({ id: goals.id })
  await db.insert(itemGoals).values({
    goalId: goal!.id,
    itemId: WHIP,
    baseName: "Abyssal whip",
    imageUrl: "https://example.test/whip.png",
  })
  await db
    .update(users)
    .set({ runescapeName: "Main Acc" })
    .where(eq(users.id, fx.memberAId))
  await db
    .update(users)
    .set({ runescapeName: "Lead A" })
    .where(eq(users.id, fx.leaderAId))

  // memberA links a device; leaderA keeps a legacy API key.
  const token = await linkDevice(fx.memberAId, "Main Acc", "111")
  const legacy = (await createApiKeyForUser(fx.leaderAId, { name: "old" })).key
  const plugin = { "X-BingoScape-Plugin": "1.4.0" }

  const linkedDrop = await autoSubmit(
    token,
    "metrics-png-1",
    { accountName: "Main Acc", accountHash: "111" },
    plugin
  )
  // Same screenshot again: a duplicate, left for review.
  await autoSubmit(
    token,
    "metrics-png-1",
    { accountName: "Main Acc", accountHash: "111" },
    plugin
  )
  // Legacy key, RSN matches (separators and case differ): auto-approved.
  await autoSubmit(legacy, "metrics-png-2", {
    accountName: "lead_a",
    accountHash: "222",
  })
  // Legacy key, another RSN: left for review, then approved by the manager.
  const mismatch = await autoSubmit(legacy, "metrics-png-3", {
    accountName: "Someone",
    accountHash: "333",
  })

  // A reviewer takes the first auto-approval back.
  await db
    .update(submissions)
    .set({ status: "needs_review", reviewedBy: fx.managerId })
    .where(eq(submissions.id, linkedDrop.submissionId))
  await db
    .update(submissions)
    .set({
      status: "approved",
      reviewedBy: fx.managerId,
      reviewedAt: new Date(),
    })
    .where(eq(submissions.id, mismatch.submissionId))

  const now = Date.now()
  metrics = await getRuneliteMetrics({
    since: new Date(now - HOUR_MS),
    until: new Date(now + HOUR_MS),
    eventId: fx.eventId,
  })
})

afterAll(async () => {
  await fx.cleanup()
})

describe("getRuneliteMetrics", () => {
  it("measures device links and the time from code to approval", () => {
    expect(metrics.linking).toMatchObject({ started: 1, linked: 1, denied: 0 })
    expect(metrics.linking.medianSecondsToLink).toBeGreaterThanOrEqual(0)
  })

  it("counts participants with a linked device, a legacy key only, or nothing", () => {
    expect(metrics.participants).toEqual({
      total: 6,
      linkedDevice: 1,
      legacyKeyOnly: 1,
      notConnected: 4,
    })
  })

  it("measures how often the game account and the RSN match the submitter", () => {
    expect(metrics.accounts).toEqual({
      autoSubmissions: 4,
      withAccountHash: 4,
      linkStatus: { linked: 2, unlinked: 2 },
      withBothRsns: 4,
      rsnMatches: 3,
    })
  })

  it("separates auto and manual approvals and counts reversed auto-approvals", () => {
    expect(metrics.approvals).toEqual({
      autoApproved: 2,
      autoReversed: 1,
      manualApproved: 1,
      reviewReasons: { duplicate_image: 1, rsn_mismatch: 1 },
    })
  })

  it("counts duplicate screenshots", () => {
    expect(metrics.duplicates).toEqual({ submissions: 4, duplicates: 1 })
  })

  it("counts RuneLite requests per credential kind and plugin version", () => {
    expect(metrics.requests.total).toBe(4)
    expect(metrics.requests.byCredential).toEqual({ device: 2, api_key: 2 })
    expect(metrics.requests.byPluginVersion).toEqual(
      expect.arrayContaining([
        { version: "1.4.0", requests: 2 },
        { version: null, requests: 2 },
      ])
    )
    // 1 when the requests straddle an hour boundary.
    expect(metrics.requests.maxPerUserHour).toBeGreaterThanOrEqual(1)
    expect(metrics.requests.maxPerUserHour).toBeLessThanOrEqual(2)
  })
})
