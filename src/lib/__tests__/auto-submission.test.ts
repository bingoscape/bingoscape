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

describe("autoApprovalDecision with the account hash", () => {
  const base = { pluginAccountName: "Main", profileRsn: "Main" }

  it("approves a game account linked to the submitter, whatever its name now", () => {
    expect(
      autoApprovalDecision({
        pluginAccountName: "New Name",
        profileRsn: "Old Name",
        account: "linked",
        userHasLinkedAccounts: true,
      })
    ).toEqual({ approve: true, reason: null })
  })

  it("leaves a game account linked to someone else for review", () => {
    expect(
      autoApprovalDecision({
        ...base,
        account: "other_user",
        userHasLinkedAccounts: false,
      })
    ).toEqual({ approve: false, reason: "account_of_other_user" })
  })

  it("requires a linked account once the user has linked one", () => {
    expect(
      autoApprovalDecision({
        ...base,
        account: "unlinked",
        userHasLinkedAccounts: true,
      })
    ).toEqual({ approve: false, reason: "account_not_linked" })
    expect(
      autoApprovalDecision({
        ...base,
        account: "missing",
        userHasLinkedAccounts: true,
      })
    ).toEqual({ approve: false, reason: "account_not_linked" })
  })

  it("falls back to the RSN for users who never linked an account (API keys)", () => {
    expect(
      autoApprovalDecision({
        ...base,
        account: "unlinked",
        userHasLinkedAccounts: false,
      })
    ).toEqual({ approve: true, reason: null })
  })

  it("never approves an image already used by another submission of the event", () => {
    expect(
      autoApprovalDecision({
        ...base,
        account: "linked",
        userHasLinkedAccounts: true,
        duplicateImage: true,
      })
    ).toEqual({ approve: false, reason: "duplicate_image" })
  })

  it("has a reviewer label for every new reason", () => {
    for (const reason of [
      "account_of_other_user",
      "account_not_linked",
      "duplicate_image",
    ]) {
      expect(autoMatchReasonLabel(reason)).not.toBe(reason)
    }
  })
})
