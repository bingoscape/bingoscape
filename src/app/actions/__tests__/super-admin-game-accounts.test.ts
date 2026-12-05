/**
 * @jest-environment node
 *
 * A site administrator settles a game account dispute from the super-admin
 * RuneLite page: look up an account hash (which Player linked it, its last
 * name) and unlink it from that Player, recording who did it and when.
 * Real Postgres, each test rolls back.
 */
import { unlinkGameAccountAsAdmin } from "@/app/actions/super-admin"
import { checkSuperAdmin } from "@/lib/super-admin"
import { withDb } from "@/lib/test-utils"
import { db } from "@/server/db"
import { pluginAccounts, users } from "@/server/db/schema"
import { findGameAccount } from "@/server/super-admin/queries"

jest.mock("@/server/auth", () => ({ getServerAuthSession: jest.fn() }))
jest.mock("@/lib/super-admin", () => ({
  checkSuperAdmin: jest.fn(),
  requireSuperAdmin: jest.fn(async () => ({
    adminId: "reader",
    email: "root@staff.test",
  })),
}))
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }))
jest.mock("next/headers", () => ({ headers: async () => new Headers() }))
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}))

const mockCheck = jest.mocked(checkSuperAdmin)
const HASH = "4455667788"

async function seed() {
  const suffix = Math.random().toString(36).slice(2)
  const [staff, player, claimant] = await db
    .insert(users)
    .values(
      ["staff", "player", "claimant"].map((name) => ({
        name,
        email: `${name}-${suffix}@game-accounts.test`,
      }))
    )
    .returning({ id: users.id })
  await db.insert(pluginAccounts).values([
    { userId: player!.id, accountHash: HASH, lastRsn: "Disputed", linkedAt: new Date() },
    { userId: claimant!.id, accountHash: HASH, lastRsn: "Disputed" },
  ])
  return { staffId: staff!.id, playerId: player!.id, claimantId: claimant!.id }
}

beforeEach(() => jest.clearAllMocks())

describe("findGameAccount", () => {
  it("shows which Player linked an account hash and its last name", async () => {
    await withDb(async () => {
      const f = await seed()

      const rows = await findGameAccount(HASH)

      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            userId: f.playerId,
            userName: "player",
            lastRsn: "Disputed",
            linked: true,
          }),
          expect.objectContaining({ userId: f.claimantId, linked: false }),
        ])
      )
      expect(rows[0]!.userId).toBe(f.playerId)
    })
  })
})

describe("unlinkGameAccountAsAdmin", () => {
  it("is refused for anyone but a site administrator", async () => {
    await withDb(async () => {
      const f = await seed()
      mockCheck.mockResolvedValue({ ok: false, userId: f.claimantId })

      const result = await unlinkGameAccountAsAdmin({
        userId: f.playerId,
        accountHash: HASH,
      })

      expect(result).toMatchObject({ success: false, code: "forbidden" })
      expect(await findGameAccount(HASH)).toContainEqual(
        expect.objectContaining({ userId: f.playerId, linked: true })
      )
    })
  })

  it("unlinks the account from the Player and records who unlinked it and when", async () => {
    await withDb(async () => {
      const f = await seed()
      mockCheck.mockResolvedValue({
        ok: true,
        admin: { adminId: f.staffId, email: "root@staff.test" },
      })
      const before = Date.now()

      const result = await unlinkGameAccountAsAdmin({
        userId: f.playerId,
        accountHash: HASH,
      })

      expect(result).toEqual({ success: true })
      const row = (await findGameAccount(HASH)).find((r) => r.userId === f.playerId)
      expect(row).toMatchObject({
        linked: false,
        unlinkedById: f.staffId,
        unlinkedByName: "staff",
      })
      expect(row!.unlinkedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000)
    })
  })

  it("answers not found for an account the Player has not linked", async () => {
    await withDb(async () => {
      const f = await seed()
      mockCheck.mockResolvedValue({
        ok: true,
        admin: { adminId: f.staffId, email: "root@staff.test" },
      })

      const result = await unlinkGameAccountAsAdmin({
        userId: f.claimantId,
        accountHash: HASH,
      })

      expect(result).toMatchObject({ success: false, code: "not_found" })
    })
  })
})
