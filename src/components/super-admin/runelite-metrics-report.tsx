import { Stat } from "@/components/super-admin/stat"
import { autoMatchReasonLabel } from "@/lib/auto-submission"
import type { RuneliteMetrics } from "@/server/runelite-metrics"

/** "25%", or "-" when there is nothing to divide by. */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return "-"
  return `${Math.round((part / whole) * 100)}%`
}

/** "42 s", "2 min 30 s", "1 h 5 min", or "-". */
export function duration(seconds: number | null): string {
  if (seconds === null) return "-"
  const s = Math.round(seconds)
  if (s < 60) return `${s} s`
  if (s < 3600) {
    const rest = s % 60
    return `${Math.floor(s / 60)} min${rest ? ` ${rest} s` : ""}`
  }
  const minutes = Math.round((s % 3600) / 60)
  return `${Math.floor(s / 3600)} h${minutes ? ` ${minutes} min` : ""}`
}

function number(value: number | null): string {
  return value === null
    ? "-"
    : value.toLocaleString("en-GB", { maximumFractionDigits: 1 })
}

function Section({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">{children}</ul>
    </section>
  )
}

/**
 * The RuneLite connection measurements (`getRuneliteMetrics`) as stat tiles:
 * linking, connected participants, account/RSN matching, approvals,
 * duplicates and API load.
 */
export function RuneliteMetricsReport({
  metrics,
}: {
  metrics: RuneliteMetrics
}) {
  const { linking, participants, accounts, approvals, duplicates, requests } =
    metrics
  const reasons = Object.entries(approvals.reviewReasons)
  return (
    <div className="space-y-8">
      <Section title="Linking">
        <li>
          <Stat
            label="Participants linked"
            value={percent(participants.linkedDevice, participants.total)}
          >
            {participants.linkedDevice} of {participants.total} linked ·{" "}
            {participants.legacyKeyOnly} legacy key only ·{" "}
            {participants.notConnected} not connected
          </Stat>
        </li>
        <li>
          <Stat
            label="Time to link (median)"
            value={duration(linking.medianSecondsToLink)}
          >
            p90 {duration(linking.p90SecondsToLink)}
          </Stat>
        </li>
        <li>
          <Stat
            label="Links completed"
            value={percent(linking.linked, linking.started)}
          >
            {linking.linked} of {linking.started} started · {linking.denied}{" "}
            denied
          </Stat>
        </li>
      </Section>

      <Section title="Accounts and approvals">
        <li>
          <Stat
            label="RSN matches profile"
            value={percent(accounts.rsnMatches, accounts.withBothRsns)}
          >
            {accounts.rsnMatches} of {accounts.withBothRsns} auto-submissions
            with both names
          </Stat>
        </li>
        <li>
          <Stat
            label="Game account linked"
            value={percent(
              accounts.linkStatus.linked ?? 0,
              accounts.withAccountHash
            )}
          >
            {Object.entries(accounts.linkStatus)
              .map(([status, n]) => `${n} ${status.replace("_", " ")}`)
              .join(" · ") || "no account hashes"}
          </Stat>
        </li>
        <li>
          <Stat label="Auto-approved" value={approvals.autoApproved}>
            {approvals.autoReversed} reversed (
            {percent(approvals.autoReversed, approvals.autoApproved)}) ·{" "}
            {approvals.manualApproved} approved by reviewers
          </Stat>
        </li>
        <li>
          <Stat
            label="Duplicate screenshots"
            value={percent(duplicates.duplicates, duplicates.submissions)}
          >
            {duplicates.duplicates} of {duplicates.submissions} submissions
          </Stat>
        </li>
      </Section>

      {reasons.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">
            Why auto-submissions waited for review
          </h2>
          <ul className="text-sm">
            {reasons.map(([reason, n]) => (
              <li key={reason}>
                {n} × {autoMatchReasonLabel(reason) ?? reason}
              </li>
            ))}
          </ul>
        </section>
      )}

      <Section title="API load">
        <li>
          <Stat label="Requests" value={requests.total}>
            {Object.entries(requests.byCredential)
              .map(
                ([kind, n]) =>
                  `${n.toLocaleString("en-GB")} ${kind === "device" ? "linked" : "legacy key"}`
              )
              .join(" · ")}
          </Stat>
        </li>
        <li>
          <Stat
            label="Requests per user per hour"
            value={number(requests.avgPerUserHour)}
          >
            p95 {number(requests.p95PerUserHour)} · max{" "}
            {number(requests.maxPerUserHour)} · {requests.userHours} user-hours
          </Stat>
        </li>
      </Section>

      {requests.byPluginVersion.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Plugin versions</h2>
          <table className="text-sm">
            <thead>
              <tr>
                <th className="pr-6 text-left">Version</th>
                <th className="text-right">Requests</th>
              </tr>
            </thead>
            <tbody>
              {requests.byPluginVersion.map((row) => (
                <tr key={row.version ?? ""}>
                  <td className="pr-6">
                    {row.version ?? "No version (old plugin or script)"}
                  </td>
                  <td className="text-right">
                    {row.requests.toLocaleString("en-GB")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}
