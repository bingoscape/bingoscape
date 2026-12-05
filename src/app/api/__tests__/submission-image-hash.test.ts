/**
 * @jest-environment node
 *
 * Image content hashes: every submitted screenshot gets a SHA-256 of its
 * bytes, and a screenshot already used by another submission of the same
 * event is flagged (and never auto-approved).
 */
import { createHash } from "crypto"
import { eq } from "drizzle-orm"

import { POST as autoSubmitTile } from "@/app/api/runelite/tiles/[tileId]/auto-submissions/route"
import { POST as submitTile } from "@/app/api/runelite/tiles/[tileId]/submissions/route"
import { submitImage } from "@/app/actions/bingo"
import { createApiKeyForUser } from "@/server/api-keys"
import { getServerAuthSession } from "@/server/auth"
import { db } from "@/server/db"
import {
  bingos,
  goals,
  images,
  itemGoals,
  submissions,
  users,
} from "@/server/db/schema"
import { resetRateLimits } from "@/server/rate-limit"
import {
  createBattleshipFixture,
  type BattleshipFixture,
} from "@/server/__tests__/helpers/battleship-fixture"

jest.mock("@/server/auth", () => ({ getServerAuthSession: jest.fn() }))
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }))
jest.mock("@/server/notifications", () => ({ createNotification: jest.fn() }))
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
    unlink: jest.fn(async () => undefined),
  },
}))

const session = getServerAuthSession as jest.Mock
const WHIP = 4151

let fx: BattleshipFixture
let key: string

async function makeFixture() {
  const f = await createBattleshipFixture({ bingoType: "standard" })
  await db.update(bingos).set({ visible: true }).where(eq(bingos.id, f.bingoId))
  for (const tileId of f.tileIds.slice(0, 2)) {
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
  }
  for (const id of [f.memberAId, f.memberBId]) {
    await db.update(users).set({ runescapeName: "Same Acc" }).where(eq(users.id, id))
  }
  return f
}

beforeEach(async () => {
  resetRateLimits()
  fx = await makeFixture()
  key = (await createApiKeyForUser(fx.memberAId, { name: "plugin" })).key
})

afterEach(async () => {
  await fx.cleanup()
})

async function autoSubmit(
  bytes: string,
  options: { tileId?: string; apiKey?: string; clientEventId?: string } = {}
) {
  const tileId = options.tileId ?? fx.tileIds[0]!
  const form = new FormData()
  form.set("image", new File([bytes], "drop.png", { type: "image/png" }))
  form.set(
    "metadata",
    JSON.stringify({
      itemId: WHIP,
      accountName: "Same Acc",
      ...(options.clientEventId ? { clientEventId: options.clientEventId } : {}),
    })
  )
  const response = await autoSubmitTile(
    new Request(`http://localhost/api/runelite/tiles/${tileId}/auto-submissions`, {
      method: "POST",
      body: form,
      headers: { Authorization: `Bearer ${options.apiKey ?? key}` },
    }),
    { params: Promise.resolve({ tileId }) }
  )
  expect(response.status).toBe(200)
  return (await response.json()) as {
    submissionId: string
    autoApproved: boolean
    autoMatchReason: string | null
    duplicateImageOf: string | null
  }
}

async function stored(submissionId: string) {
  const [row] = await db
    .select({ submission: submissions, image: images })
    .from(submissions)
    .innerJoin(images, eq(images.id, submissions.imageId))
    .where(eq(submissions.id, submissionId))
  return row!
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")

describe("image content hashes", () => {
  it("stores the SHA-256 of the screenshot", async () => {
    const result = await autoSubmit("screenshot-1")

    expect((await stored(result.submissionId)).image.contentHash).toBe(
      sha256("screenshot-1")
    )
  })

  it("flags a screenshot already submitted in the event and keeps it for review", async () => {
    const first = await autoSubmit("screenshot-1")
    const second = await autoSubmit("screenshot-1", { tileId: fx.tileIds[1]! })

    expect(first.autoApproved).toBe(true)
    expect(second).toMatchObject({
      autoApproved: false,
      autoMatchReason: "duplicate_image",
      duplicateImageOf: first.submissionId,
    })
    expect((await stored(second.submissionId)).submission.duplicateOfSubmissionId).toBe(
      first.submissionId
    )
  })

  it("flags a teammate or opponent reusing the screenshot too", async () => {
    const first = await autoSubmit("screenshot-1")
    const otherKey = (await createApiKeyForUser(fx.memberBId, { name: "p" })).key

    const second = await autoSubmit("screenshot-1", { apiKey: otherKey })

    expect(second.duplicateImageOf).toBe(first.submissionId)
  })

  it("does not flag the same screenshot in another event", async () => {
    await autoSubmit("screenshot-1")
    const other = await makeFixture()
    try {
      const otherKey = (await createApiKeyForUser(other.memberAId, { name: "p" })).key
      const result = await autoSubmit("screenshot-1", {
        tileId: other.tileIds[0]!,
        apiKey: otherKey,
      })
      expect(result).toMatchObject({ autoApproved: true, duplicateImageOf: null })
    } finally {
      await other.cleanup()
    }
  })

  it("flags a manual RuneLite submission of a used screenshot", async () => {
    const first = await autoSubmit("screenshot-1")
    const tileId = fx.tileIds[1]!
    const form = new FormData()
    form.set("image", new File(["screenshot-1"], "drop.png", { type: "image/png" }))
    const response = await submitTile(
      new Request(`http://localhost/api/runelite/tiles/${tileId}/submissions`, {
        method: "POST",
        body: form,
        headers: { Authorization: `Bearer ${key}` },
      }),
      { params: Promise.resolve({ tileId }) }
    )
    expect(response.status).toBe(200)

    const [row] = await db
      .select({ duplicateOf: submissions.duplicateOfSubmissionId })
      .from(submissions)
      .where(eq(submissions.duplicateOfSubmissionId, first.submissionId))
    expect(row).toBeDefined()
  })

  it("flags a screenshot uploaded on the website that was already used", async () => {
    const first = await autoSubmit("screenshot-1")
    session.mockResolvedValue({ user: { id: fx.memberAId } })
    const form = new FormData()
    form.set("tileId", fx.tileIds[1]!)
    form.set("teamId", fx.teamAId)
    form.set("image", new File(["screenshot-1"], "drop.png", { type: "image/png" }))

    const result = await submitImage(form)

    expect(result).toMatchObject({ success: true })
    const flagged = await db
      .select({ id: submissions.id })
      .from(submissions)
      .where(eq(submissions.duplicateOfSubmissionId, first.submissionId))
    expect(flagged).toHaveLength(1)
  })
})
