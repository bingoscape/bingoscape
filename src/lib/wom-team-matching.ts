/** RSN comparison key: lowercase, `_` and `-` count as spaces. */
export function normalizeRsn(rsn: string): string {
  return rsn.toLowerCase().replace(/[_-]/g, " ")
}

export interface MatchableBingoTeam {
  id: string
  name: string
  trackerTeamName: string | null
  /** `runescapeNameOverride || runescapeName` of each member */
  memberRsns: string[]
}

/** Structural subset of a WOM competition participation. */
export interface MatchableParticipation {
  teamName: string | null
  player: { username: string }
}

export type WomTeamLink =
  | {
      teamId: string
      status: "linked"
      womTeamName: string
      /** chosen by this match, not yet stored in `trackerTeamName` */
      isNew: boolean
    }
  | {
      teamId: string
      status: "unlinked"
      reason: "tie" | "conflict" | "no-shared-rsns"
    }

export function matchWomTeams(
  bingoTeams: MatchableBingoTeam[],
  participations: MatchableParticipation[]
): { links: WomTeamLink[]; unmatchedWomTeams: string[] } {
  const womTeamOf = new Map<string, string>()
  for (const { teamName, player } of participations) {
    if (teamName) womTeamOf.set(normalizeRsn(player.username), teamName)
  }

  const womTeams = new Set(womTeamOf.values())

  const picks = bingoTeams.map((team): WomTeamLink => {
    if (team.trackerTeamName && womTeams.has(team.trackerTeamName)) {
      const womTeamName = team.trackerTeamName
      return { teamId: team.id, status: "linked", womTeamName, isNew: false }
    }
    const counts = new Map<string, number>()
    for (const rsn of team.memberRsns) {
      const womTeam = womTeamOf.get(normalizeRsn(rsn))
      if (womTeam) counts.set(womTeam, (counts.get(womTeam) ?? 0) + 1)
    }
    const [best, second] = [...counts].sort((a, b) => b[1] - a[1])
    if (!best) {
      return { teamId: team.id, status: "unlinked", reason: "no-shared-rsns" }
    }
    if (second && second[1] === best[1]) {
      return { teamId: team.id, status: "unlinked", reason: "tie" }
    }
    return {
      teamId: team.id,
      status: "linked",
      womTeamName: best[0],
      isNew: true,
    }
  })

  // An automatic pick loses to an existing link and to any other pick of the same WOM team.
  const kept = new Set<string>()
  const pickCount = new Map<string, number>()
  for (const link of picks) {
    if (link.status !== "linked") continue
    if (!link.isNew) kept.add(link.womTeamName)
    else
      pickCount.set(
        link.womTeamName,
        (pickCount.get(link.womTeamName) ?? 0) + 1
      )
  }
  const links = picks.map(
    (link): WomTeamLink =>
      link.status === "linked" &&
      link.isNew &&
      (kept.has(link.womTeamName) || pickCount.get(link.womTeamName) !== 1)
        ? { teamId: link.teamId, status: "unlinked", reason: "conflict" }
        : link
  )

  const linked = new Set(
    links.flatMap((link) =>
      link.status === "linked" ? [link.womTeamName] : []
    )
  )
  const unmatchedWomTeams = [...womTeams].filter((name) => !linked.has(name))
  return { links, unmatchedWomTeams }
}

/** Structural subset of a WOM competition participation fetched with `metrics`. */
export interface GainsParticipation extends MatchableParticipation {
  deltas: { metric: string; values: { gained: number } }[]
}

export interface GainsTeam {
  id: string
  /** linked WOM team; null for a team without a link */
  womTeamName: string | null
  memberRsns: string[]
}

/**
 * Gained total per team id and metric. A participation with a WOM team counts
 * only for the team linked to it; one without (individual competition)
 * counts for every team with a member of that RSN.
 */
export function teamGains(
  participations: GainsParticipation[],
  teams: GainsTeam[]
): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {}
  for (const { teamName, player, deltas } of participations) {
    const rsn = normalizeRsn(player.username)
    const owners = teams.filter((team) =>
      teamName
        ? team.womTeamName === teamName
        : team.memberRsns.some((member) => normalizeRsn(member) === rsn)
    )
    for (const team of owners) {
      const totals = (result[team.id] ??= {})
      for (const { metric, values } of deltas) {
        if (metric === "total") continue
        totals[metric] = (totals[metric] ?? 0) + values.gained
      }
    }
  }
  return result
}
