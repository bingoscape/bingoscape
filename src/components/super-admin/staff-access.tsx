"use client"

import { useId, useState } from "react"
import type React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { LogOut, ShieldCheck } from "lucide-react"

import {
  joinEventAsAdmin,
  leaveEventStaffAccess,
} from "@/app/actions/super-admin"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { FormError } from "./admin-form-field"

const GENERIC_FAILURE = "The request failed. Nothing was changed."

interface JoinAsAdminDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  event: { id: string; title: string }
}

/**
 * Confirms joining an Event as admin (staff access, #268). On success the
 * super-admin lands on the Event page.
 */
export function JoinAsAdminDialog({
  open,
  onOpenChange,
  event,
}: JoinAsAdminDialogProps) {
  const [pending, setPending] = useState(false)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending && !next) return
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
            Join as admin
          </DialogTitle>
          <DialogDescription>
            You join {event.title} as an admin with staff access.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the form resets every time. */}
        {open ? (
          <JoinAsAdminForm
            event={event}
            pending={pending}
            setPending={setPending}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function JoinAsAdminForm({
  event,
  pending,
  setPending,
  onCancel,
}: {
  event: { id: string; title: string }
  pending: boolean
  setPending: (pending: boolean) => void
  onCancel: () => void
}) {
  const router = useRouter()
  const { toast } = useToast()
  const [notify, setNotify] = useState(true)
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [alreadyAdmin, setAlreadyAdmin] = useState(false)
  const notifyId = useId()
  const reasonId = useId()

  const handleSubmit = async (formEvent: React.FormEvent) => {
    formEvent.preventDefault()
    if (pending) return
    setPending(true)
    setError(null)
    try {
      const result = await joinEventAsAdmin({
        eventId: event.id,
        notifyOrganizers: notify,
        reason: reason.trim() || null,
      })
      if (!result.success) {
        setError(result.error)
        toast({
          title: "Could not join the event",
          description: result.error,
          variant: "destructive",
        })
        return
      }
      if (result.data?.alreadyAdmin) {
        setAlreadyAdmin(true)
        return
      }
      toast({
        title: "Joined as admin",
        description: `You have staff access to ${event.title}.`,
      })
      router.push(`/events/${event.id}`)
    } catch {
      setError(GENERIC_FAILURE)
      toast({
        title: "Could not join the event",
        description: GENERIC_FAILURE,
        variant: "destructive",
      })
    } finally {
      setPending(false)
    }
  }

  if (alreadyAdmin) {
    return (
      <div className="space-y-4 text-sm">
        <p>You are already an admin of {event.title}. Nothing was changed.</p>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Close
          </Button>
          <Button asChild>
            <Link href={`/events/${event.id}`}>Open event</Link>
          </Button>
        </DialogFooter>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 text-sm">
      <ul className="text-muted-foreground list-disc space-y-1 pl-5">
        <li>
          You get a real admin membership. If you are already a participant or
          management, you are promoted and your role comes back when you leave.
        </li>
        <li>
          Approval, registration window, lock, end date, privacy and clan rules
          do not apply.
        </li>
        <li>You do not become the owner: owner-only actions stay blocked.</li>
        <li>
          Organizers see a &quot;Staff&quot; badge next to you until you leave.
        </li>
      </ul>
      <div className="flex items-start gap-3">
        <Checkbox
          id={notifyId}
          checked={notify}
          onCheckedChange={(checked) => setNotify(checked === true)}
          disabled={pending}
        />
        <Label htmlFor={notifyId} className="leading-snug">
          Notify the organizers (owner, admins and management)
        </Label>
      </div>
      <div className="space-y-2">
        <Label htmlFor={reasonId}>Reason (optional)</Label>
        <Textarea
          id={reasonId}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. a ticket link"
          maxLength={500}
          rows={2}
          disabled={pending}
        />
        <p className="text-muted-foreground text-xs">
          Kept in the audit log only.
        </p>
      </div>
      <FormError message={error} />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={pending}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Joining…" : "Join as admin"}
        </Button>
      </DialogFooter>
    </form>
  )
}

interface EndStaffAccessButtonProps {
  eventId: string
  userId: string
  /** "Leave" for one's own staff access, "Revoke" for someone else's. */
  label: string
  /** Where to go afterwards; stays on the page (refreshed) when unset. */
  redirectTo?: string
  variant?: "outline" | "ghost"
}

/** Ends a staff access: restores the previous role or removes the row. */
export function EndStaffAccessButton({
  eventId,
  userId,
  label,
  redirectTo,
  variant = "outline",
}: EndStaffAccessButtonProps) {
  const router = useRouter()
  const { toast } = useToast()
  const [pending, setPending] = useState(false)

  const handleClick = async () => {
    setPending(true)
    try {
      const result = await leaveEventStaffAccess({ eventId, userId })
      if (!result.success) {
        toast({
          title: "Could not end staff access",
          description: result.error,
          variant: "destructive",
        })
        return
      }
      toast({ title: "Staff access ended" })
      if (redirectTo) router.push(redirectTo)
      else router.refresh()
    } catch {
      toast({
        title: "Could not end staff access",
        description: GENERIC_FAILURE,
        variant: "destructive",
      })
    } finally {
      setPending(false)
    }
  }

  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      onClick={handleClick}
      disabled={pending}
    >
      <LogOut aria-hidden="true" />
      {pending ? "Ending…" : label}
    </Button>
  )
}
