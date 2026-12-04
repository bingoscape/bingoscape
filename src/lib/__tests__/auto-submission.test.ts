import { autoApprovalDecision, autoMatchReasonLabel } from "@/lib/auto-submission"

describe("autoApprovalDecision", () => {
  it("approves when the plugin account is the profile RSN", () => {
    expect(
      autoApprovalDecision({ pluginAccountName: "Iron-Man", profileRsn: "iron_man" })
    ).toEqual({ approve: true, reason: null })
  })

  it("explains a mismatch", () => {
    expect(
      autoApprovalDecision({ pluginAccountName: "Alt", profileRsn: "Main" })
    ).toEqual({ approve: false, reason: "rsn_mismatch" })
  })
})

describe("autoMatchReasonLabel", () => {
  it("describes a stored reason for reviewers", () => {
    expect(autoMatchReasonLabel("rsn_mismatch")).toMatch(/not the submitter's RSN/)
  })

  it("is null when there is no reason", () => {
    expect(autoMatchReasonLabel(null)).toBeNull()
  })
})
