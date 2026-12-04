import {
  isPluginVersionOutdated,
  runeliteVersionPolicy,
} from "@/lib/runelite-api"

describe("isPluginVersionOutdated", () => {
  it.each([
    ["1.3.0", "1.4.0", true],
    ["1.4.0", "1.4.0", false],
    ["1.10.0", "1.9.0", false],
    ["1.9.9", "1.10.0", true],
    ["2.0", "1.99.99", false],
    ["1.4", "1.4.1", true],
    ["1.4.0-SNAPSHOT", "1.4.0", false],
  ])(
    "plugin %s against minimum %s is outdated: %s",
    (version, min, outdated) => {
      expect(isPluginVersionOutdated(version, min)).toBe(outdated)
    }
  )

  it("does not call a version it cannot read outdated", () => {
    expect(isPluginVersionOutdated("dev-build", "1.4.0")).toBe(false)
  })
})

describe("runeliteVersionPolicy", () => {
  it("defaults to minimum 1.0.0, not enforced", () => {
    expect(runeliteVersionPolicy({})).toEqual({
      minPluginVersion: "1.0.0",
      enforced: false,
    })
  })

  it("reads the minimum and the enforcement flag from the environment", () => {
    expect(
      runeliteVersionPolicy({
        RUNELITE_MIN_PLUGIN_VERSION: "1.4.0",
        RUNELITE_ENFORCE_MIN_PLUGIN_VERSION: "on",
      })
    ).toEqual({ minPluginVersion: "1.4.0", enforced: true })
  })

  it("ignores a minimum that is not a version", () => {
    expect(
      runeliteVersionPolicy({ RUNELITE_MIN_PLUGIN_VERSION: "latest" })
        .minPluginVersion
    ).toBe("1.0.0")
  })
})
