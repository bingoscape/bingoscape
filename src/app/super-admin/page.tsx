import type { Metadata } from "next"
import {
  Calendar,
  CalendarClock,
  Radio,
  Shield,
  ShieldAlert,
  Users,
} from "lucide-react"

import Link from "next/link"
import { formatDistanceToNow } from "date-fns"

import { UserLink } from "@/components/super-admin/admin-links"
import { EmptyNote, ListSection } from "@/components/super-admin/entity-lists"
import { PageHeader } from "@/components/super-admin/page-header"
import { EndStaffAccessButton } from "@/components/super-admin/staff-access"
import { Stat } from "@/components/super-admin/stat"
import { eventRoleLabel } from "@/lib/authz/roles"
import { requireSuperAdmin } from "@/lib/super-admin"
import {
  getSuperAdminOverview,
  listActiveStaffAccess,
} from "@/server/super-admin/queries"

export const metadata: Metadata = { title: "Overview - Super admin" }

export default async function SuperAdminOverviewPage() {
  const [overview, staffAccess, self] = await Promise.all([
    getSuperAdminOverview(),
    listActiveStaffAccess(),
    requireSuperAdmin(),
  ])

  return (
    <>
      <PageHeader
        title="Super admin"
        description="Platform totals. Each number opens the list behind it."
      />
      <h2 className="sr-only">Platform totals</h2>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <li>
          <Stat
            label="Users"
            value={overview.users}
            icon={Users}
            href="/super-admin/users"
          />
        </li>
        <li>
          <Stat
            label="Clans"
            value={overview.clans}
            icon={Shield}
            href="/super-admin/clans"
          />
        </li>
        <li>
          <Stat
            label="Events"
            value={overview.events}
            icon={Calendar}
            href="/super-admin/events"
          />
        </li>
        <li>
          <Stat
            label="Live events"
            value={overview.liveEvents}
            icon={Radio}
            href="/super-admin/events?filter=live"
          />
        </li>
        <li>
          <Stat
            label="Upcoming events"
            value={overview.upcomingEvents}
            icon={CalendarClock}
            href="/super-admin/events?filter=upcoming"
          />
        </li>
        <li>
          <Stat
            label="Clans without an owner"
            value={overview.clansWithoutOwner}
            icon={ShieldAlert}
            href="/super-admin/clans?filter=no-owner"
          />
        </li>
      </ul>

      <div className="mt-8">
        <ListSection title="Active staff access" count={staffAccess.length}>
          {staffAccess.length === 0 ? (
            <EmptyNote>No super-admin is in an Event as staff.</EmptyNote>
          ) : (
            <ul className="space-y-2">
              {staffAccess.map((access) => (
                <li
                  key={`${access.eventId}:${access.userId}`}
                  className="osrs-panel-inset flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-sm px-3 py-2"
                >
                  <div className="min-w-0 text-sm">
                    <UserLink user={access.user} /> in{" "}
                    <Link
                      href={`/super-admin/events/${access.eventId}`}
                      className="focus-visible:ring-ring rounded-sm font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-hidden"
                    >
                      {access.eventTitle}
                    </Link>
                    <div className="text-muted-foreground text-xs">
                      Open for{" "}
                      <time dateTime={access.since.toISOString()}>
                        {formatDistanceToNow(access.since)}
                      </time>
                      {" · "}
                      {access.previousRole
                        ? `goes back to ${eventRoleLabel(access.previousRole)}`
                        : "was not a member"}
                    </div>
                  </div>
                  <EndStaffAccessButton
                    eventId={access.eventId}
                    userId={access.userId}
                    label={access.userId === self.adminId ? "Leave" : "Revoke"}
                  />
                </li>
              ))}
            </ul>
          )}
        </ListSection>
      </div>
    </>
  )
}
