/**
 * @jest-environment node
 */
import { cutRelease, releaseNotes } from "../changelog"

const CHANGELOG = `# Changelog

All notable changes to BingoScape Next will be documented in this file.

## [Unreleased]

### Added

- Staff access

### Fixed

- Event timezone migration

## [1.1.0] - 2025-08-04

### Added

- Battleship boards

## [1.0.0] - 2025-07-XX

- First version

## Migration Guide

Some guide.
`

describe("cutRelease", () => {
  it("moves the Unreleased entries into a dated section for the version", () => {
    expect(cutRelease(CHANGELOG, "1.2.0", "2026-12-03")).toBe(`# Changelog

All notable changes to BingoScape Next will be documented in this file.

## [Unreleased]

## [1.2.0] - 2026-12-03

### Added

- Staff access

### Fixed

- Event timezone migration

## [1.1.0] - 2025-08-04

### Added

- Battleship boards

## [1.0.0] - 2025-07-XX

- First version

## Migration Guide

Some guide.
`)
  })

  it("refuses a release without Unreleased entries", () => {
    const empty = cutRelease(CHANGELOG, "1.2.0", "2026-12-03")
    expect(() => cutRelease(empty, "1.3.0", "2026-12-04")).toThrow(
      "No entries under [Unreleased]"
    )
  })

  it("refuses a version that is not newer than the latest release", () => {
    expect(() => cutRelease(CHANGELOG, "1.1.0", "2026-12-03")).toThrow(
      "1.1.0 is not newer than 1.1.0"
    )
    expect(() => cutRelease(CHANGELOG, "1.0.5", "2026-12-03")).toThrow(
      "1.0.5 is not newer than 1.1.0"
    )
  })

  it("refuses a version that is not plain semver", () => {
    expect(() => cutRelease(CHANGELOG, "v1.2.0", "2026-12-03")).toThrow(
      "Not a version: v1.2.0"
    )
  })
})

describe("releaseNotes", () => {
  it("returns the entries of one released version", () => {
    expect(releaseNotes(CHANGELOG, "1.1.0")).toBe(`### Added

- Battleship boards`)
  })

  it("stops at a section that is not a version", () => {
    expect(releaseNotes(CHANGELOG, "1.0.0")).toBe("- First version")
  })

  it("refuses a version the changelog does not have", () => {
    expect(() => releaseNotes(CHANGELOG, "9.9.9")).toThrow(
      "CHANGELOG.md has no section for 9.9.9"
    )
  })
})
