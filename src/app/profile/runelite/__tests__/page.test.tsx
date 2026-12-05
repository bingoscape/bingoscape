/**
 * @jest-environment node
 *
 * The RuneLite page with `?code=` from the link RuneLite opens: after Approve
 * or Deny (and on reload) it keeps showing the outcome for that code. Rendered
 * from the server component to HTML (the node environment, where the server
 * modules load as on the server), against the real database.
 */
import { renderToStaticMarkup } from "react-dom/server"
import { inArray } from "drizzle-orm"

import RuneLitePage from "@/app/profile/runelite/page"
import { getServerAuthSession } from "@/server/auth"
import { db } from "@/server/db"
import { users } from "@/server/db/schema"
import {
  decideDeviceLink,
  pollDeviceToken,
  startDeviceAuthorization,
} from "@/server/device-link"
import { resetRateLimits } from "@/server/rate-limit"

jest.mock("@/server/auth", () => ({ getServerAuthSession: jest.fn() }))
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }))
jest.mock("@/app/actions/runelite-link", () => ({
  approveDeviceLink: jest.fn(),
  denyDeviceLink: jest.fn(),
  deviceLinkStatus: jest.fn(async () => ({ status: "approved" })),
  linkGameAccount: jest.fn(),
  revokeDevice: jest.fn(),
  unlinkGameAccount: jest.fn(),
}))
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}))

const session = getServerAuthSession as jest.Mock
let me: string
let other: string

beforeEach(async () => {
  resetRateLimits()
  const suffix = Math.random().toString(36).slice(2)
  const created = await db
    .insert(users)
    .values([
      { name: "me", email: `me-${suffix}@runelite-page.test` },
      { name: "other", email: `other-${suffix}@runelite-page.test` },
    ])
    .returning({ id: users.id })
  me = created[0]!.id
  other = created[1]!.id
  session.mockResolvedValue({ user: { id: me } })
})

afterEach(async () => {
  await db.delete(users).where(inArray(users.id, [me, other]))
})

/** The page's text, as a Player reads it. */
async function renderPage(code: string): Promise<string> {
  const html = renderToStaticMarkup(
    await RuneLitePage({ searchParams: Promise.resolve({ code }) })
  )
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
}

async function newCode() {
  return startDeviceAuthorization({ deviceName: "PC", rsn: "Main Acc" })
}

describe("the RuneLite page for a link code", () => {
  it("shows the approval screen for a pending code", async () => {
    const { userCode } = await newCode()

    const page = await renderPage(userCode)

    expect(page).toMatch(/link runelite to your account/i)
  })

  it("shows 'Approved. Waiting for RuneLite…' for a code this Player approved", async () => {
    const { userCode } = await newCode()
    await decideDeviceLink(me, userCode, { approve: true })

    const page = await renderPage(userCode)

    expect(page).toContain("Approved. Waiting for RuneLite…")
    expect(page).not.toMatch(/not found or has expired/i)
  })

  it("shows 'RuneLite is connected' once the plugin picked up its tokens", async () => {
    const { userCode, deviceCode } = await newCode()
    await decideDeviceLink(me, userCode, { approve: true })
    expect((await pollDeviceToken(deviceCode)).ok).toBe(true)

    const page = await renderPage(userCode)

    expect(page).toContain("RuneLite is connected")
  })

  it("shows 'RuneLite was not linked' for a code this Player denied", async () => {
    const { userCode } = await newCode()
    await decideDeviceLink(me, userCode, { approve: false })

    const page = await renderPage(userCode)

    expect(page).toContain("RuneLite was not linked")
  })

  it("shows 'not found' for a code another Player approved, like an unknown code", async () => {
    const { userCode } = await newCode()
    await decideDeviceLink(other, userCode, { approve: true })

    const page = await renderPage(userCode)

    expect(page).toMatch(/not found or has expired/i)
    expect(page).not.toMatch(/waiting for runelite/i)
  })

  it("shows 'not found' for an unknown code", async () => {
    const page = await renderPage("ZZZ-ZZZ")

    expect(page).toMatch(/not found or has expired/i)
  })
})
