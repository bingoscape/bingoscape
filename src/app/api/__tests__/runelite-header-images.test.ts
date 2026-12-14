/**
 * @jest-environment node
 */
import { eq } from "drizzle-orm"

import { GET as getBingo } from "@/app/api/runelite/bingos/[bingoId]/route"
import { validateApiKey } from "@/lib/api-auth"
import { db } from "@/server/db"
import { tiles } from "@/server/db/schema"
import {
  createProgressionFixture,
  type ProgressionFixture,
} from "@/server/__tests__/helpers/progression-fixture"

/**
 * The RuneLite plugin may only download images from the BingoScape server
 * (plugin hub rule: no arbitrary hosts from server data), so the board it
 * reads names OSRS Wiki header images by their cached route instead.
 */

jest.mock("@/server/auth", () => ({ getServerAuthSession: jest.fn() }))
jest.mock("@/lib/api-auth", () => {
  const validateApiKey = jest.fn()
  return {
    validateApiKey,
    requireApiKey: jest.fn(async (...args: unknown[]) => {
      const userId = (await validateApiKey(...args)) as string | null
      return userId
        ? {
            userId,
            key: {
              kind: "api_key",
              keyId: "k",
              userId,
              name: "test",
              scopes: ["read", "submit"],
            },
          }
        : {
            response: Response.json(
              { error: "Invalid API key", code: "key_unknown" },
              { status: 401 }
            ),
          }
    }),
  }
})
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }))
jest.mock("@/lib/logger", () => ({
  logger: {
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  },
}))

const apiKeyUser = validateApiKey as jest.Mock

describe("tile header images over the RuneLite API", () => {
  let fx: ProgressionFixture

  beforeEach(async () => {
    jest.clearAllMocks()
    fx = await createProgressionFixture()
  })

  afterEach(async () => {
    await fx.cleanup()
  })

  async function headerImageOfFirstTile(stored: string | null) {
    const tileId = fx.tileIds[0]!
    await db
      .update(tiles)
      .set({ headerImage: stored })
      .where(eq(tiles.id, tileId))

    apiKeyUser.mockResolvedValue(fx.memberAId)
    const response = await getBingo(
      new Request(
        `http://localhost/api/runelite/bingos/${fx.bingoId}`
      ) as never,
      { params: Promise.resolve({ bingoId: fx.bingoId }) }
    )
    expect(response.status).toBe(200)
    const board = (await response.json()) as {
      tiles: Array<{ id: string; headerImage: string | null }>
    }
    return board.tiles.find((tile) => tile.id === tileId)!.headerImage
  }

  it("names an OSRS Wiki image by its cached route on bingoscape", async () => {
    expect(
      await headerImageOfFirstTile(
        "https://oldschool.runescape.wiki/images/Great_Olm.png?f1081"
      )
    ).toBe("/api/osrs-image/Great_Olm.png")
  })

  it("still names the cached route while the website's OSRS_IMAGE_PROXY rollback is on", async () => {
    const original = process.env.OSRS_IMAGE_PROXY
    process.env.OSRS_IMAGE_PROXY = "false"
    try {
      expect(
        await headerImageOfFirstTile(
          "https://oldschool.runescape.wiki/images/thumb/Giant_frog.png/800px-Giant_frog.png"
        )
      ).toBe("/api/osrs-image/thumb/Giant_frog.png/800px-Giant_frog.png")
    } finally {
      if (original === undefined) delete process.env.OSRS_IMAGE_PROXY
      else process.env.OSRS_IMAGE_PROXY = original
    }
  })

  it("passes any other image through unchanged", async () => {
    expect(await headerImageOfFirstTile("/api/uploads/tiles/whip.png")).toBe(
      "/api/uploads/tiles/whip.png"
    )
    expect(
      await headerImageOfFirstTile(
        "https://runescape.wiki/images/Dragon_rider_lance.png"
      )
    ).toBe("https://runescape.wiki/images/Dragon_rider_lance.png")
    expect(await headerImageOfFirstTile(null)).toBeNull()
  })
})
