/**
 * @jest-environment node
 *
 * Game accounts (`plugin_accounts`): which RuneLite account hashes belong to
 * which user, how they get linked (approving a device link, submitting from a
 * linked device), how RSN changes are followed, and how auto-approval of
 * goal-matched auto-submissions is gated on them.
 */
import { eq } from "drizzle-orm"

import { POST as autoSubmitTile } from "@/app/api/runelite/tiles/[tileId]/auto-submissions/route"
import { POST as postCode } from "@/app/api/runelite/v1/device/code/route"
import { POST as postToken } from "@/app/api/runelite/v1/device/token/route"
import {
  approveDeviceLink,
  linkGameAccount,
  unlinkGameAccount,
} from "@/app/actions/runelite-link"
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
import { listPluginAccountsForUser } from "@/server/plugin-accounts"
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

const session = getServerAuthSession as jest.Mock
const WHIP = 4151
const MAIN_HASH = "1234567890123"
const ALT_HASH = "-998877665544"

let fx: BattleshipFixture
let tileId: string
let imageCounter = 0

beforeEach(async () => {
  resetRateLimits()
  fx = await createBattleshipFixture({ bingoType: "standard" })
  await db.update(bingos).set({ visible: true }).where(eq(bingos.id, fx.bingoId))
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
})

afterEach(async () => {
  await fx.cleanup()
})

async function setProfileRsn(userId: string, rsn: string | null) {
  await db.update(users).set({ runescapeName: rsn }).where(eq(users.id, userId))
}

function json(path: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

/** Links a plugin reporting `rsn`/`accountHash` to `userId`; the access token. */
async function linkDevice(
  userId: string,
  report: { rsn?: string; accountHash?: string } = {}
): Promise<string> {
  const started = await (
    await postCode(json("/api/runelite/v1/device/code", { deviceName: "PC", ...report }))
  ).json()
  session.mockResolvedValue({ user: { id: userId } })
  const approved = await approveDeviceLink({ userCode: started.userCode })
  expect(approved).toEqual({ success: true })
  const tokens = await (
    await postToken(json("/api/runelite/v1/device/token", { deviceCode: started.deviceCode }))
  ).json()
  return tokens.accessToken as string
}

async function autoSubmit(credential: string, metadata: Record<string, unknown>) {
  const form = new FormData()
  // Distinct bytes, so no submission is a duplicate image of another.
  form.set("image", new File([`png-${++imageCounter}`], "drop.png", { type: "image/png" }))
  form.set("metadata", JSON.stringify({ itemId: WHIP, ...metadata }))
  const response = await autoSubmitTile(
    new Request(`http://localhost/api/runelite/tiles/${tileId}/auto-submissions`, {
      method: "POST",
      body: form,
      headers: { Authorization: `Bearer ${credential}` },
    }),
    { params: Promise.resolve({ tileId }) }
  )
  const body = await response.json()
  expect(response.status).toBe(200)
  return body as {
    submissionId: string
    autoApproved: boolean
    autoMatchReason: string | null
  }
}

async function storedSubmission(id: string) {
  const [row] = await db.select().from(submissions).where(eq(submissions.id, id))
  return row!
}

describe("linking game accounts", () => {
  it("links the account the plugin reported when the user approves the device", async () => {
    await linkDevice(fx.memberAId, { rsn: "Main Acc", accountHash: MAIN_HASH })

    expect(await listPluginAccountsForUser(fx.memberAId)).toEqual([
      expect.objectContaining({
        accountHash: MAIN_HASH,
        lastRsn: "Main Acc",
        linked: true,
      }),
    ])
  })

  it("leaves a never-seen account whose name is not the profile RSN for review", async () => {
    await setProfileRsn(fx.memberAId, "Main Acc")
    const token = await linkDevice(fx.memberAId, { rsn: "Main Acc", accountHash: MAIN_HASH })

    const result = await autoSubmit(token, { accountName: "Alt Acc", accountHash: ALT_HASH })

    expect(result).toMatchObject({ autoApproved: false, autoMatchReason: "account_not_linked" })
    expect((await storedSubmission(result.submissionId)).status).toBe("pending")
    expect(await listPluginAccountsForUser(fx.memberAId)).toContainEqual(
      expect.objectContaining({ accountHash: ALT_HASH, lastRsn: "Alt Acc", linked: false })
    )
  })

  it("links a never-seen account whose name is the profile RSN, and approves its drop", async () => {
    await setProfileRsn(fx.memberAId, "Main Acc")
    const token = await linkDevice(fx.memberAId)

    // Separators and case differ: still the same name.
    const result = await autoSubmit(token, { accountName: "main_acc", accountHash: MAIN_HASH })

    expect(result).toMatchObject({ autoApproved: true, autoMatchReason: null })
    expect(await listPluginAccountsForUser(fx.memberAId)).toEqual([
      expect.objectContaining({ accountHash: MAIN_HASH, linked: true }),
    ])
    expect((await storedSubmission(result.submissionId)).accountLinkStatus).toBe("linked")
  })

  it("only records (does not link) an account seen through a legacy API key", async () => {
    await setProfileRsn(fx.memberAId, "Main Acc")
    const { key } = await createApiKeyForUser(fx.memberAId, { name: "plugin" })

    const result = await autoSubmit(key, { accountName: "Main Acc", accountHash: MAIN_HASH })

    // No account linked yet: the RSN rule of API keys still applies.
    expect(result.autoApproved).toBe(true)
    expect(await listPluginAccountsForUser(fx.memberAId)).toEqual([
      expect.objectContaining({ accountHash: MAIN_HASH, linked: false }),
    ])
    expect((await storedSubmission(result.submissionId)).accountLinkStatus).toBe("unlinked")
  })

  it("does not link an account that another user already linked", async () => {
    await linkDevice(fx.memberBId, { rsn: "Their Acc", accountHash: MAIN_HASH })
    const token = await linkDevice(fx.memberAId)

    const result = await autoSubmit(token, { accountName: "Their Acc", accountHash: MAIN_HASH })

    expect(result).toMatchObject({
      autoApproved: false,
      autoMatchReason: "account_of_other_user",
    })
    expect((await storedSubmission(result.submissionId)).accountLinkStatus).toBe("other_user")
    expect(await listPluginAccountsForUser(fx.memberAId)).toEqual([
      expect.objectContaining({ accountHash: MAIN_HASH, linked: false, claimed: true }),
    ])
  })
})

describe("auto-approval gated on linked accounts", () => {
  it("approves a linked account even when the profile RSN is another name", async () => {
    await setProfileRsn(fx.memberAId, "Something Else")
    await linkDevice(fx.memberAId, { rsn: "Main Acc", accountHash: MAIN_HASH })
    const { key } = await createApiKeyForUser(fx.memberAId, { name: "plugin" })

    const result = await autoSubmit(key, { accountName: "Main Acc", accountHash: MAIN_HASH })

    expect(result.autoApproved).toBe(true)
  })

  it("leaves an unlinked account for review once the user linked one", async () => {
    await setProfileRsn(fx.memberAId, "Main Acc")
    await linkDevice(fx.memberAId, { rsn: "Main Acc", accountHash: MAIN_HASH })
    const { key } = await createApiKeyForUser(fx.memberAId, { name: "plugin" })

    const result = await autoSubmit(key, { accountName: "Main Acc", accountHash: ALT_HASH })

    expect(result).toMatchObject({ autoApproved: false, autoMatchReason: "account_not_linked" })
    expect((await storedSubmission(result.submissionId)).accountLinkStatus).toBe("unlinked")
  })

  it("flags a submission without an account hash", async () => {
    await setProfileRsn(fx.memberAId, "Main Acc")
    const { key } = await createApiKeyForUser(fx.memberAId, { name: "plugin" })

    const result = await autoSubmit(key, { accountName: "Main Acc" })

    expect((await storedSubmission(result.submissionId)).accountLinkStatus).toBe("missing")
  })
})

describe("following RSN changes", () => {
  it("updates the account's name and the profile RSN when a linked account is renamed", async () => {
    await setProfileRsn(fx.memberAId, "Old Name")
    const token = await linkDevice(fx.memberAId, { rsn: "Old Name", accountHash: MAIN_HASH })

    const result = await autoSubmit(token, { accountName: "New Name", accountHash: MAIN_HASH })

    expect(result.autoApproved).toBe(true)
    expect(await listPluginAccountsForUser(fx.memberAId)).toEqual([
      expect.objectContaining({ accountHash: MAIN_HASH, lastRsn: "New Name", linked: true }),
    ])
    const user = await db.query.users.findFirst({
      where: eq(users.id, fx.memberAId),
      columns: { runescapeName: true },
    })
    expect(user!.runescapeName).toBe("New Name")
  })

  it("leaves the profile RSN alone when it is not the renamed account", async () => {
    await setProfileRsn(fx.memberAId, "Main Acc")
    const token = await linkDevice(fx.memberAId, { rsn: "Alt Old", accountHash: ALT_HASH })

    await autoSubmit(token, { accountName: "Alt New", accountHash: ALT_HASH })

    const user = await db.query.users.findFirst({
      where: eq(users.id, fx.memberAId),
      columns: { runescapeName: true },
    })
    expect(user!.runescapeName).toBe("Main Acc")
  })
})


describe("linking and unlinking on the RuneLite page", () => {
  it("links a seen account, after which its drops are approved", async () => {
    await setProfileRsn(fx.memberAId, "Main Acc")
    const token = await linkDevice(fx.memberAId, { rsn: "Main Acc", accountHash: MAIN_HASH })
    await autoSubmit(token, { accountName: "Alt Acc", accountHash: ALT_HASH })

    expect(await linkGameAccount({ accountHash: ALT_HASH })).toEqual({ success: true })

    expect(await listPluginAccountsForUser(fx.memberAId)).toContainEqual(
      expect.objectContaining({ accountHash: ALT_HASH, linked: true })
    )
    const result = await autoSubmit(token, { accountName: "Alt Acc", accountHash: ALT_HASH })
    expect(result).toMatchObject({ autoApproved: true, autoMatchReason: null })
  })

  it("sends the next drop of an unlinked account to review and keeps past ones", async () => {
    await setProfileRsn(fx.memberAId, "Main Acc")
    const token = await linkDevice(fx.memberAId, { rsn: "Main Acc", accountHash: MAIN_HASH })
    const before = await autoSubmit(token, { accountName: "Main Acc", accountHash: MAIN_HASH })
    expect(before.autoApproved).toBe(true)

    expect(await unlinkGameAccount({ accountHash: MAIN_HASH })).toEqual({ success: true })

    expect(await listPluginAccountsForUser(fx.memberAId)).toEqual([
      expect.objectContaining({ accountHash: MAIN_HASH, linked: false }),
    ])
    // Still the profile RSN, but the user said not to trust this account.
    const after = await autoSubmit(token, { accountName: "Main Acc", accountHash: MAIN_HASH })
    expect(after).toMatchObject({ autoApproved: false, autoMatchReason: "account_not_linked" })
    expect((await storedSubmission(before.submissionId)).status).toBe("approved")
  })

  it("refuses to link an account another Player linked, and shows it as claimed", async () => {
    await linkDevice(fx.memberBId, { rsn: "Their Acc", accountHash: MAIN_HASH })
    const token = await linkDevice(fx.memberAId)
    await autoSubmit(token, { accountName: "Their Acc", accountHash: MAIN_HASH })

    const result = await linkGameAccount({ accountHash: MAIN_HASH })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/linked to another player/i)
    expect(await listPluginAccountsForUser(fx.memberAId)).toEqual([
      expect.objectContaining({ accountHash: MAIN_HASH, linked: false, claimed: true }),
    ])
  })

  it("does not let a Player link or unlink another Player's account", async () => {
    await linkDevice(fx.memberBId, { rsn: "Their Acc", accountHash: MAIN_HASH })
    session.mockResolvedValue({ user: { id: fx.memberAId } })

    expect((await unlinkGameAccount({ accountHash: MAIN_HASH })).success).toBe(false)
    // Never seen by memberA: nothing to link either.
    expect((await linkGameAccount({ accountHash: ALT_HASH })).success).toBe(false)

    expect(await listPluginAccountsForUser(fx.memberBId)).toEqual([
      expect.objectContaining({ accountHash: MAIN_HASH, linked: true }),
    ])
    expect(await listPluginAccountsForUser(fx.memberAId)).toEqual([])
  })
})
