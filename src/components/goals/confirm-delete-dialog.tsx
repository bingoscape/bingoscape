"use client"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { buttonVariants } from "@/components/ui/button"

/** What the dialog says before a Goal is deleted, in the list and on the canvas. */
export const deleteGoalText = (name: string) => ({
  title: `Delete "${name}"?`,
  description:
    "This removes the goal from the tile, along with any progress teams have recorded for it. This cannot be undone.",
  confirmLabel: "Delete goal",
})

/** Same for a group. */
export const deleteGroupText = (name: string | null) => ({
  title: `Delete group "${name || "Group"}"?`,
  description:
    "Only the group is deleted. The goals and groups inside it are kept and move up to the level above.",
  confirmLabel: "Delete group",
})

interface ConfirmDeleteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: React.ReactNode
  confirmLabel: string
  onConfirm: () => void
  /** Prevent the event to move the focus yourself when the dialog closes. */
  onCloseAutoFocus?: (event: Event) => void
}

/** Asks before something is deleted; the confirm button is visually destructive. */
export function ConfirmDeleteDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  onCloseAutoFocus,
}: ConfirmDeleteDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "destructive" })}
            onClick={onConfirm}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
