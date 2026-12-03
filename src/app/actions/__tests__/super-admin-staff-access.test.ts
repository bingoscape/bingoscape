/**
 * @jest-environment node
 *
 * Staff access (#268): a super-admin joins an Event as admin from the console
 * and leaves again. Real Postgres, each test rolls back.
 */
import { and, eq } from "drizzle-orm"

import {
  transferEventOwnership,
  updateParticipantRole,
} from "@/app/actions/events"
import { getNotifications } from "@/app/actions/notifications"
import {
  joinEventAsAdmin,
  leaveEventStaffAccess,
  updateEventParticipantRole,
} from "@/app/actions/super-admin"
import { checkSuperAdmin } from "@/lib/super-admin"
import { getServerAuthSession } from "@/server/auth"
import { withDb } from "@/lib/test-utils"
import { db } from "@/server/db"
import {
  adminAuditLog,
  clans,
  eventAuditLog,
  eventBuyIns,
  eventParticipants,
  events,
  roleChangeLog,
  teamMembers,
  teams,
  users,
} from "@/server/db/schema"
import { expectFailure } from "@/server/__tests__/helpers/expect-failure"
import {
  EVENT_LIST_CONFIG,
  listActiveStaffAccess,
  listEvents,
} from "@/server/super-admin/queries"
import { parseListParams } from "@/lib/admin-list-params"
import { getStaffAccessUserIds } from "@/server/queries/staff-access"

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
const session = getServerAuthSession as jest.Mock
const signInAs = (id: string) => session.mockResolvedValue({ user: { id } })
const DAY_MS = 24 * 60 * 60 * 1000

const NAMES = [
  "owner",
  "admin",
  "manager",
  "player",
  "staff",
  "outsider",
] as const
type Name = (typeof NAMES)[number]

async function seed() {
  const suffix = Math.random().toString(36).slice(2)
  const created = await db
    .insert(users)
    .values(NAMES.map((n) => ({ name: n, email: `${n}-${suffix}@staff.test` })))
    .returning({ id: users.id, email: users.email })
  const id = Object.fromEntries(
    NAMES.map((n) => [
      n,
      created.find((u) => u.email === `${n}-${suffix}@staff.test`)!.id,
    ])
  ) as Record<Name, string>

  const [event] = await db
    .insert(events)
    .values({
      title: `Staff ${suffix}`,
      startDate: new Date(Date.now() + DAY_MS),
      endDate: new Date(Date.now() + 2 * DAY_MS),
      creatorId: id.owner,
    })
    .returning({ id: events.id })
  await db.insert(eventParticipants).values([
    { eventId: event!.id, userId: id.owner, role: "admin" },
    { eventId: event!.id, userId: id.admin, role: "admin" },
    { eventId: event!.id, userId: id.manager, role: "management" },
    { eventId: event!.id, userId: id.player, role: "participant" },
  ])
  return { id, eventId: event!.id }
}

const signInAsSuperAdmin = (adminId: string) =>
  mockCheck.mockResolvedValue({
    ok: true,
    admin: { adminId, email: "root@staff.test" },
  })

const roleOf = async (eventId: string, userId: string) =>
  (
    await db.query.eventParticipants.findFirst({
      where: and(
        eq(eventParticipants.eventId, eventId),
        eq(eventParticipants.userId, userId)
      ),
    })
  )?.role ?? null

const staffAccessOf = async (eventId: string, userId: string) =>
  (await listActiveStaffAccess()).find(
    (s) => s.eventId === eventId && s.userId === userId
  ) ?? null

beforeEach(() => jest.clearAllMocks())

describe("joinEventAsAdmin", () => {
  it("adds a non-member as admin with staff access", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.staff)

      expect(await joinEventAsAdmin({ eventId: f.eventId })).toMatchObject({
        success: true,
      })

      expect(await roleOf(f.eventId, f.id.staff)).toBe("admin")
      expect(await staffAccessOf(f.eventId, f.id.staff)).toMatchObject({
        previousRole: null,
      })
    })
  })

  it.each(["participant", "management"] as const)(
    "promotes a %s to admin and keeps the previous role",
    async (role) => {
      await withDb(async () => {
        const f = await seed()
        await db
          .insert(eventParticipants)
          .values({ eventId: f.eventId, userId: f.id.staff, role })
        signInAsSuperAdmin(f.id.staff)

        expect(await joinEventAsAdmin({ eventId: f.eventId })).toMatchObject({
          success: true,
          data: { alreadyAdmin: false },
        })

        expect(await roleOf(f.eventId, f.id.staff)).toBe("admin")
        expect(await staffAccessOf(f.eventId, f.id.staff)).toMatchObject({
          previousRole: role,
        })
      })
    }
  )

  it("skips approval, registration window, lock, end, privacy and clan rules", async () => {
    await withDb(async () => {
      const f = await seed()
      const [clan] = await db
        .insert(clans)
        .values({ name: `Closed ${f.eventId}`, ownerId: f.id.owner })
        .returning({ id: clans.id })
      await db
        .update(events)
        .set({
          requiresApproval: true,
          registrationDeadline: new Date(Date.now() - 3 * DAY_MS),
          startDate: new Date(Date.now() - 2 * DAY_MS),
          endDate: new Date(Date.now() - DAY_MS),
          locked: true,
          public: false,
          clanId: clan!.id,
        })
        .where(eq(events.id, f.eventId))
      signInAsSuperAdmin(f.id.staff)

      expect(await joinEventAsAdmin({ eventId: f.eventId })).toMatchObject({
        success: true,
      })
      expect(await roleOf(f.eventId, f.id.staff)).toBe("admin")
    })
  })

  it("refuses an Event that does not exist", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.staff)
      await expectFailure(
        joinEventAsAdmin({ eventId: "00000000-0000-4000-8000-000000000000" }),
        "Event not found",
        "not_found"
      )
    })
  })

  it("is a no-op for an admin and says so", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.admin)

      expect(await joinEventAsAdmin({ eventId: f.eventId })).toMatchObject({
        success: true,
        data: { alreadyAdmin: true },
      })

      expect(await roleOf(f.eventId, f.id.admin)).toBe("admin")
      expect(await staffAccessOf(f.eventId, f.id.admin)).toBeNull()
    })
  })
})

describe("leaveEventStaffAccess", () => {
  it("restores the previous role and keeps the team place and buy-ins", async () => {
    await withDb(async () => {
      const f = await seed()
      const [row] = await db
        .insert(eventParticipants)
        .values({ eventId: f.eventId, userId: f.id.staff, role: "participant" })
        .returning({ id: eventParticipants.id })
      const [team] = await db
        .insert(teams)
        .values({ eventId: f.eventId, name: "Team" })
        .returning({ id: teams.id })
      await db
        .insert(teamMembers)
        .values({ teamId: team!.id, eventId: f.eventId, userId: f.id.staff })
      await db
        .insert(eventBuyIns)
        .values({ eventParticipantId: row!.id, amount: 1_000_000 })
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId })

      expect(
        await leaveEventStaffAccess({ eventId: f.eventId, userId: f.id.staff })
      ).toMatchObject({ success: true })

      expect(await roleOf(f.eventId, f.id.staff)).toBe("participant")
      expect(await staffAccessOf(f.eventId, f.id.staff)).toBeNull()
      expect(
        await db.query.teamMembers.findFirst({
          where: eq(teamMembers.userId, f.id.staff),
        })
      ).toMatchObject({ teamId: team!.id })
      expect(
        await db.query.eventBuyIns.findFirst({
          where: eq(eventBuyIns.eventParticipantId, row!.id),
        })
      ).toMatchObject({ amount: 1_000_000 })
    })
  })

  it("removes the membership when there was no previous role", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId })

      expect(
        await leaveEventStaffAccess({ eventId: f.eventId, userId: f.id.staff })
      ).toMatchObject({ success: true })

      expect(await roleOf(f.eventId, f.id.staff)).toBeNull()
      expect(await staffAccessOf(f.eventId, f.id.staff)).toBeNull()
    })
  })

  it("lets another super-admin end someone's staff access", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId })

      signInAsSuperAdmin(f.id.outsider)
      expect(
        await leaveEventStaffAccess({ eventId: f.eventId, userId: f.id.staff })
      ).toMatchObject({ success: true })
      expect(await roleOf(f.eventId, f.id.staff)).toBeNull()
    })
  })

  it("is refused while the staff admin is the last admin", async () => {
    await withDb(async () => {
      const f = await seed()
      // An Event whose creator account is gone and that has no other admin.
      await db
        .update(events)
        .set({ creatorId: null })
        .where(eq(events.id, f.eventId))
      await db
        .update(eventParticipants)
        .set({ role: "management" })
        .where(eq(eventParticipants.eventId, f.eventId))
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId })

      await expectFailure(
        leaveEventStaffAccess({ eventId: f.eventId, userId: f.id.staff }),
        "Promote an organizer to admin first",
        "conflict"
      )
      expect(await roleOf(f.eventId, f.id.staff)).toBe("admin")
      expect(await staffAccessOf(f.eventId, f.id.staff)).not.toBeNull()
    })
  })

  it("is refused for a membership without staff access", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.staff)
      await expectFailure(
        leaveEventStaffAccess({ eventId: f.eventId, userId: f.id.admin }),
        "Staff access not found",
        "not_found"
      )
      expect(await roleOf(f.eventId, f.id.admin)).toBe("admin")
    })
  })
})

describe("a later role change", () => {
  it("by an organizer makes the staff access an ordinary membership", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId })

      signInAs(f.id.owner)
      expect(
        await updateParticipantRole(f.eventId, f.id.staff, "management")
      ).toEqual({ success: true })

      expect(await roleOf(f.eventId, f.id.staff)).toBe("management")
      expect(await staffAccessOf(f.eventId, f.id.staff)).toBeNull()
    })
  })

  it("an ownership transfer makes the staff access an ordinary membership", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId })

      signInAs(f.id.owner)
      expect(await transferEventOwnership(f.eventId, f.id.staff)).toEqual({
        success: true,
      })

      expect(await roleOf(f.eventId, f.id.staff)).toBe("admin")
      expect(await staffAccessOf(f.eventId, f.id.staff)).toBeNull()
    })
  })

  it("from the console makes the staff access an ordinary membership", async () => {
    await withDb(async () => {
      const f = await seed()
      await db
        .insert(eventParticipants)
        .values({ eventId: f.eventId, userId: f.id.staff, role: "participant" })
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId })

      signInAsSuperAdmin(f.id.outsider)
      expect(
        await updateEventParticipantRole(f.eventId, f.id.staff, "management")
      ).toMatchObject({ success: true })

      expect(await roleOf(f.eventId, f.id.staff)).toBe("management")
      expect(await staffAccessOf(f.eventId, f.id.staff)).toBeNull()
      await expectFailure(
        leaveEventStaffAccess({ eventId: f.eventId, userId: f.id.staff }),
        "Staff access not found"
      )
    })
  })
})

describe("guard and audit", () => {
  it("refuses a caller who is not a super-admin", async () => {
    await withDb(async () => {
      const f = await seed()
      mockCheck.mockResolvedValue({ ok: false, userId: f.id.player })

      await expectFailure(
        joinEventAsAdmin({ eventId: f.eventId }),
        "Forbidden",
        "forbidden"
      )
      await expectFailure(
        leaveEventStaffAccess({ eventId: f.eventId, userId: f.id.admin }),
        "Forbidden",
        "forbidden"
      )
      expect(await roleOf(f.eventId, f.id.player)).toBe("participant")
      expect(await roleOf(f.eventId, f.id.admin)).toBe("admin")
    })
  })

  it("writes the admin audit, the role ledger and the Event audit", async () => {
    await withDb(async () => {
      const f = await seed()
      await db
        .insert(eventParticipants)
        .values({ eventId: f.eventId, userId: f.id.staff, role: "management" })
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({
        eventId: f.eventId,
        notifyOrganizers: false,
        reason: "ticket #42",
      })
      await leaveEventStaffAccess({ eventId: f.eventId, userId: f.id.staff })

      const adminRows = await db
        .select()
        .from(adminAuditLog)
        .where(eq(adminAuditLog.targetId, f.eventId))
      // One test transaction: created_at ties, so the order is not asserted.
      expect(adminRows).toHaveLength(2)
      expect(adminRows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: "event.join_as_admin",
            outcome: "success",
            actorId: f.id.staff,
            targetType: "event",
            before: { userId: f.id.staff, role: "management" },
            after: expect.objectContaining({ notifyOrganizers: false }),
            reason: "ticket #42",
          }),
          expect.objectContaining({
            action: "event.leave_staff_access",
            outcome: "success",
            before: { userId: f.id.staff, role: "admin" },
            after: { userId: f.id.staff, role: "management" },
          }),
        ])
      )

      const ledger = await db
        .select()
        .from(roleChangeLog)
        .where(
          and(
            eq(roleChangeLog.scopeId, f.eventId),
            eq(roleChangeLog.subjectUserId, f.id.staff),
            eq(roleChangeLog.action, "change")
          )
        )
        .orderBy(roleChangeLog.seq)
      expect(ledger).toMatchObject([
        {
          oldRole: "management",
          newRole: "admin",
          source: "system",
          actorUserId: f.id.staff,
          reason: expect.stringContaining("super-admin joined from console"),
        },
        { oldRole: "admin", newRole: "management", source: "system" },
      ])

      const eventRows = await db
        .select()
        .from(eventAuditLog)
        .where(
          and(
            eq(eventAuditLog.eventId, f.eventId),
            eq(eventAuditLog.targetId, f.id.staff)
          )
        )
      expect(eventRows).toHaveLength(2)
      expect(eventRows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: "event.member.change",
            after: { role: "admin" },
          }),
          expect.objectContaining({
            action: "event.member.change",
            after: { role: "management" },
          }),
        ])
      )
    })
  })
})

describe("organizer notifications", () => {
  const unreadFor = async (userId: string) => {
    signInAs(userId)
    return getNotifications(userId)
  }

  it("notifies the owner, admins and management by default", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId })

      for (const organizer of [f.id.owner, f.id.admin, f.id.manager]) {
        expect(await unreadFor(organizer)).toEqual([
          expect.objectContaining({
            eventId: f.eventId,
            message: expect.stringContaining("staff access"),
            isRead: false,
          }),
        ])
      }
      expect(await unreadFor(f.id.player)).toEqual([])
      expect(await unreadFor(f.id.staff)).toEqual([])
    })
  })

  it("notifies nobody when the super-admin unchecks it", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId, notifyOrganizers: false })

      expect(await unreadFor(f.id.owner)).toEqual([])
      expect(await unreadFor(f.id.manager)).toEqual([])
    })
  })

  it("notifies nobody when the super-admin was already an admin", async () => {
    await withDb(async () => {
      const f = await seed()
      signInAsSuperAdmin(f.id.admin)
      await joinEventAsAdmin({ eventId: f.eventId })

      expect(await unreadFor(f.id.owner)).toEqual([])
    })
  })
})

describe("console events list", () => {
  it("filters to Events with open staff access and counts them", async () => {
    await withDb(async () => {
      const f = await seed()
      const other = await seed()
      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId })

      const params = parseListParams(
        { filter: "staff", q: "Staff" },
        EVENT_LIST_CONFIG
      )
      const ids = (await listEvents(params)).rows.map((r) => r.id)
      expect(ids).toContain(f.eventId)
      expect(ids).not.toContain(other.eventId)

      const all = await listEvents(
        parseListParams({ q: "Staff" }, EVENT_LIST_CONFIG)
      )
      const countOf = (id: string) =>
        all.rows.find((r) => r.id === id)?.staffAccessCount
      expect(countOf(f.eventId)).toBe(1)
      expect(countOf(other.eventId)).toBe(0)
    })
  })
})

describe("Event page", () => {
  it("knows who is in the Event through staff access", async () => {
    await withDb(async () => {
      const f = await seed()
      expect(await getStaffAccessUserIds(f.eventId)).toEqual([])

      signInAsSuperAdmin(f.id.staff)
      await joinEventAsAdmin({ eventId: f.eventId })
      expect(await getStaffAccessUserIds(f.eventId)).toEqual([f.id.staff])

      await leaveEventStaffAccess({ eventId: f.eventId, userId: f.id.staff })
      expect(await getStaffAccessUserIds(f.eventId)).toEqual([])
    })
  })
})
