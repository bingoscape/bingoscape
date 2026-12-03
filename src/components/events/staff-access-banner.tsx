import { ShieldCheck } from "lucide-react"

import { EndStaffAccessButton } from "@/components/super-admin/staff-access"
import { getServerAuthSession } from "@/server/auth"
import { getStaffAccessUserIds } from "@/server/queries/staff-access"

/**
 * Shown to a super-admin while they are in the Event through staff access
 * (#268), with a way out. Renders nothing for everybody else.
 */
export async function StaffAccessBanner({ eventId }: { eventId: string }) {
  const session = await getServerAuthSession()
  const userId = session?.user?.id
  if (!userId) return null
  const staff = await getStaffAccessUserIds(eventId)
  if (!staff.includes(userId)) return null

  return (
    <div
      role="status"
      className="border-info/40 bg-info/10 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm"
    >
      <span className="flex items-center gap-2">
        <ShieldCheck aria-hidden="true" className="text-info h-4 w-4" />
        You&apos;re here as super-admin staff.
      </span>
      <EndStaffAccessButton
        eventId={eventId}
        userId={userId}
        label="Leave"
        redirectTo="/super-admin"
        variant="ghost"
      />
    </div>
  )
}
