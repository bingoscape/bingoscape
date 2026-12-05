/**
 * @jest-environment node
 *
 * The RuneLite device link flow end to end: the plugin asks for a code, the
 * user approves it on the website, the plugin polls for tokens, uses the
 * access token and rotates the refresh token.
 */
import { eq } from "drizzle-orm"

import { POST as postCode } from "@/app/api/runelite/v1/device/code/route"
import { POST as postRefresh } from "@/app/api/runelite/v1/device/refresh/route"
import { POST as postRevoke } from "@/app/api/runelite/v1/device/revoke/route"
import { POST as postToken } from "@/app/api/runelite/v1/device/token/route"
import { GET as getEvents } from "@/app/api/runelite/events/route"
import {
  approveDeviceLink,
  denyDeviceLink,
  deviceLinkStatus,
  revokeDevice,
} from "@/app/actions/runelite-link"
import { hasActiveApiKey } from "@/server/api-keys"
import {
  listDevicesForUser,
  lookupDeviceLinkForUser,
} from "@/server/device-link"
import { getServerAuthSession } from "@/server/auth"
import { db } from "@/server/db"
import {
  bingos,
  deviceAuthorizations,
  deviceTokens,
  pluginDevices,
  users,
} from "@/server/db/schema"
import { hashSecret } from "@/lib/device-link"
import { RATE_LIMITS } from "@/lib/rate-limit-policies"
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

function signInAs(userId: string) {
  session.mockResolvedValue({ user: { id: userId } })
}

beforeAll(async () => {
  fixture = await createBattleshipFixture({ bingoType: "standard" })
  await db
    .update(bingos)
    .set({ visible: true })
    .where(eq(bingos.id, fixture.bingoId))
})

afterAll(async () => {
  await fixture.cleanup()
})

beforeEach(() => {
  resetRateLimits()
})

function json(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
}

function requestCode(body: Record<string, unknown> = {}) {
  return postCode(
    json("/api/runelite/v1/device/code", {
      deviceName: "RuneLite",
      rsn: "Iron Member",
      accountHash: "123456789",
      ...body,
    }, { "X-BingoScape-Plugin": "1.2.0" })
  )
}

describe("POST /api/runelite/v1/device/code", () => {
  it("hands out a device code and a short user code to type on the website", async () => {
    const response = await requestCode()

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.deviceCode).toMatch(/^[A-Za-z0-9_-]{32,}$/)
    expect(body.userCode).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/)
    expect(body.expiresIn).toBe(600)
    expect(body.interval).toBe(5)
    expect(body.verificationUri).toBe("http://localhost:3000/link")
    expect(body.verificationUriComplete).toBe(
      `http://localhost:3000/link?code=${body.userCode}`
    )
  })
})

function pollToken(deviceCode: string) {
  return postToken(json("/api/runelite/v1/device/token", { deviceCode }))
}

async function startLink() {
  return (await (await requestCode()).json()) as {
    deviceCode: string
    userCode: string
  }
}

describe("POST /api/runelite/v1/device/token", () => {
  it("answers authorization_pending until the user approves", async () => {
    const { deviceCode } = await startLink()

    const response = await pollToken(deviceCode)

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: "authorization_pending",
    })
  })

  it("answers invalid_grant for a device code it never handed out", async () => {
    const response = await pollToken("not-a-real-device-code")

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: "invalid_grant" })
  })
})

describe("approving a link on the website", () => {
  it("gives the plugin tokens for the approving user, once", async () => {
    const { deviceCode, userCode } = await startLink()
    signInAs(fixture.memberAId)

    const approved = await approveDeviceLink({ userCode, useRsn: false })
    expect(approved).toEqual({ success: true })

    const response = await pollToken(deviceCode)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.accessToken).toMatch(/^bsa_/)
    expect(body.refreshToken).toMatch(/^bsr_/)
    expect(body.expiresIn).toBe(3600)
    expect(body.user).toMatchObject({ id: fixture.memberAId })
    expect(body.device).toMatchObject({ name: "RuneLite" })

    const again = await pollToken(deviceCode)
    expect(again.status).toBe(400)
    expect(await again.json()).toMatchObject({ error: "invalid_grant" })
  })

  it("accepts the code typed in lower case and without the hyphen", async () => {
    const { deviceCode, userCode } = await startLink()
    signInAs(fixture.memberAId)

    const approved = await approveDeviceLink({
      userCode: userCode.replace("-", "").toLowerCase(),
      useRsn: false,
    })

    expect(approved).toEqual({ success: true })
    expect((await pollToken(deviceCode)).status).toBe(200)
  })

  it("tells the plugin access_denied when the user denies", async () => {
    const { deviceCode, userCode } = await startLink()
    signInAs(fixture.memberAId)

    expect(await denyDeviceLink({ userCode })).toEqual({ success: true })

    const response = await pollToken(deviceCode)
    expect(await response.json()).toMatchObject({ error: "access_denied" })
  })

  it("refuses an unknown code", async () => {
    signInAs(fixture.memberAId)

    const result = await approveDeviceLink({ userCode: "ZZZ-ZZZ", useRsn: false })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/not found|expired/i)
  })

  it("refuses when not signed in", async () => {
    const { userCode } = await startLink()
    session.mockResolvedValue(null)

    const result = await approveDeviceLink({ userCode, useRsn: false })

    expect(result).toEqual({ success: false, error: "Unauthorized" })
  })

  it("can put the plugin's RSN on the profile", async () => {
    const { userCode } = await startLink()
    signInAs(fixture.memberBId)

    await approveDeviceLink({ userCode, useRsn: true })

    const user = await db.query.users.findFirst({
      where: eq(users.id, fixture.memberBId),
      columns: { runescapeName: true },
    })
    expect(user!.runescapeName).toBe("Iron Member")
  })
})

describe("guessing link codes", () => {
  it("stops a user who tries too many codes, even a valid one after that", async () => {
    signInAs(fixture.memberAId)
    for (let i = 0; i < RATE_LIMITS.runeliteLinkCode.limit; i++) {
      await approveDeviceLink({ userCode: "ZZZ-ZZZ", useRsn: false })
    }
    const { deviceCode, userCode } = await startLink()

    const result = await approveDeviceLink({ userCode, useRsn: false })

    expect(result).toMatchObject({ success: false, code: "RATE_LIMITED" })
    const poll = await pollToken(deviceCode)
    expect(await poll.json()).toMatchObject({ error: "authorization_pending" })
  })

  it("limits looking codes up on the link page too, per user", async () => {
    const { userCode } = await startLink()
    for (let i = 0; i < RATE_LIMITS.runeliteLinkCode.limit; i++) {
      await lookupDeviceLinkForUser(fixture.memberAId, "ZZZ-ZZZ")
    }

    expect(await lookupDeviceLinkForUser(fixture.memberAId, userCode)).toBe(
      "rate_limited"
    )
    // Another user has their own budget.
    expect(
      await lookupDeviceLinkForUser(fixture.memberBId, userCode)
    ).toMatchObject({ userCode })
  })
})

describe("polling etiquette", () => {
  it("answers slow_down with a longer interval when polled too fast", async () => {
    const { deviceCode } = await startLink()

    await pollToken(deviceCode)
    const response = await pollToken(deviceCode)

    expect(await response.json()).toMatchObject({
      error: "slow_down",
      interval: 10,
    })
  })

  it("answers expired_token once the code timed out", async () => {
    const { deviceCode, userCode } = await startLink()
    await db
      .update(deviceAuthorizations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(deviceAuthorizations.userCode, userCode))

    const response = await pollToken(deviceCode)

    expect(await response.json()).toMatchObject({ error: "expired_token" })
  })
})

interface Tokens {
  accessToken: string
  refreshToken: string
  device: { id: string }
}

/** Runs the whole link for `userId` and returns what the plugin stores. */
async function linkDevice(userId: string): Promise<Tokens> {
  const { deviceCode, userCode } = await startLink()
  signInAs(userId)
  await approveDeviceLink({ userCode, useRsn: false })
  return (await (await pollToken(deviceCode)).json()) as Tokens
}

function eventsWith(token: string, headers: Record<string, string> = {}) {
  return getEvents(
    new Request("http://localhost/api/runelite/events", {
      headers: { Authorization: `Bearer ${token}`, ...headers },
    })
  )
}

function refresh(refreshToken: string) {
  return postRefresh(json("/api/runelite/v1/device/refresh", { refreshToken }))
}

describe("using the access token", () => {
  it("authenticates the RuneLite routes as the linked user", async () => {
    const tokens = await linkDevice(fixture.memberAId)

    const response = await eventsWith(tokens.accessToken)

    expect(response.status).toBe(200)
    const events = (await response.json()) as { id: string }[]
    expect(events.map((e) => e.id)).toContain(fixture.eventId)
  })

  it("records when and with which plugin version the device was used", async () => {
    const tokens = await linkDevice(fixture.memberAId)

    await eventsWith(tokens.accessToken, { "X-BingoScape-Plugin": "1.3.0" })

    const device = await db.query.pluginDevices.findFirst({
      where: eq(pluginDevices.id, tokens.device.id),
    })
    expect(device!.lastPluginVersion).toBe("1.3.0")
    expect(device!.lastUsedAt).not.toBeNull()
  })

  it("answers token_expired for an expired access token, so the plugin refreshes", async () => {
    const tokens = await linkDevice(fixture.memberAId)
    await db
      .update(deviceTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(deviceTokens.tokenHash, hashSecret(tokens.accessToken)))

    const response = await eventsWith(tokens.accessToken)

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: "token_expired" })
  })

  it("answers key_unknown for an access token it never issued", async () => {
    const response = await eventsWith("bsa_never-issued")

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: "key_unknown" })
  })
})

describe("POST /api/runelite/v1/device/refresh", () => {
  it("rotates both tokens; the new access token works", async () => {
    const tokens = await linkDevice(fixture.memberAId)

    const response = await refresh(tokens.refreshToken)

    expect(response.status).toBe(200)
    const next = (await response.json()) as Tokens
    expect(next.accessToken).toMatch(/^bsa_/)
    expect(next.refreshToken).not.toBe(tokens.refreshToken)
    expect((await eventsWith(next.accessToken)).status).toBe(200)
  })

  it("revokes the device when a rotated refresh token is used again", async () => {
    const tokens = await linkDevice(fixture.memberAId)
    const next = (await (await refresh(tokens.refreshToken)).json()) as Tokens

    const reuse = await refresh(tokens.refreshToken)

    expect(reuse.status).toBe(400)
    expect(await reuse.json()).toMatchObject({ error: "invalid_grant" })
    const afterReuse = await eventsWith(next.accessToken)
    expect(afterReuse.status).toBe(401)
    expect(await afterReuse.json()).toMatchObject({ code: "key_revoked" })
    expect((await refresh(next.refreshToken)).status).toBe(400)
  })

  it("refuses an unknown refresh token", async () => {
    const response = await refresh("bsr_never-issued")

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: "invalid_grant" })
  })
})

describe("the link page's live status", () => {
  it("goes from waiting for the plugin to connected once the plugin took its tokens", async () => {
    const { deviceCode, userCode } = await startLink()
    signInAs(fixture.memberAId)
    await approveDeviceLink({ userCode })

    expect(await deviceLinkStatus({ userCode })).toEqual({ status: "approved" })
    await pollToken(deviceCode)
    expect(await deviceLinkStatus({ userCode })).toEqual({ status: "connected" })
  })

  it("does not tell another user about someone else's link", async () => {
    const { userCode } = await startLink()
    signInAs(fixture.memberAId)
    await approveDeviceLink({ userCode })

    signInAs(fixture.memberBId)
    expect(await deviceLinkStatus({ userCode })).toEqual({ status: "not_found" })
  })
})

describe("linked devices", () => {
  it("lists the user's devices with their RSN, plugin version and last use", async () => {
    const tokens = await linkDevice(fixture.leaderAId)

    const devices = await listDevicesForUser(fixture.leaderAId)

    expect(devices).toContainEqual(
      expect.objectContaining({
        id: tokens.device.id,
        name: "RuneLite",
        rsn: "Iron Member",
        lastPluginVersion: "1.2.0",
        revokedAt: null,
      })
    )
  })

  it("counts a linked device as connected RuneLite (no 'Connect RuneLite' prompt)", async () => {
    expect(await hasActiveApiKey(fixture.leaderBId)).toBe(false)

    const tokens = await linkDevice(fixture.leaderBId)
    expect(await hasActiveApiKey(fixture.leaderBId)).toBe(true)

    await revokeDevice({ deviceId: tokens.device.id })
    expect(await hasActiveApiKey(fixture.leaderBId)).toBe(false)
  })

  it("stops a device's tokens when the user revokes it", async () => {
    const tokens = await linkDevice(fixture.memberAId)

    expect(await revokeDevice({ deviceId: tokens.device.id })).toEqual({
      success: true,
    })

    const response = await eventsWith(tokens.accessToken)
    expect(await response.json()).toMatchObject({ code: "key_revoked" })
    expect((await refresh(tokens.refreshToken)).status).toBe(400)
  })

  it("does not let a user revoke someone else's device", async () => {
    const tokens = await linkDevice(fixture.memberAId)
    signInAs(fixture.memberBId)

    const result = await revokeDevice({ deviceId: tokens.device.id })

    expect(result.success).toBe(false)
    expect((await eventsWith(tokens.accessToken)).status).toBe(200)
  })
})

function revokeFromPlugin(body: unknown, headers: Record<string, string> = {}) {
  return postRevoke(json("/api/runelite/v1/device/revoke", body, headers))
}

describe("POST /api/runelite/v1/device/revoke (Unlink in the plugin)", () => {
  it("ends the device's link on the server with its refresh token", async () => {
    const tokens = await linkDevice(fixture.memberAId)

    const response = await revokeFromPlugin({ refreshToken: tokens.refreshToken })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ revoked: true })
    const after = await eventsWith(tokens.accessToken)
    expect(await after.json()).toMatchObject({ code: "key_revoked" })
    expect((await refresh(tokens.refreshToken)).status).toBe(400)
    const device = await db.query.pluginDevices.findFirst({
      where: eq(pluginDevices.id, tokens.device.id),
    })
    expect(device!.revokedReason).toBe("plugin")
  })

  it("ends the link with the access token when the plugin has no refresh token", async () => {
    const tokens = await linkDevice(fixture.memberAId)

    const response = await revokeFromPlugin(
      {},
      { Authorization: `Bearer ${tokens.accessToken}` }
    )

    expect(response.status).toBe(200)
    expect((await eventsWith(tokens.accessToken)).status).toBe(401)
  })

  it("still ends the link with an expired access token", async () => {
    const tokens = await linkDevice(fixture.memberAId)
    await db
      .update(deviceTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(deviceTokens.tokenHash, hashSecret(tokens.accessToken)))

    await revokeFromPlugin({}, { Authorization: `Bearer ${tokens.accessToken}` })

    expect((await refresh(tokens.refreshToken)).status).toBe(400)
  })

  it("answers revoked: false for a token it does not know, without saying more", async () => {
    const response = await revokeFromPlugin({ refreshToken: "bsr_never-issued" })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ revoked: false })
  })

  it("refuses a request without any token", async () => {
    const response = await revokeFromPlugin({})

    expect(response.status).toBe(400)
  })
})
