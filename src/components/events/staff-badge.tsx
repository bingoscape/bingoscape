import { ShieldCheck } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

interface StaffBadgeProps {
  className?: string
}

/**
 * Marks a super-admin who is in the Event through staff access (#268). Shown
 * to everyone who sees the member, so organizers know who joined from the
 * console.
 */
export function StaffBadge({ className }: StaffBadgeProps) {
  return (
    <Badge
      variant="info"
      className={cn("flex w-fit items-center gap-1", className)}
      title="Bingoscape super-admin with temporary staff access"
    >
      <ShieldCheck aria-hidden="true" className="h-3 w-3" />
      Staff
    </Badge>
  )
}
