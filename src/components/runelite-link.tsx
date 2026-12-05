"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { formatDistanceToNow } from "date-fns"
import {
  CheckCircle2,
  Loader2,
  Monitor,
  TriangleAlert,
  XCircle,
} from "lucide-react"

import {
  approveDeviceLink,
  denyDeviceLink,
  deviceLinkStatus,
  linkGameAccount,
  revokeDevice,
  unlinkGameAccount,
} from "@/app/actions/runelite-link"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "@/hooks/use-toast"
import { rsnMatches } from "@/lib/rsn"

interface DeviceCodeFormProps {
  defaultCode?: string
  /** Shown above the field, e.g. when a typed code was not found. */
  error?: string | null
}

/** Where the user types the code RuneLite shows. A plain GET form: no JS needed. */
export function DeviceCodeForm({ defaultCode, error }: DeviceCodeFormProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Enter the code from RuneLite</CardTitle>
        <CardDescription>
          In RuneLite, open the BingoScape panel and press &ldquo;Link
          account&rdquo;. It shows a code like K7Q-4MX.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <Alert variant="destructive" className="mb-4">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <form
          action="/profile/runelite"
          method="get"
          className="flex flex-wrap items-end gap-2"
        >
          <div className="grid gap-1.5">
            <Label htmlFor="device-code">Code</Label>
            <Input
              id="device-code"
              name="code"
              defaultValue={defaultCode}
              placeholder="K7Q-4MX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="w-40 font-mono text-lg tracking-widest uppercase"
              required
            />
          </div>
          <Button type="submit">Continue</Button>
        </form>
      </CardContent>
    </Card>
  )
}

export interface PendingLinkView {
  userCode: string
  deviceName: string | null
  rsn: string | null
  pluginVersion: string | null
}

interface DeviceLinkApprovalProps {
  link: PendingLinkView
  /** The RSN on the user's profile; the plugin's RSN is offered when it differs. */
  profileRsn: string | null
  /**
   * Where the link stands when the page renders: after Approve or Deny (and
   * on reload) the screen keeps showing that outcome.
   */
  state?: "pending" | "approved" | "connected" | "denied"
  /** How often the page asks whether RuneLite picked up the link. */
  pollMs?: number
}

const INITIAL_PHASE = {
  pending: "deciding",
  approved: "waiting",
  connected: "connected",
  denied: "denied",
} as const

type Phase =
  | "deciding"
  | "submitting"
  | "waiting"
  | "connected"
  | "denied"
  | "expired"

/**
 * The approval screen: what is being linked and what it may do, then a live
 * "waiting for RuneLite" until the plugin picked up its tokens.
 */
export function DeviceLinkApproval({
  link,
  profileRsn,
  state = "pending",
  pollMs = 2000,
}: DeviceLinkApprovalProps) {
  const router = useRouter()
  const offerRsn = !!link.rsn && !rsnMatches(link.rsn, profileRsn)
  // Without a profile RSN, using the game account's name is the obvious choice.
  const [useRsn, setUseRsn] = useState(offerRsn && !profileRsn)
  const [phase, setPhase] = useState<Phase>(INITIAL_PHASE[state])
  const [error, setError] = useState<string | null>(null)

  const checkStatus = useCallback(async () => {
    const { status } = await deviceLinkStatus({ userCode: link.userCode })
    if (status === "connected") {
      setPhase("connected")
      router.refresh()
    } else if (status === "expired" || status === "not_found") {
      setPhase("expired")
    }
  }, [link.userCode, router])

  useEffect(() => {
    if (phase !== "waiting") return
    const timer = setInterval(() => {
      void checkStatus()
    }, pollMs)
    return () => clearInterval(timer)
  }, [phase, pollMs, checkStatus])

  async function approve() {
    setPhase("submitting")
    setError(null)
    const result = await approveDeviceLink({
      userCode: link.userCode,
      useRsn: offerRsn && useRsn,
    })
    if (result.success) {
      setPhase("waiting")
    } else {
      setPhase("deciding")
      setError(result.error ?? "Could not link RuneLite")
    }
  }

  async function deny() {
    setPhase("submitting")
    const result = await denyDeviceLink({ userCode: link.userCode })
    if (result.success) {
      setPhase("denied")
    } else {
      setPhase("deciding")
      setError(result.error ?? "Could not deny the link")
    }
  }

  if (phase === "connected") {
    return (
      <Alert>
        <CheckCircle2 className="h-4 w-4" />
        <AlertTitle>RuneLite is connected</AlertTitle>
        <AlertDescription>
          The BingoScape panel in RuneLite now shows your events. You can close
          this page.
        </AlertDescription>
      </Alert>
    )
  }
  if (phase === "denied") {
    return (
      <Alert>
        <XCircle className="h-4 w-4" />
        <AlertTitle>RuneLite was not linked</AlertTitle>
        <AlertDescription>
          The plugin stops waiting. Start again from RuneLite if this was a
          mistake.
        </AlertDescription>
      </Alert>
    )
  }
  if (phase === "expired") {
    return (
      <Alert variant="destructive">
        <AlertTitle>The code expired</AlertTitle>
        <AlertDescription>
          Press &ldquo;Link account&rdquo; in RuneLite again for a new code.
        </AlertDescription>
      </Alert>
    )
  }
  if (phase === "waiting") {
    return (
      <Alert>
        <Loader2 className="h-4 w-4 animate-spin" />
        <AlertTitle>Approved. Waiting for RuneLite…</AlertTitle>
        <AlertDescription>
          Keep RuneLite open; it connects within a few seconds.
        </AlertDescription>
      </Alert>
    )
  }

  const busy = phase === "submitting"
  return (
    <Card>
      <CardHeader>
        <CardTitle>Link RuneLite to your account?</CardTitle>
        <CardDescription>
          Only approve if RuneLite on your computer shows this code:
        </CardDescription>
        <p className="font-mono text-3xl font-semibold tracking-widest">
          {link.userCode}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Device</dt>
          <dd>{link.deviceName ?? "RuneLite"}</dd>
          <dt className="text-muted-foreground">Game account</dt>
          <dd>{link.rsn ?? "Not logged in"}</dd>
          {link.pluginVersion ? (
            <>
              <dt className="text-muted-foreground">Plugin version</dt>
              <dd>{link.pluginVersion}</dd>
            </>
          ) : null}
        </dl>
        <div className="text-sm">
          <p className="font-medium">The plugin will be able to:</p>
          <ul className="text-muted-foreground list-disc pl-5">
            <li>see your events, teams and boards</li>
            <li>submit drops and screenshots for your team</li>
          </ul>
        </div>
        {offerRsn ? (
          <div className="flex items-center gap-2">
            <Checkbox
              id="use-rsn"
              checked={useRsn}
              onCheckedChange={(checked) => setUseRsn(checked === true)}
            />
            <Label htmlFor="use-rsn" className="font-normal">
              Use {link.rsn} as the RSN on my profile
              {profileRsn ? ` (now ${profileRsn})` : ""}
            </Label>
          </div>
        ) : null}
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
      <CardFooter className="gap-2">
        <Button onClick={approve} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Approve
        </Button>
        <Button variant="outline" onClick={deny} disabled={busy}>
          Deny
        </Button>
      </CardFooter>
    </Card>
  )
}

export interface LinkedDeviceView {
  id: string
  name: string
  rsn: string | null
  lastPluginVersion: string | null
  lastUsedAt: string | null
  createdAt: string
  revokedAt: string | null
}

/** The user's linked RuneLite clients with an unlink button each. */
export function LinkedDevicesList({ devices }: { devices: LinkedDeviceView[] }) {
  const router = useRouter()
  const [pendingId, setPendingId] = useState<string | null>(null)
  const active = devices.filter((d) => !d.revokedAt)

  async function unlink(device: LinkedDeviceView) {
    setPendingId(device.id)
    const result = await revokeDevice({ deviceId: device.id })
    setPendingId(null)
    if (result.success) {
      toast({ title: "Unlinked", description: `${device.name} is no longer linked.` })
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
    <Card>
      <CardHeader>
        <CardTitle>Linked RuneLite clients</CardTitle>
        <CardDescription>
          Unlink a client you no longer use; it stops working at once.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {active.length === 0 ? (
          <p className="text-muted-foreground text-sm">No RuneLite linked yet.</p>
        ) : (
          <ul className="divide-y">
            {active.map((device) => (
              <li
                key={device.id}
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <div className="flex items-center gap-3">
                  <Monitor className="text-muted-foreground h-5 w-5" />
                  <div>
                    <div className="font-medium">
                      {device.name}
                      {device.rsn ? (
                        <Badge variant="secondary" className="ml-2">
                          {device.rsn}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="text-muted-foreground text-xs">
                      Linked{" "}
                      {formatDistanceToNow(new Date(device.createdAt), {
                        addSuffix: true,
                      })}
                      {device.lastUsedAt
                        ? ` · last used ${formatDistanceToNow(new Date(device.lastUsedAt), { addSuffix: true })}`
                        : ""}
                      {device.lastPluginVersion
                        ? ` · plugin ${device.lastPluginVersion}`
                        : ""}
                    </p>
                  </div>
                </div>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pendingId === device.id}
                      aria-label={`Unlink ${device.name}`}
                    >
                      Unlink…
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Unlink {device.name}?</AlertDialogTitle>
                      <AlertDialogDescription>
                        The plugin on that computer stops working until you
                        link it again.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <Button variant="destructive" onClick={() => unlink(device)}>
                        Unlink
                      </Button>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

export interface GameAccountView {
  accountHash: string
  lastRsn: string | null
  linked: boolean
  /** Linked to another player, so this player cannot link it. */
  claimed: boolean
  lastSeenAt: string
}

/**
 * The game accounts the plugin reported for this user, each with a link or
 * unlink button. Drops from a linked account can be auto-approved; drops from
 * accounts that are not linked wait for a reviewer.
 */
export function GameAccountsList({ accounts }: { accounts: GameAccountView[] }) {
  const router = useRouter()
  const [pendingHash, setPendingHash] = useState<string | null>(null)

  async function change(account: GameAccountView, link: boolean) {
    const name = account.lastRsn ?? "The account"
    setPendingHash(account.accountHash)
    const action = link ? linkGameAccount : unlinkGameAccount
    const result = await action({ accountHash: account.accountHash })
    setPendingHash(null)
    if (result.success) {
      toast({
        title: link ? "Linked" : "Unlinked",
        description: link
          ? `Drops from ${name} can now be approved automatically.`
          : `Drops from ${name} now wait for a reviewer.`,
      })
      router.refresh()
    } else {
      toast({
        title: link ? "Could not link" : "Could not unlink",
        description: result.error,
        variant: "destructive",
      })
    }
  }

  if (accounts.length === 0) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>Game accounts</CardTitle>
        <CardDescription>
          Accounts you played with the plugin. Drops from linked accounts can be
          approved automatically; drops from other accounts wait for a reviewer.
          Link only accounts that are yours.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {accounts.map((account) => {
            const name = account.lastRsn ?? "Unknown name"
            const busy = pendingHash === account.accountHash
            return (
              <li
                key={account.accountHash}
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <div>
                  <div className="font-medium">{name}</div>
                  <p className="text-muted-foreground text-xs">
                    Last seen{" "}
                    {formatDistanceToNow(new Date(account.lastSeenAt), {
                      addSuffix: true,
                    })}
                  </p>
                  {account.claimed ? (
                    <p className="text-muted-foreground text-xs">
                      This account is linked to another player, so its drops
                      wait for a reviewer. Ask them to unlink it, or contact a
                      site administrator if it is yours.
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={account.linked ? "secondary" : "outline"}>
                    {account.linked
                      ? "Linked"
                      : account.claimed
                        ? "Claimed"
                        : "Not linked"}
                  </Badge>
                  {account.linked ? (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          aria-label={`Unlink ${name}`}
                        >
                          Unlink…
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Unlink {name}?</AlertDialogTitle>
                          <AlertDialogDescription>
                            Its next drops wait for a reviewer. Drops already
                            submitted stay as they are.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <Button
                            variant="destructive"
                            onClick={() => change(account, false)}
                          >
                            Unlink
                          </Button>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  ) : account.claimed ? null : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      aria-label={`Link ${name}`}
                      onClick={() => change(account, true)}
                    >
                      {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                      Link
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}

export interface LegacyKeyUsageView {
  activeKeys: number
  lastUsedAt: string | null
}

/**
 * "Legacy key in use": the user still has API keys in force. They keep
 * working; linking replaces them with tokens that expire and renew.
 */
export function LegacyKeyNotice({ usage }: { usage: LegacyKeyUsageView }) {
  if (usage.activeKeys === 0) return null
  const keys = usage.activeKeys === 1 ? "1 API key" : `${usage.activeKeys} API keys`
  return (
    <Alert>
      <TriangleAlert className="h-4 w-4" />
      <AlertTitle>Legacy API key in use</AlertTitle>
      <AlertDescription>
        You have {keys} for RuneLite
        {usage.lastUsedAt
          ? `, last used ${formatDistanceToNow(new Date(usage.lastUsedAt), {
              addSuffix: true,
            })}`
          : ""}
        . API keys are deprecated: press &ldquo;Link account&rdquo; in the
        plugin and approve the code here, then revoke the key.{" "}
        <Link href="/profile/api-keys" className="underline">
          Manage API keys
        </Link>
      </AlertDescription>
    </Alert>
  )
}
