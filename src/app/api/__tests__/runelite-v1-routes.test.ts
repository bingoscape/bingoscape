/**
 * @jest-environment node
 *
 * The versioned RuneLite API: /v1/meta (what the server supports), /v1/me
 * (who the plugin is linked as, with ETag) and the /v1 aliases of the
 * existing routes.
 */
import { eq } from "drizzle-orm"

import { GET as getMeta } from "@/app/api/runelite/v1/meta/route"
import { GET as getMe } from "@/app/api/runelite/v1/me/route"
import { GET as getV1Events } from "@/app/api/runelite/v1/events/route"
import { POST as postCode } from "@/app/api/runelite/v1/device/code/route"
import { POST as postToken } from "@/app/api/runelite/v1/device/token/route"
import { approveDeviceLink } from "@/app/actions/runelite-link"
import { createApiKeyForUser } from "@/server/api-keys"
import { getServerAuthSession } from "@/server/auth"
import { db } from "@/server/db"
import { bingos, users } from "@/server/db/schema"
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

const session = getServerAuthSession as jest.Mock

let fixture: BattleshipFixture

beforeAll(async () => {
  fixture = await createBattleshipFixture({ bingoType: "standard" })
  await db
    .update(bingos)
    .set({ visible: true })
    .where(eq(bingos.id, fixture.bingoId))
  await db
    .update(users)
    .set({ runescapeName: "Iron Member" })
    .where(eq(users.id, fixture.memberAId))
})

afterAll(async () => {
  await fixture.cleanup()
})

beforeEach(() => {
  resetRateLimits()
})

function post(path: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function linkDevice(userId: string): Promise<string> {
  const started = await (
    await postCode(
      post("/api/runelite/v1/device/code", { deviceName: "My PC" })
    )
  ).json()
  session.mockResolvedValue({ user: { id: userId } })
  await approveDeviceLink({ userCode: started.userCode })
  const tokens = await (
    await postToken(
      post("/api/runelite/v1/device/token", { deviceCode: started.deviceCode })
    )
  ).json()
  return tokens.accessToken as string
}

function get(path: string, headers: Record<string, string> = {}) {
  return new Request(`http://localhost${path}`, { headers })
}

describe("GET /api/runelite/v1/meta", () => {
  it("tells the plugin the API version, the oldest supported plugin and the features", async () => {
    const response = await getMeta()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      apiVersion: 1,
      minPluginVersion: expect.stringMatching(/^\d+\.\d+\.\d+$/),
      minPluginVersionEnforced: false,
      features: {
        deviceLink: true,
        feed: true,
        stream: true,
        deviceRevoke: true,
      },
    })
  })
})

describe("GET /api/runelite/v1/me", () => {
  it("answers who a linked device belongs to, with its events and team", async () => {
    const token = await linkDevice(fixture.memberAId)

    const response = await getMe(
      get("/api/runelite/v1/me", { Authorization: `Bearer ${token}` })
    )

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.user).toMatchObject({
      id: fixture.memberAId,
      runescapeName: "Iron Member",
    })
    expect(body.credential).toMatchObject({
      kind: "device",
      name: "My PC",
      deprecated: false,
    })
    expect(body.events).toContainEqual(
      expect.objectContaining({
        id: fixture.eventId,
        team: { id: fixture.teamAId, name: "Team A" },
      })
    )
  })

  it("works with a legacy API key too, marked deprecated", async () => {
    const key = await createApiKeyForUser(fixture.memberAId, { name: "legacy" })

    const response = await getMe(
      get("/api/runelite/v1/me", { Authorization: `Bearer ${key.key}` })
    )

    expect(response.status).toBe(200)
    expect((await response.json()).credential).toEqual({
      kind: "api_key",
      id: key.id,
      name: "legacy",
      deprecated: true,
    })
  })

  it("answers 304 when nothing changed since the ETag the plugin holds", async () => {
    const token = await linkDevice(fixture.memberAId)
    const auth = { Authorization: `Bearer ${token}` }
    const first = await getMe(get("/api/runelite/v1/me", auth))
    const etag = first.headers.get("ETag")
    expect(etag).toBeTruthy()

    const second = await getMe(
      get("/api/runelite/v1/me", { ...auth, "If-None-Match": etag! })
    )

    expect(second.status).toBe(304)
  })

  it("answers 401 key_missing without a credential", async () => {
    const response = await getMe(get("/api/runelite/v1/me"))

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: "key_missing" })
  })
})

describe("/api/runelite/v1 aliases", () => {
  it("serves the events list under /v1/events", async () => {
    const token = await linkDevice(fixture.memberAId)

    const response = await getV1Events(
      get("/api/runelite/v1/events", { Authorization: `Bearer ${token}` })
    )

    expect(response.status).toBe(200)
    const events = (await response.json()) as { id: string }[]
    expect(events.map((e) => e.id)).toContain(fixture.eventId)
  })
})
