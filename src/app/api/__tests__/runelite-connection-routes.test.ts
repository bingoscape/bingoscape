/**
 * @jest-environment node
 */
import { eq } from "drizzle-orm"

import { POST as postAuth } from "@/app/api/runelite/auth/route"
import { GET as getEvents } from "@/app/api/runelite/events/route"
import { POST as postKey } from "@/app/api/runelite/keys/route"
import {
  createApiKeyForUser,
  legacyKeyUsage,
  revokeApiKeyForUser,
} from "@/server/api-keys"
import { getServerAuthSession } from "@/server/auth"
import { db } from "@/server/db"
import {
  apiKeys,
  bingos,
  eventParticipants,
  teamMembers,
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

function authRequest(apiKey: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/runelite/auth", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ apiKey }),
  })
}

function eventsRequest(apiKey?: string) {
  return new Request("http://localhost/api/runelite/events", {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
  })
}

describe("POST /api/runelite/auth", () => {
  it("returns the key owner for a valid key", async () => {
    const created = await createApiKeyForUser(fixture.memberAId, {
      name: "auth ok",
    })

    const response = await postAuth(authRequest(created.key))

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      valid: true,
      user: { id: fixture.memberAId, runescapeName: "Iron Member" },
    })
  })

  it("tells the plugin that an API key is a deprecated credential", async () => {
    const created = await createApiKeyForUser(fixture.memberAId, {
      name: "auth legacy",
    })

    const response = await postAuth(authRequest(created.key))

    expect((await response.json()).credential).toEqual({
      kind: "api_key",
      deprecated: true,
    })
  })

  it("says why a revoked key is refused", async () => {
    const created = await createApiKeyForUser(fixture.memberAId, {
      name: "auth revoked",
    })
    await revokeApiKeyForUser(fixture.memberAId, created.id)

    const response = await postAuth(authRequest(created.key))

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({
      valid: false,
      reason: "revoked",
      code: "key_revoked",
    })
  })

  it("says why an expired key is refused", async () => {
    const created = await createApiKeyForUser(fixture.memberAId, {
      name: "auth expired",
      expiresAt: new Date(Date.now() - 1000),
    })

    const response = await postAuth(authRequest(created.key))

    expect(await response.json()).toMatchObject({
      valid: false,
      reason: "expired",
      code: "key_expired",
    })
  })

  it("says an unknown key is unknown", async () => {
    const response = await postAuth(authRequest("bsn_unknown-key"))

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({
      valid: false,
      reason: "unknown",
      code: "key_unknown",
    })
  })

  it("records the plugin version the key was checked with", async () => {
    const created = await createApiKeyForUser(fixture.memberAId, {
      name: "auth version",
    })

    await postAuth(authRequest(created.key, { "X-BingoScape-Plugin": "2.0.1" }))

    const row = await db.query.apiKeys.findFirst({
      where: eq(apiKeys.id, created.id),
    })
    expect(row!.lastPluginVersion).toBe("2.0.1")
  })

  it("answers 400, not 500, for a request without a JSON body", async () => {
    const response = await postAuth(
      new Request("http://localhost/api/runelite/auth", { method: "POST" })
    )

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ valid: false })
  })
})

describe("GET /api/runelite/events", () => {
  it("answers 401 key_missing without a key", async () => {
    const response = await getEvents(eventsRequest())

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: "key_missing" })
  })

  it("answers 401 key_revoked for a revoked key", async () => {
    const created = await createApiKeyForUser(fixture.memberAId, {
      name: "events revoked",
    })
    await revokeApiKeyForUser(fixture.memberAId, created.id)

    const response = await getEvents(eventsRequest(created.key))

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: "key_revoked" })
  })

  it("lists the participant's events with their team", async () => {
    const created = await createApiKeyForUser(fixture.memberAId, {
      name: "events ok",
    })

    const response = await getEvents(eventsRequest(created.key))

    expect(response.status).toBe(200)
    const body = (await response.json()) as Array<{
      id: string
      userTeam: { name: string } | null
      bingos: Array<{ id: string }>
    }>
    const event = body.find((e) => e.id === fixture.eventId)
    expect(event).toBeDefined()
    expect(event!.userTeam?.name).toBe("Team A")
    expect(event!.bingos.map((b) => b.id)).toEqual([fixture.bingoId])
  })

  it("gives each event the user's own team and its members", async () => {
    const other = await createBattleshipFixture({ bingoType: "standard" })
    try {
      await db.update(bingos).set({ visible: true }).where(eq(bingos.id, other.bingoId))
      // memberA of the first event plays in Team B of the second one.
      await db.insert(eventParticipants).values({
        eventId: other.eventId,
        userId: fixture.memberAId,
      })
      await db.insert(teamMembers).values({
        teamId: other.teamBId,
        eventId: other.eventId,
        userId: fixture.memberAId,
      })
      const created = await createApiKeyForUser(fixture.memberAId, { name: "two" })

      const body = (await (await getEvents(eventsRequest(created.key))).json()) as Array<{
        id: string
        userTeam: {
          name: string
          members: Array<{ isLeader: boolean; runescapeName: string | null }>
        } | null
      }>

      const first = body.find((e) => e.id === fixture.eventId)!
      const second = body.find((e) => e.id === other.eventId)!
      expect(first.userTeam!.name).toBe("Team A")
      expect(first.userTeam!.members).toHaveLength(2)
      expect(first.userTeam!.members).toContainEqual({
        isLeader: false,
        runescapeName: "Iron Member",
      })
      expect(second.userTeam!.name).toBe("Team B")
      expect(second.userTeam!.members).toHaveLength(3)
      expect(second.userTeam!.members.filter((m) => m.isLeader)).toHaveLength(1)
    } finally {
      await other.cleanup()
    }
  })

  it("lists nothing for a user outside every event", async () => {
    const [stranger] = await db
      .insert(users)
      .values({
        name: "stranger",
        email: `stranger-${Math.random().toString(36).slice(2)}@example.test`,
      })
      .returning({ id: users.id })
    const created = await createApiKeyForUser(stranger!.id, { name: "s" })

    const response = await getEvents(eventsRequest(created.key))

    expect(await response.json()).toEqual([])
    await db.delete(users).where(eq(users.id, stranger!.id))
  })
})

describe("POST /api/runelite/keys", () => {
  function keyRequest(body: unknown) {
    return new Request("http://localhost/api/runelite/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  }

  it("refuses an anonymous caller", async () => {
    session.mockResolvedValue(null)

    const response = await postKey(keyRequest({ name: "x" }))

    expect(response.status).toBe(401)
  })

  it("creates a key with all scopes and no expiry by default", async () => {
    session.mockResolvedValue({ user: { id: fixture.memberAId } })

    const response = await postKey(keyRequest({ name: "default" }))

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      key: string
      scopes: string[]
      expiresAt: string | null
    }
    expect(body.key).toMatch(/^bsn_/)
    expect(body.scopes).toEqual(["read", "submit"])
    expect(body.expiresAt).toBeNull()
  })

  it("honours read-only scopes and an expiry like the profile page", async () => {
    session.mockResolvedValue({ user: { id: fixture.memberAId } })

    const response = await postKey(
      keyRequest({ name: "limited", scopes: ["read"], expiresInDays: 30 })
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as { id: string }
    const row = await db.query.apiKeys.findFirst({
      where: eq(apiKeys.id, body.id),
    })
    expect(row!.scopes).toEqual(["read"])
    const days = (row!.expiresAt!.getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(29.9)
    expect(days).toBeLessThanOrEqual(30)
  })

  it("rejects an unknown scope", async () => {
    session.mockResolvedValue({ user: { id: fixture.memberAId } })

    const response = await postKey(keyRequest({ name: "bad", scopes: ["admin"] }))

    expect(response.status).toBe(400)
  })
})

describe("legacyKeyUsage", () => {
  it("counts the user's active API keys and their last use", async () => {
    const before = await legacyKeyUsage(fixture.leaderBId)
    const used = await createApiKeyForUser(fixture.leaderBId, { name: "used" })
    const revoked = await createApiKeyForUser(fixture.leaderBId, {
      name: "revoked",
    })
    await revokeApiKeyForUser(fixture.leaderBId, revoked.id)
    await getEvents(eventsRequest(used.key))

    const usage = await legacyKeyUsage(fixture.leaderBId)

    expect(usage.activeKeys).toBe(before.activeKeys + 1)
    expect(usage.lastUsedAt).toBeInstanceOf(Date)
  })
})
