/**
 * @jest-environment node
 *
 * The oldest supported plugin version: `/v1/meta` advertises it, and with
 * `RUNELITE_ENFORCE_MIN_PLUGIN_VERSION` on the RuneLite routes refuse older
 * plugins with 426 `plugin_update_required`.
 */
import { POST as postAuth } from "@/app/api/runelite/auth/route"
import { GET as getEvents } from "@/app/api/runelite/events/route"
import { GET as getMeta } from "@/app/api/runelite/v1/meta/route"
import { createApiKeyForUser } from "@/server/api-keys"
import { resetRateLimits } from "@/server/rate-limit"
import {
  createBattleshipFixture,
  type BattleshipFixture,
} from "@/server/__tests__/helpers/battleship-fixture"

jest.mock("@/lib/logger", () => ({
  logger: {
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  },
}))

let fixture: BattleshipFixture
let apiKey: string

beforeAll(async () => {
  fixture = await createBattleshipFixture({ bingoType: "standard" })
  apiKey = (await createApiKeyForUser(fixture.memberAId, { name: "versions" }))
    .key
})

afterAll(async () => {
  await fixture.cleanup()
})

beforeEach(() => {
  resetRateLimits()
})

afterEach(() => {
  delete process.env.RUNELITE_MIN_PLUGIN_VERSION
  delete process.env.RUNELITE_ENFORCE_MIN_PLUGIN_VERSION
})

function requireVersion(min: string, enforce: boolean) {
  process.env.RUNELITE_MIN_PLUGIN_VERSION = min
  if (enforce) process.env.RUNELITE_ENFORCE_MIN_PLUGIN_VERSION = "on"
}

function eventsFrom(pluginVersion?: string) {
  return getEvents(
    new Request("http://localhost/api/runelite/events", {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(pluginVersion ? { "X-BingoScape-Plugin": pluginVersion } : {}),
      },
    })
  )
}

describe("GET /api/runelite/v1/meta", () => {
  it("advertises the minimum plugin version and whether it is enforced", async () => {
    requireVersion("1.4.0", false)

    const body = await (await getMeta()).json()

    expect(body).toMatchObject({
      minPluginVersion: "1.4.0",
      minPluginVersionEnforced: false,
    })
  })
})

describe("enforcing the minimum plugin version", () => {
  it("serves older plugins while enforcement is off (the default)", async () => {
    requireVersion("1.4.0", false)

    expect((await eventsFrom("1.3.0")).status).toBe(200)
  })

  it("refuses older plugins with 426 plugin_update_required when enforced", async () => {
    requireVersion("1.4.0", true)

    const response = await eventsFrom("1.3.0")

    expect(response.status).toBe(426)
    expect(await response.json()).toMatchObject({
      code: "plugin_update_required",
      minPluginVersion: "1.4.0",
    })
  })

  it("serves the minimum version and newer", async () => {
    requireVersion("1.4.0", true)

    expect((await eventsFrom("1.4.0")).status).toBe(200)
    expect((await eventsFrom("1.5.2")).status).toBe(200)
  })

  it("serves clients that send no plugin version (scripts using an API key)", async () => {
    requireVersion("1.4.0", true)

    expect((await eventsFrom()).status).toBe(200)
  })

  it("refuses older plugins on key verification too", async () => {
    requireVersion("1.4.0", true)

    const response = await postAuth(
      new Request("http://localhost/api/runelite/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-BingoScape-Plugin": "1.1.0",
        },
        body: JSON.stringify({ apiKey }),
      })
    )

    expect(response.status).toBe(426)
    expect(await response.json()).toMatchObject({
      valid: false,
      code: "plugin_update_required",
    })
  })
})
