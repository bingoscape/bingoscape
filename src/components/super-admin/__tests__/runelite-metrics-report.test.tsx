import { render, screen } from "@testing-library/react"

import { RuneliteMetricsReport } from "@/components/super-admin/runelite-metrics-report"
import type { RuneliteMetrics } from "@/server/runelite-metrics"

const metrics: RuneliteMetrics = {
  linking: {
    started: 10,
    linked: 8,
    denied: 1,
    medianSecondsToLink: 42,
    p90SecondsToLink: 150,
  },
  participants: {
    total: 20,
    linkedDevice: 5,
    legacyKeyOnly: 3,
    notConnected: 12,
  },
  accounts: {
    autoSubmissions: 40,
    withAccountHash: 36,
    linkStatus: { linked: 30, unlinked: 6 },
    withBothRsns: 40,
    rsnMatches: 38,
  },
  approvals: {
    autoApproved: 25,
    autoReversed: 1,
    manualApproved: 10,
    reviewReasons: { rsn_mismatch: 2 },
  },
  duplicates: { submissions: 50, duplicates: 2 },
  requests: {
    total: 1200,
    userHours: 60,
    avgPerUserHour: 20,
    p95PerUserHour: 48.5,
    maxPerUserHour: 90,
    byCredential: { device: 900, api_key: 300 },
    byPluginVersion: [
      { version: "1.4.0", requests: 900 },
      { version: null, requests: 300 },
    ],
  },
}

describe("RuneliteMetricsReport", () => {
  it("shows the share of participants with a linked device", () => {
    render(<RuneliteMetricsReport metrics={metrics} />)

    expect(screen.getByText("25%")).toBeInTheDocument()
  })

  it("shows the median time to link in a readable form", () => {
    render(<RuneliteMetricsReport metrics={metrics} />)

    expect(screen.getByText("42 s")).toBeInTheDocument()
    expect(screen.getByText(/p90 2 min 30 s/)).toBeInTheDocument()
  })

  it("shows the RSN match rate, reversals and duplicate rate", () => {
    render(<RuneliteMetricsReport metrics={metrics} />)

    expect(screen.getByText("95%")).toBeInTheDocument()
    expect(screen.getByText("4%")).toBeInTheDocument()
    expect(screen.getByText(/1 reversed/)).toBeInTheDocument()
  })

  it("lists requests by plugin version, naming requests without a version", () => {
    render(<RuneliteMetricsReport metrics={metrics} />)

    expect(screen.getByRole("cell", { name: "1.4.0" })).toBeInTheDocument()
    expect(
      screen.getByRole("cell", { name: "No version (old plugin or script)" })
    ).toBeInTheDocument()
  })

  it("shows a dash instead of a rate when there is nothing to measure", () => {
    render(
      <RuneliteMetricsReport
        metrics={{
          ...metrics,
          participants: {
            total: 0,
            linkedDevice: 0,
            legacyKeyOnly: 0,
            notConnected: 0,
          },
          accounts: { ...metrics.accounts, withBothRsns: 0, rsnMatches: 0 },
          duplicates: { submissions: 0, duplicates: 0 },
        }}
      />
    )

    expect(screen.getAllByText("-").length).toBeGreaterThanOrEqual(3)
  })
})
