/**
 * Release helpers for CHANGELOG.md (Keep a Changelog). Plain TypeScript with
 * erasable types only, so the release workflows run it with `node` directly.
 *
 *   node scripts/release/changelog.ts cut <version> <date>   rewrites CHANGELOG.md
 *   node scripts/release/changelog.ts notes <version>        prints the release notes
 */
import fs from "node:fs"

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/
const HEADING = /^## /m

interface Section {
  heading: string
  /** "Unreleased", a version such as "1.1.0", or null for any other heading. */
  name: string | null
  body: string
}

function parseVersion(version: string): [number, number, number] {
  const match = VERSION.exec(version)
  if (!match) throw new Error(`Not a version: ${version}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function isNewer(a: string, b: string): boolean {
  const [x, y] = [parseVersion(a), parseVersion(b)]
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i]! > y[i]!
  }
  return false
}

/** The text before the first `## ` heading, and every `## ` section after it. */
function split(changelog: string): { preamble: string; sections: Section[] } {
  const start = changelog.search(HEADING)
  if (start === -1) return { preamble: changelog, sections: [] }
  const parts = changelog.slice(start).split(/^(?=## )/m)
  const sections = parts.map((part) => {
    const newline = part.indexOf("\n")
    const heading = newline === -1 ? part : part.slice(0, newline)
    const body = newline === -1 ? "" : part.slice(newline + 1)
    const name = /^## \[([^\]]+)\]/.exec(heading)?.[1] ?? null
    return { heading, name, body }
  })
  return { preamble: changelog.slice(0, start), sections }
}

/**
 * Moves the entries under [Unreleased] into a new `## [version] - date`
 * section and leaves [Unreleased] empty.
 */
export function cutRelease(
  changelog: string,
  version: string,
  date: string
): string {
  parseVersion(version)
  const { preamble, sections } = split(changelog)
  const unreleased = sections.find((s) => s.name === "Unreleased")
  if (!unreleased) throw new Error("CHANGELOG.md has no [Unreleased] section")
  if (unreleased.body.trim() === "")
    throw new Error("No entries under [Unreleased]")

  const latest = sections.find(
    (s) => s.name !== null && VERSION.test(s.name)
  )?.name
  if (latest && !isNewer(version, latest)) {
    throw new Error(`${version} is not newer than ${latest}`)
  }

  const released: Section = {
    heading: `## [${version}] - ${date}`,
    name: version,
    body: unreleased.body,
  }
  const result = sections.flatMap((s) =>
    s === unreleased ? [{ ...s, body: "\n" }, released] : [s]
  )
  return preamble + result.map((s) => `${s.heading}\n${s.body}`).join("")
}

/** The entries of one released version, without its heading. */
export function releaseNotes(changelog: string, version: string): string {
  const section = split(changelog).sections.find((s) => s.name === version)
  if (!section) throw new Error(`CHANGELOG.md has no section for ${version}`)
  return section.body.trim()
}

if (process.argv[1]?.endsWith("changelog.ts")) {
  const [command, version, date] = process.argv.slice(2)
  const file = "CHANGELOG.md"
  if (command === "cut" && version && date) {
    fs.writeFileSync(
      file,
      cutRelease(fs.readFileSync(file, "utf8"), version, date)
    )
  } else if (command === "notes" && version) {
    process.stdout.write(
      `${releaseNotes(fs.readFileSync(file, "utf8"), version)}\n`
    )
  } else {
    console.error("Usage: changelog.ts cut <version> <date> | notes <version>")
    process.exit(2)
  }
}
