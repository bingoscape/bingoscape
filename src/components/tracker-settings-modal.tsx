"use client"

import { useState, useEffect, useOptimistic, useTransition } from "react"
import { format, formatDistanceToNowStrict } from "date-fns"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  linkWiseOldManCompetition,
  createWiseOldManCompetition,
  unlinkWiseOldManCompetition,
  syncTrackerProgress,
  setTrackerTeamLink,
  setTrackerAutoSync,
  refreshTrackerPlayers,
} from "@/app/actions/tracker"
import { fetchCompetitionFromWOM } from "@/app/actions/wiseoldman"
import { getMetricName, getWikiIconUrl } from "@/lib/osrs-metrics"
import {
  AlertTriangle,
  CalendarClock,
  Clock,
  Eye,
  EyeOff,
  Copy,
  ExternalLink,
  RefreshCw,
  Unlink,
  UserCheck,
  Users,
} from "lucide-react"
import { toast } from "@/hooks/use-toast"
import { useRouter } from "next/navigation"
import Image from "next/image"
import { getOptimizedImageUrl } from "@/lib/utils"
import type { CompetitionDetailsResponse } from "@wise-old-man/utils"
import type { Bingo, Team } from "@/types/model"
import { cn } from "@/lib/utils"

interface TrackerSettingsModalProps {
  bingoId: string
  womCompetitionId?: number | null
  womVerificationCode?: string | null
  teams: Pick<Team, "id" | "name" | "trackerTeamName">[]
  /** Scheduled Tracker Sync state of the Board (`trackerSyncError`: managers only). */
  sync: Pick<
    Bingo,
    | "trackerAutoSync"
    | "trackerLastSyncedAt"
    | "trackerLastSyncSource"
    | "trackerLastRefreshedAt"
    | "trackerSyncError"
    | "womStartsAt"
    | "womEndsAt"
  >
  isOpen: boolean
  onClose: () => void
}

const AUTOMATIC = "__automatic__"

const HOUR_MS = 60 * 60 * 1000
/** Scheduled sync reads gains until this long after the competition ends. */
const SYNC_TAIL_MS = 24 * HOUR_MS

/** How to fix each stored error (`runTrackerSync` failure messages). */
function syncErrorHint(error: string, competitionId: number): string | null {
  if (error === "Wise Old Man competition not found")
    return `Check that competition ${competitionId} still exists on Wise Old Man. If it was replaced, unlink it and link the new one. Then turn scheduled sync back on.`
  if (error === "Verification code rejected")
    return "Unlink and link the competition again with the current verification code from Wise Old Man, then turn scheduled sync back on."
  return null
}

const toDate = (value: Date | string | null) => (value ? new Date(value) : null)
const ago = (date: Date) => formatDistanceToNowStrict(date, { addSuffix: true })

const METRICS = [
  "overall",
  "attack",
  "defence",
  "strength",
  "hitpoints",
  "ranged",
  "prayer",
  "magic",
  "cooking",
  "woodcutting",
  "fletching",
  "fishing",
  "firemaking",
  "crafting",
  "smithing",
  "mining",
  "herblore",
  "agility",
  "thieving",
  "slayer",
  "farming",
  "runecrafting",
  "hunter",
  "construction",
  "ehp",
  "ehb",
]

export function TrackerSettingsModal({
  bingoId,
  womCompetitionId,
  womVerificationCode,
  teams,
  sync,
  isOpen,
  onClose,
}: TrackerSettingsModalProps) {
  const router = useRouter()
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Link Existing state
  const [competitionId, setCompetitionId] = useState("")
  const [verificationCode, setVerificationCode] = useState("")

  // Create New state
  const [metric, setMetric] = useState("overall")
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")

  // Overview state
  const [stats, setStats] = useState<CompetitionDetailsResponse | null>(null)
  // The competition whose stats are fetched, only while the modal is open
  const statsCompetitionId =
    isOpen && womCompetitionId ? womCompetitionId : null
  const [isLoadingStats, setIsLoadingStats] = useState(
    statsCompetitionId !== null
  )
  const [prevStatsCompetitionId, setPrevStatsCompetitionId] =
    useState(statsCompetitionId)
  if (statsCompetitionId !== prevStatsCompetitionId) {
    setPrevStatsCompetitionId(statsCompetitionId)
    if (statsCompetitionId !== null) setIsLoadingStats(true)
  }
  const [showCode, setShowCode] = useState(false)
  const [isSyncing, setIsSyncing] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [autoSync, setOptimisticAutoSync] = useOptimistic(sync.trackerAutoSync)
  const [, startAutoSyncTransition] = useTransition()

  const lastSyncedAt = toDate(sync.trackerLastSyncedAt)
  const lastRefreshedAt = toDate(sync.trackerLastRefreshedAt)
  const startsAt = toDate(sync.womStartsAt)
  const endsAt = toDate(sync.womEndsAt)
  const nowMs = Date.now()
  const outsideWindow =
    !!startsAt &&
    !!endsAt &&
    (nowMs < startsAt.getTime() || nowMs > endsAt.getTime() + SYNC_TAIL_MS)
  const cooldownMinutes = lastRefreshedAt
    ? Math.ceil((lastRefreshedAt.getTime() + HOUR_MS - nowMs) / 60000)
    : 0
  const onCooldown = cooldownMinutes > 0

  useEffect(() => {
    if (statsCompetitionId !== null) {
      fetchCompetitionFromWOM(statsCompetitionId)
        .then((result) => {
          if (result.success && result.data) {
            setStats(result.data as CompetitionDetailsResponse)
          }
        })
        .finally(() => setIsLoadingStats(false))
    }
  }, [statsCompetitionId])

  const handleUnlink = async () => {
    setIsSubmitting(true)
    try {
      const result = await unlinkWiseOldManCompetition(bingoId)
      if (result.success) {
        toast({ title: "Success", description: "Competition unlinked." })
        onClose()
        router.refresh()
      } else {
        toast({
          title: "Error",
          description: result.error || "Failed to unlink.",
          variant: "destructive",
        })
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSync = async () => {
    setIsSyncing(true)

    const { id, update } = toast({
      title: (
        <div className="flex items-center gap-2">
          <RefreshCw className="h-4 w-4 animate-spin" />
          <span>Syncing Tracker Data...</span>
        </div>
      ),
      description:
        "Fetching progress from WiseOldMan. This may take a few seconds.",
      duration: 60000,
    })

    try {
      const result = await syncTrackerProgress(bingoId)
      if (result.success) {
        update({
          id,
          title: "Sync complete",
          description: "Tracker progress synced successfully!",
          variant: "default",
          duration: 5000,
        })
        if (result.warnings.length > 0) {
          toast({
            title: "Sync warnings",
            description: (
              <ul className="list-disc pl-4">
                {result.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ),
            duration: 15000,
          })
        }
        router.refresh()
      } else {
        update({
          id,
          title: "Sync failed",
          description: result.error || "Failed to sync progress.",
          variant: "destructive",
          duration: 5000,
        })
      }
    } finally {
      setIsSyncing(false)
    }
  }

  const handleAutoSync = (enabled: boolean) =>
    startAutoSyncTransition(async () => {
      setOptimisticAutoSync(enabled)
      const result = await setTrackerAutoSync(bingoId, enabled)
      if (result.success) {
        toast({
          title: enabled
            ? "Scheduled sync turned on"
            : "Scheduled sync turned off",
        })
        router.refresh()
      } else {
        toast({
          title: "Error",
          description: result.error || "Failed to change scheduled sync.",
          variant: "destructive",
        })
      }
    })

  const handleRefreshPlayers = async () => {
    setIsRefreshing(true)
    try {
      const result = await refreshTrackerPlayers(bingoId)
      if (result.success) {
        toast({
          title: "Players refreshed",
          description:
            result.count === 0
              ? "All players are already up to date."
              : `Wise Old Man is updating ${result.count} ${result.count === 1 ? "player" : "players"}.`,
        })
        router.refresh()
      } else {
        toast({
          title: "Refresh failed",
          description: result.error || "Failed to refresh players.",
          variant: "destructive",
        })
      }
    } finally {
      setIsRefreshing(false)
    }
  }

  const womTeamNames = [
    ...new Set(
      stats?.participations.flatMap((p) => (p.teamName ? [p.teamName] : [])) ??
        []
    ),
  ]

  const handleTeamLink = async (teamId: string, value: string) => {
    const result = await setTrackerTeamLink(
      bingoId,
      teamId,
      value === AUTOMATIC ? null : value
    )
    if (result.success) {
      toast({ title: "Saved", description: "Team link updated." })
      router.refresh()
    } else {
      toast({
        title: "Error",
        description: result.error || "Failed to save team link.",
        variant: "destructive",
      })
    }
  }

  const handleCopyCode = () => {
    if (womVerificationCode) {
      navigator.clipboard.writeText(womVerificationCode)
      toast({
        title: "Copied",
        description: "Verification code copied to clipboard.",
      })
    }
  }

  const handleLinkExisting = async () => {
    if (!competitionId) {
      toast({
        title: "Error",
        description: "Competition ID is required",
        variant: "destructive",
      })
      return
    }

    setIsSubmitting(true)
    try {
      const result = await linkWiseOldManCompetition(
        bingoId,
        parseInt(competitionId),
        verificationCode
      )
      if (result.success) {
        toast({
          title: "Success",
          description: "WiseOldMan competition linked successfully.",
        })
        onClose()
        router.refresh()
      } else {
        toast({
          title: "Error",
          description: result.error || "Failed to link competition.",
          variant: "destructive",
        })
      }
    } catch {
      toast({
        title: "Error",
        description: "An error occurred.",
        variant: "destructive",
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleCreateNew = async () => {
    setIsSubmitting(true)
    try {
      const parsedStartsAt = startDate ? new Date(startDate) : undefined
      const parsedEndsAt = endDate ? new Date(endDate) : undefined
      const result = await createWiseOldManCompetition(
        bingoId,
        metric,
        parsedStartsAt,
        parsedEndsAt
      )
      if (result.success) {
        toast({
          title: "Success",
          description: `WiseOldMan competition created! ID: ${result.womCompetitionId}`,
        })
        onClose()
        router.refresh()
      } else {
        toast({
          title: "Error",
          description: result.error || "Failed to create competition.",
          variant: "destructive",
        })
      }
    } catch {
      toast({
        title: "Error",
        description: "An error occurred.",
        variant: "destructive",
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Tracker Settings (WiseOldMan)</DialogTitle>
          <DialogDescription>
            {womCompetitionId
              ? "Manage your linked WiseOldMan competition."
              : "Link this bingo board to a WiseOldMan competition to automatically track team progress."}
          </DialogDescription>
        </DialogHeader>

        {womCompetitionId ? (
          <div className="space-y-6 pt-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium">
                  Competition ID:{" "}
                  <span className="font-bold">{womCompetitionId}</span>
                </p>
                {womVerificationCode && (
                  <div className="mt-2 flex items-center gap-2">
                    <p className="text-sm font-medium">Code: </p>
                    <code className="bg-muted rounded px-2 py-1 text-xs">
                      {showCode ? womVerificationCode : "••••••••"}
                    </code>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      onClick={() => setShowCode(!showCode)}
                      aria-label={showCode ? "Hide code" : "Show code"}
                    >
                      {showCode ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      onClick={handleCopyCode}
                      aria-label="Copy code"
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  window.open(
                    `https://wiseoldman.net/competitions/${womCompetitionId}`,
                    "_blank"
                  )
                }
              >
                <ExternalLink className="mr-2 h-4 w-4" /> View
              </Button>
            </div>

            <div className="bg-muted/50 space-y-3 rounded-lg p-4">
              {sync.trackerSyncError && (
                <Alert variant="destructive" className="bg-destructive/10">
                  <AlertTriangle aria-hidden="true" className="h-4 w-4" />
                  <AlertTitle>Scheduled sync stopped</AlertTitle>
                  <AlertDescription className="text-foreground">
                    <p>
                      {sync.trackerSyncError}
                      {/[.!?]$/.test(sync.trackerSyncError) ? "" : "."}
                    </p>
                    {syncErrorHint(sync.trackerSyncError, womCompetitionId) && (
                      <p className="text-muted-foreground mt-1">
                        {syncErrorHint(sync.trackerSyncError, womCompetitionId)}
                      </p>
                    )}
                  </AlertDescription>
                </Alert>
              )}

              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="tracker-auto-sync" className="font-semibold">
                    Scheduled sync
                  </Label>
                  <p
                    id="tracker-auto-sync-desc"
                    className="text-muted-foreground text-xs"
                  >
                    Syncs gains from Wise Old Man about every 15 minutes while
                    the competition runs, and refreshes players every 6 hours.
                  </p>
                </div>
                <Switch
                  id="tracker-auto-sync"
                  checked={autoSync}
                  onCheckedChange={handleAutoSync}
                  aria-describedby="tracker-auto-sync-desc"
                />
              </div>

              {outsideWindow && startsAt && endsAt && (
                <p
                  className="text-muted-foreground flex items-start gap-2 text-xs"
                  suppressHydrationWarning
                >
                  <CalendarClock
                    aria-hidden="true"
                    className="mt-px h-3.5 w-3.5 shrink-0"
                  />
                  <span>
                    Scheduled sync runs from{" "}
                    <span className="text-foreground">
                      {format(startsAt, "d MMM yyyy, HH:mm")}
                    </span>{" "}
                    until 24 hours after{" "}
                    <span className="text-foreground">
                      {format(endsAt, "d MMM yyyy, HH:mm")}
                    </span>
                    .
                  </span>
                </p>
              )}

              <div className="osrs-divider" />

              <dl className="space-y-1.5 text-xs">
                <SyncRow
                  icon={
                    sync.trackerLastSyncSource === "manual" ? RefreshCw : Clock
                  }
                  label="Last synced"
                  value={
                    lastSyncedAt
                      ? `${format(lastSyncedAt, "d MMM, HH:mm")} · ${ago(lastSyncedAt)} · ${sync.trackerLastSyncSource ?? "manual"}`
                      : null
                  }
                  empty="Not synced yet"
                />
                <SyncRow
                  icon={Users}
                  label="Players refreshed"
                  value={
                    lastRefreshedAt
                      ? `${format(lastRefreshedAt, "d MMM, HH:mm")} · ${ago(lastRefreshedAt)}`
                      : null
                  }
                  empty="Never"
                />
              </dl>
            </div>

            <div className="bg-muted/50 rounded-lg p-4">
              <h4 className="mb-2 font-semibold">Live Statistics</h4>
              {isLoadingStats ? (
                <p className="text-muted-foreground animate-pulse text-sm">
                  Fetching stats...
                </p>
              ) : stats ? (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-muted-foreground text-xs">
                      Participants
                    </p>
                    <p className="text-lg font-bold">
                      {stats.participantCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">Metric</p>
                    <p className="text-lg font-bold capitalize">
                      {stats.metric}
                    </p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-muted-foreground text-xs">
                      Total Gained
                    </p>
                    <p className="text-success text-2xl font-bold">
                      {stats.participations
                        ?.reduce(
                          (
                            acc: number,
                            p: { progress?: { gained?: number } }
                          ) => acc + (p.progress?.gained || 0),
                          0
                        )
                        .toLocaleString()}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground text-sm">
                  Could not load stats.
                </p>
              )}
            </div>

            {stats?.type === "team" && (
              <div className="space-y-2">
                <h4 className="font-semibold">WOM Teams</h4>
                {teams.map((team) => (
                  <div
                    key={team.id}
                    className="flex items-center justify-between gap-2"
                  >
                    <Label htmlFor={`wom-team-${team.id}`}>{team.name}</Label>
                    <Select
                      defaultValue={team.trackerTeamName ?? AUTOMATIC}
                      onValueChange={(value) => handleTeamLink(team.id, value)}
                    >
                      <SelectTrigger
                        id={`wom-team-${team.id}`}
                        className="w-[200px]"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={AUTOMATIC}>Automatic</SelectItem>
                        {womTeamNames.map((name) => (
                          <SelectItem key={name} value={name}>
                            {name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-2 pt-2">
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleUnlink}
                  disabled={isSubmitting}
                >
                  <Unlink className="mr-2 h-4 w-4" /> Unlink
                </Button>
                <div className="flex flex-col-reverse gap-2 sm:flex-row">
                  <Button
                    variant="outline"
                    onClick={handleRefreshPlayers}
                    disabled={
                      isRefreshing || onCooldown || !!sync.trackerSyncError
                    }
                    aria-describedby={
                      onCooldown ? "tracker-refresh-cooldown" : undefined
                    }
                  >
                    <UserCheck
                      aria-hidden="true"
                      className={cn(
                        "mr-2 h-4 w-4",
                        isRefreshing && "animate-pulse"
                      )}
                    />
                    Refresh Players
                  </Button>
                  <Button onClick={handleSync} disabled={isSyncing}>
                    <RefreshCw
                      className={`mr-2 h-4 w-4 ${isSyncing ? "animate-spin" : ""}`}
                    />
                    Sync Now
                  </Button>
                </div>
              </div>
              {onCooldown ? (
                <p
                  id="tracker-refresh-cooldown"
                  className="text-muted-foreground flex items-center justify-end gap-1 text-xs"
                  suppressHydrationWarning
                >
                  <Clock aria-hidden="true" className="h-3 w-3" />
                  Refresh Players available in{" "}
                  <span className="text-foreground font-medium">
                    {cooldownMinutes} min
                  </span>
                </p>
              ) : (
                <p className="text-muted-foreground text-right text-xs">
                  Refresh Players asks Wise Old Man to update outdated
                  participants. Once per hour.
                </p>
              )}
            </div>
          </div>
        ) : (
          <Tabs defaultValue="link" className="w-full">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="link">Link Existing</TabsTrigger>
              <TabsTrigger value="create">Create &amp; Sync New</TabsTrigger>
            </TabsList>

            <TabsContent value="link" className="space-y-4 pt-4">
              <div className="space-y-2">
                <Label htmlFor="competitionId">Competition ID</Label>
                <Input
                  id="competitionId"
                  placeholder="e.g. 12345"
                  value={competitionId}
                  onChange={(e) => setCompetitionId(e.target.value)}
                  type="number"
                  inputMode="numeric"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="verificationCode">
                  Verification Code (Optional)
                </Label>
                <Input
                  id="verificationCode"
                  placeholder="Needed to update/manage the competition later"
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value)}
                />
              </div>
              <Button
                onClick={handleLinkExisting}
                disabled={isSubmitting}
                className="w-full"
              >
                {isSubmitting ? "Linking..." : "Link Competition"}
              </Button>
            </TabsContent>

            <TabsContent value="create" className="space-y-4 pt-4">
              <div className="space-y-2">
                <Label>Metric</Label>
                <Select value={metric} onValueChange={setMetric}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a metric" />
                  </SelectTrigger>
                  <SelectContent className="max-h-[200px]">
                    {METRICS.map((m) => (
                      <SelectItem key={m} value={m}>
                        <div className="flex items-center gap-2">
                          <Image
                            src={getOptimizedImageUrl(getWikiIconUrl(m))}
                            alt={m}
                            width={16}
                            height={16}
                            className="object-contain"
                            unoptimized
                            onError={(e) => {
                              e.currentTarget.style.display = "none"
                            }}
                          />
                          <span>{getMetricName(m)}</span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="startDate">Start Date & Time</Label>
                  <Input
                    id="startDate"
                    type="datetime-local"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="endDate">End Date & Time</Label>
                  <Input
                    id="endDate"
                    type="datetime-local"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </div>
              </div>
              <p className="text-muted-foreground text-xs">
                Leave blank to use the event&apos;s start and end dates.
              </p>
              <p className="text-muted-foreground text-sm">
                This will create a new WiseOldMan competition matching your
                event dates, bringing in all participants who have their
                RuneScape name linked.
              </p>
              <Button
                onClick={handleCreateNew}
                disabled={isSubmitting}
                className="w-full"
              >
                {isSubmitting ? "Creating..." : "Create Competition"}
              </Button>
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  )
}

function SyncRow({
  icon: Icon,
  label,
  value,
  empty,
}: {
  icon: typeof Clock
  label: string
  value: string | null
  empty: string
}) {
  return (
    <div className="flex items-start gap-2">
      <Icon
        aria-hidden="true"
        className="text-muted-foreground mt-0.5 h-3.5 w-3.5 shrink-0"
      />
      <dt className="text-muted-foreground w-32 shrink-0">{label}</dt>
      <dd
        className={value ? "text-foreground" : "text-muted-foreground"}
        suppressHydrationWarning
      >
        {value ?? empty}
      </dd>
    </div>
  )
}
