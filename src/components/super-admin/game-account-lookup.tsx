"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { formatDistanceToNow } from "date-fns"

import { unlinkGameAccountAsAdmin } from "@/app/actions/super-admin"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"

export interface GameAccountRowView {
  userId: string
  userName: string | null
  runescapeName: string | null
  lastRsn: string | null
  linked: boolean
  lastSeenAt: string
  unlinkedAt: string | null
  unlinkedByName: string | null
}

interface GameAccountLookupProps {
  /** The account hash looked up (`?account=`), or empty. */
  accountHash: string
  /** Null when nothing was looked up. */
  rows: GameAccountRowView[] | null
}

/**
 * Settling a game account dispute: look up a RuneLite account hash, see which
 * Player linked it (and who else played it), and unlink it from that Player.
 */
export function GameAccountLookup({ accountHash, rows }: GameAccountLookupProps) {
  const router = useRouter()
  const { toast } = useToast()
  const [pendingUserId, setPendingUserId] = useState<string | null>(null)

  async function unlink(row: GameAccountRowView) {
    setPendingUserId(row.userId)
    const result = await unlinkGameAccountAsAdmin({
      userId: row.userId,
      accountHash,
    })
    setPendingUserId(null)
    if (result.success) {
      toast({ title: "Unlinked", description: `${row.userName ?? "The player"} no longer has this account linked.` })
      router.refresh()
    } else {
      toast({
        title: "Could not unlink",
        description: result.error,
        variant: "destructive",
      })
    }
  }

  return (
    <section aria-labelledby="game-account-heading" className="mt-10 space-y-4">
      <div>
        <h2 id="game-account-heading" className="text-lg font-semibold">
          Game account
        </h2>
        <p className="text-muted-foreground text-sm">
          Look up a RuneLite account hash to see which player linked it, and
          unlink it to settle a dispute. Past submissions are not changed.
        </p>
      </div>
      <form
        action="/super-admin/runelite"
        method="get"
        className="flex flex-wrap items-end gap-2"
      >
        <div className="grid gap-1.5">
          <Label htmlFor="account-hash">Account hash</Label>
          <Input
            id="account-hash"
            name="account"
            defaultValue={accountHash}
            inputMode="numeric"
            autoComplete="off"
            className="w-64 font-mono"
            required
          />
        </div>
        <Button type="submit" variant="outline">
          Look up
        </Button>
      </form>
      {rows === null ? null : rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No player has played this account with the plugin.
        </p>
      ) : (
        <ul className="divide-y rounded border">
          {rows.map((row) => (
            <li
              key={row.userId}
              className="flex flex-wrap items-center justify-between gap-2 p-3"
            >
              <div>
                <div className="font-medium">
                  {row.userName ?? "Unknown player"}
                  {row.runescapeName ? (
                    <span className="text-muted-foreground"> ({row.runescapeName})</span>
                  ) : null}
                </div>
                <p className="text-muted-foreground text-xs">
                  Last name {row.lastRsn ?? "unknown"} · last seen{" "}
                  {formatDistanceToNow(new Date(row.lastSeenAt), { addSuffix: true })}
                  {row.unlinkedAt
                    ? ` · unlinked ${formatDistanceToNow(new Date(row.unlinkedAt), { addSuffix: true })} by ${row.unlinkedByName ?? "a deleted user"}`
                    : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={row.linked ? "secondary" : "outline"}>
                  {row.linked ? "Linked" : "Seen"}
                </Badge>
                {row.linked ? (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pendingUserId === row.userId}
                        aria-label={`Unlink from ${row.userName ?? "player"}`}
                      >
                        Unlink…
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          Unlink this account from {row.userName ?? "the player"}?
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          Their next drops from it wait for a reviewer, and
                          another player can link it. The unlink is recorded
                          with your name.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <Button variant="destructive" onClick={() => unlink(row)}>
                          Unlink
                        </Button>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
