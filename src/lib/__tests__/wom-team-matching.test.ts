/**
 * @jest-environment node
 */
import { matchWomTeams, normalizeRsn, teamGains } from "@/lib/wom-team-matching"

const p = (username: string, teamName: string | null) => ({
  teamName,
  player: { username },
})

describe("normalizeRsn", () => {
  it("lowercases and turns _ and - into spaces", () => {
    expect(normalizeRsn("Fe_Amethyst-X")).toBe("fe amethyst x")
  })
})

const team = (
  id: string,
  memberRsns: string[],
  trackerTeamName: string | null = null
) => ({ id, name: `${id} Team`, trackerTeamName, memberRsns })

describe("matchWomTeams", () => {
  it("links each team to the WOM team sharing most RSNs, normalising both sides", () => {
    const result = matchWomTeams(
      [team("JRING", ["J_Ring", "Mister-Pig", "Zed"])],
      [
        p("j ring", "J's Jingles"),
        p("mister pig", "J's Jingles"),
        p("zed", "Feliese Navidad"),
      ]
    )
    expect(result.links).toEqual([
      {
        teamId: "JRING",
        status: "linked",
        womTeamName: "J's Jingles",
        isNew: true,
      },
    ])
  })

  it("leaves a team unlinked on a tie", () => {
    const result = matchWomTeams(
      [team("JRING", ["a", "b"])],
      [p("a", "J's Jingles"), p("b", "Feliese Navidad")]
    )
    expect(result.links).toEqual([
      { teamId: "JRING", status: "unlinked", reason: "tie" },
    ])
  })

  it("leaves a team unlinked when no member is in a WOM team", () => {
    const result = matchWomTeams(
      [team("JRING", ["nobody"])],
      [p("a", "J's Jingles"), p("nobody", null)]
    )
    expect(result.links).toEqual([
      { teamId: "JRING", status: "unlinked", reason: "no-shared-rsns" },
    ])
  })

  it("keeps an existing link that names a WOM team in the competition", () => {
    const result = matchWomTeams(
      [team("JRING", ["a", "b"], "Feliese Navidad")],
      [p("a", "J's Jingles"), p("b", "J's Jingles"), p("c", "Feliese Navidad")]
    )
    expect(result.links).toEqual([
      {
        teamId: "JRING",
        status: "linked",
        womTeamName: "Feliese Navidad",
        isNew: false,
      },
    ])
  })

  it("re-matches a link that no longer names a WOM team in the competition", () => {
    const result = matchWomTeams(
      [team("JRING", ["a"], "JRING Team")],
      [p("a", "J's Jingles")]
    )
    expect(result.links).toEqual([
      {
        teamId: "JRING",
        status: "linked",
        womTeamName: "J's Jingles",
        isNew: true,
      },
    ])
  })

  it("unlinks two teams that pick the same WOM team", () => {
    const result = matchWomTeams(
      [team("JRING", ["a"]), team("LIESE", ["b"])],
      [p("a", "J's Jingles"), p("b", "J's Jingles")]
    )
    expect(result.links).toEqual([
      { teamId: "JRING", status: "unlinked", reason: "conflict" },
      { teamId: "LIESE", status: "unlinked", reason: "conflict" },
    ])
  })

  it("keeps an existing link and unlinks an automatic pick of the same WOM team", () => {
    const result = matchWomTeams(
      [team("JRING", ["a", "b"]), team("LIESE", [], "J's Jingles")],
      [p("a", "J's Jingles"), p("b", "J's Jingles")]
    )
    expect(result.links).toEqual([
      { teamId: "JRING", status: "unlinked", reason: "conflict" },
      {
        teamId: "LIESE",
        status: "linked",
        womTeamName: "J's Jingles",
        isNew: false,
      },
    ])
  })

  it("names WOM teams that no Bingoscape team is linked to", () => {
    const result = matchWomTeams(
      [team("JRING", ["a"])],
      [p("a", "J's Jingles"), p("b", "Feliese Navidad"), p("c", "Elf Squad")]
    )
    expect(result.unmatchedWomTeams).toEqual(["Feliese Navidad", "Elf Squad"])
  })
})

const gp = (
  username: string,
  teamName: string | null,
  deltas: Record<string, number>
) => ({
  teamName,
  player: { username },
  deltas: Object.entries(deltas).map(([metric, gained]) => ({
    metric,
    values: { gained },
  })),
})

describe("teamGains", () => {
  it("sums each WOM team's deltas into its linked team, per metric, ignoring total", () => {
    const result = teamGains(
      [
        gp("a", "Red", { farming: 100, mining: 7, total: 999 }),
        gp("b", "Red", { farming: 50, mining: 3, total: 999 }),
        gp("c", "Blue", { farming: 20, mining: 1, total: 999 }),
      ],
      [
        { id: "T1", womTeamName: "Red", memberRsns: [] },
        { id: "T2", womTeamName: "Blue", memberRsns: ["a"] },
      ]
    )
    expect(result).toEqual({
      T1: { farming: 150, mining: 10 },
      T2: { farming: 20, mining: 1 },
    })
  })

  it("matches players of an individual competition to teams by normalised RSN", () => {
    const result = teamGains(
      [
        gp("j ring", null, { farming: 100 }),
        gp("zed", null, { farming: 30 }),
        gp("nobody", null, { farming: 5 }),
      ],
      [
        { id: "T1", womTeamName: null, memberRsns: ["J_Ring", "Zed"] },
        { id: "T2", womTeamName: null, memberRsns: ["Other"] },
      ]
    )
    expect(result).toEqual({ T1: { farming: 130 } })
  })
})
