import { normalizeRsn, rsnMatches } from "@/lib/rsn"

/**
 * Why an auto-submission whose item matched a goal was left for review
 * instead of auto-approved. Stored in `submissions.auto_match_reason`.
 */
export const AUTO_MATCH_REASONS = [
  "rsn_mismatch",
  "no_profile_rsn",
  "no_plugin_rsn",
] as const
export type AutoMatchReason = (typeof AUTO_MATCH_REASONS)[number]

export const AUTO_MATCH_REASON_LABELS: Record<AutoMatchReason, string> = {
  rsn_mismatch:
    "Item matched a goal, but the RuneLite account is not the submitter's RSN",
  no_profile_rsn:
    "Item matched a goal, but the submitter has no RSN on their profile",
  no_plugin_rsn: "Item matched a goal, but the plugin sent no account name",
}

export function autoMatchReasonLabel(
  reason: string | null | undefined
): string | null {
  if (!reason) return null
  return (AUTO_MATCH_REASON_LABELS as Record<string, string>)[reason] ?? reason
}

/**
 * Whether a goal-matched auto-submission may be approved without a reviewer:
 * only when the account the plugin is logged in on is the submitter's RSN
 * (compared like the game does, `rsnMatches`).
 */
export function autoApprovalDecision(input: {
  pluginAccountName: string | null | undefined
  profileRsn: string | null | undefined
}):
  | { approve: true; reason: null }
  | { approve: false; reason: AutoMatchReason } {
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
