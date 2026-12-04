/**
 * @jest-environment node
 */
import { and, eq } from "drizzle-orm"

import { POST as autoSubmitTile } from "@/app/api/runelite/tiles/[tileId]/auto-submissions/route"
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
// Never touch the real uploads directory.
jest.mock("fs/promises", () => ({
  __esModule: true,
  default: {
    access: jest.fn(async () => undefined),
    mkdir: jest.fn(async () => undefined),
    writeFile: jest.fn(async () => undefined),
  },
}))

const WHIP = 4151

interface AutoSubmitBody {
  submissionId?: string
  autoApproved?: boolean
  autoMatchReason?: string | null
  matchedGoalId?: string | null
  duplicate?: boolean
  error?: string
}

describe("auto-submission approval gating and idempotency", () => {
  let fx: BattleshipFixture
  let key: string
  let goalId: string
  let tileId: string

  beforeEach(async () => {
    resetRateLimits()
    fx = await createBattleshipFixture({ bingoType: "standard" })
    await db
      .update(bingos)
      .set({ visible: true })
      .where(eq(bingos.id, fx.bingoId))
    tileId = fx.tileIds[0]!
    const [goal] = await db
      .insert(goals)
      .values({ tileId, description: "Whip", targetValue: 2, goalType: "item" })
      .returning({ id: goals.id })
    goalId = goal!.id
    await db
      .insert(itemGoals)
      .values({
        goalId,
        itemId: WHIP,
        baseName: "Abyssal whip",
        imageUrl: "https://example.test/whip.png",
      })
    await setProfileRsn("Iron_Man")
    key = (await createApiKeyForUser(fx.memberAId, { name: "plugin" })).key
  })

  afterEach(async () => {
    await fx.cleanup()
  })

  async function setProfileRsn(rsn: string | null) {
    await db
      .update(users)
      .set({ runescapeName: rsn })
      .where(eq(users.id, fx.memberAId))
  }

  async function autoSubmit(metadata: Record<string, unknown>, apiKey = key) {
    const form = new FormData()
    form.set("image", new File([`png-${Math.random()}`], "drop.png", { type: "image/png" }))
    form.set("metadata", JSON.stringify(metadata))
    const response = await autoSubmitTile(
      new Request(
        `http://localhost/api/runelite/tiles/${tileId}/auto-submissions`,
        {
          method: "POST",
          body: form,
          headers: { Authorization: `Bearer ${apiKey}` },
        }
      ),
      { params: Promise.resolve({ tileId }) }
    )
    return {
      status: response.status,
      body: (await response.json()) as AutoSubmitBody,
    }
  }

  async function submissionRows() {
    return db
      .select()
      .from(submissions)
      .innerJoin(
        teamTileSubmissions,
        eq(submissions.teamTileSubmissionId, teamTileSubmissions.id)
      )
      .where(
        and(
          eq(teamTileSubmissions.tileId, tileId),
          eq(submissions.submittedBy, fx.memberAId)
        )
      )
      .then((rows) => rows.map((r) => r.submissions))
  }

  it("auto-approves a matched item when the plugin RSN is the profile RSN", async () => {
    const { status, body } = await autoSubmit({
      itemId: WHIP,
      accountName: "iron man",
    })

    expect(status).toBe(200)
    expect(body).toMatchObject({
      autoApproved: true,
      matchedGoalId: goalId,
      autoMatchReason: null,
    })
    const [row] = await submissionRows()
    expect(row).toMatchObject({ status: "approved", goalId })
  })

  it("keeps a matched item pending when the plugin RSN is another account", async () => {
    const { status, body } = await autoSubmit({
      itemId: WHIP,
      accountName: "Someone Else",
    })

    expect(status).toBe(200)
    expect(body).toMatchObject({
      autoApproved: false,
      matchedGoalId: goalId,
      autoMatchReason: "rsn_mismatch",
    })
    const [row] = await submissionRows()
    expect(row).toMatchObject({
      status: "pending",
      goalId,
      autoMatchReason: "rsn_mismatch",
      pluginAccountName: "Someone Else",
    })
  })

  it("keeps a matched item pending when the profile has no RSN", async () => {
    await setProfileRsn(null)

    const { body } = await autoSubmit({ itemId: WHIP, accountName: "Iron Man" })

    expect(body).toMatchObject({
      autoApproved: false,
      autoMatchReason: "no_profile_rsn",
    })
    expect((await submissionRows())[0]).toMatchObject({ status: "pending" })
  })

  it("keeps a matched item pending when the plugin sent no account name", async () => {
    const { body } = await autoSubmit({ itemId: WHIP })

    expect(body).toMatchObject({
      autoApproved: false,
      autoMatchReason: "no_plugin_rsn",
    })
  })

  it("stores the account hash the plugin sent", async () => {
    await autoSubmit({
      itemId: WHIP,
      accountName: "Iron Man",
      accountHash: "-4639452089917013551",
    })

    expect((await submissionRows())[0]!.pluginAccountHash).toBe(
      "-4639452089917013551"
    )
  })

  it("returns the existing submission when the same clientEventId is sent again", async () => {
    const first = await autoSubmit({
      itemId: WHIP,
      accountName: "Iron Man",
      clientEventId: "drop-123",
    })
    const second = await autoSubmit({
      itemId: WHIP,
      accountName: "Iron Man",
      clientEventId: "drop-123",
    })

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(second.body).toMatchObject({
      duplicate: true,
      submissionId: first.body.submissionId,
      autoApproved: true,
    })
    expect(await submissionRows()).toHaveLength(1)
  })

  it("creates separate submissions for different clientEventIds", async () => {
    await autoSubmit({ itemId: WHIP, accountName: "Iron Man", clientEventId: "a" })
    await autoSubmit({ itemId: WHIP, accountName: "Iron Man", clientEventId: "b" })

    expect(await submissionRows()).toHaveLength(2)
  })

  it("rejects a malformed clientEventId", async () => {
    const { status } = await autoSubmit({
      itemId: WHIP,
      clientEventId: "x".repeat(200),
    })

    expect(status).toBe(400)
    expect(await submissionRows()).toHaveLength(0)
  })
})
