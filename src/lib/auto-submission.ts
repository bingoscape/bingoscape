import { normalizeRsn, rsnMatches } from "@/lib/rsn"

/**
 * Why an auto-submission whose item matched a goal was left for review
 * instead of auto-approved. Stored in `submissions.auto_match_reason`.
 */
export const AUTO_MATCH_REASONS = [
  "rsn_mismatch",
  "no_profile_rsn",
  "no_plugin_rsn",
  "account_of_other_user",
  "account_not_linked",
  "duplicate_image",
] as const
export type AutoMatchReason = (typeof AUTO_MATCH_REASONS)[number]

export const AUTO_MATCH_REASON_LABELS: Record<AutoMatchReason, string> = {
  rsn_mismatch:
    "Item matched a goal, but the RuneLite account is not the submitter's RSN",
  no_profile_rsn:
    "Item matched a goal, but the submitter has no RSN on their profile",
  no_plugin_rsn: "Item matched a goal, but the plugin sent no account name",
  account_of_other_user:
    "Item matched a goal, but the game account is linked to another user",
  account_not_linked:
    "Item matched a goal, but the game account is not one the submitter linked",
  duplicate_image:
    "Item matched a goal, but the same screenshot was already submitted in this event",
}

/**
 * How the game account of a submission relates to the submitter
 * (`plugin_accounts`): linked to them, seen but not linked, linked to another
 * user, or no account hash sent. Stored in `submissions.account_link_status`.
 */
export const ACCOUNT_LINK_STATUSES = [
  "linked",
  "unlinked",
  "other_user",
  "missing",
] as const
export type AccountLinkStatus = (typeof ACCOUNT_LINK_STATUSES)[number]

export function autoMatchReasonLabel(
  reason: string | null | undefined
): string | null {
  if (!reason) return null
  return (AUTO_MATCH_REASON_LABELS as Record<string, string>)[reason] ?? reason
}

/**
 * Whether a goal-matched auto-submission may be approved without a reviewer.
 *
 * - An image already used by another submission of the event never is.
 * - A game account linked to another user never is.
 * - A game account linked to the submitter is (its name may have changed).
 * - A submitter who linked any account must submit from a linked one.
 * - Otherwise (API key users who never linked): only when the account the
 *   plugin is logged in on is the submitter's RSN (`rsnMatches`).
 */
export function autoApprovalDecision(input: {
  pluginAccountName: string | null | undefined
  profileRsn: string | null | undefined
  account?: AccountLinkStatus
  userHasLinkedAccounts?: boolean
  duplicateImage?: boolean
}):
  | { approve: true; reason: null }
  | { approve: false; reason: AutoMatchReason } {
  if (input.duplicateImage) return { approve: false, reason: "duplicate_image" }
  if (input.account === "other_user") {
    return { approve: false, reason: "account_of_other_user" }
  }
  if (input.account === "linked") return { approve: true, reason: null }
  if (input.userHasLinkedAccounts) {
    return { approve: false, reason: "account_not_linked" }
  }
  if (!normalizeRsn(input.profileRsn)) {
    return { approve: false, reason: "no_profile_rsn" }
  }
  if (!normalizeRsn(input.pluginAccountName)) {
    return { approve: false, reason: "no_plugin_rsn" }
  }
  if (!rsnMatches(input.pluginAccountName, input.profileRsn)) {
    return { approve: false, reason: "rsn_mismatch" }
  }
  return { approve: true, reason: null }
}

/** Plugin-chosen ids: 1–64 characters of letters, digits and `-_:.`. */
export const CLIENT_EVENT_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/

/** RuneLite account hashes are signed 64-bit numbers, sent as text. */
export const ACCOUNT_HASH_PATTERN = /^-?\d{1,20}$/
