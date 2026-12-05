import { isValidRsn, normalizeRsn, rsnMatches } from "@/lib/rsn"

describe("normalizeRsn", () => {
  it("lower-cases and treats spaces, underscores and hyphens alike", () => {
    expect(normalizeRsn("Iron_Man-BTW")).toBe("iron man btw")
    expect(normalizeRsn("iron man btw")).toBe("iron man btw")
  })

  it("trims and collapses separators, including the non-breaking space RuneLite reports", () => {
    expect(normalizeRsn("  Zezima  Jr ")).toBe("zezima jr")
  })

  it("returns null for empty or missing names", () => {
    expect(normalizeRsn(null)).toBeNull()
    expect(normalizeRsn(undefined)).toBeNull()
    expect(normalizeRsn("  ")).toBeNull()
  })
})

describe("rsnMatches", () => {
  it("matches names that differ only by case and separators", () => {
    expect(rsnMatches("Iron_Man", "iron man")).toBe(true)
    expect(rsnMatches("Iron-Man", "IRON_MAN")).toBe(true)
  })

  it("does not match different names", () => {
    expect(rsnMatches("Iron Man", "Iron Mann")).toBe(false)
  })

  it("never matches when either name is missing", () => {
    expect(rsnMatches(null, "Iron Man")).toBe(false)
    expect(rsnMatches("Iron Man", null)).toBe(false)
    expect(rsnMatches("", "")).toBe(false)
  })
})

describe("isValidRsn", () => {
  it("accepts letters, digits, spaces, hyphens and underscores up to 12 characters", () => {
    expect(isValidRsn("Iron_Man-99")).toBe(true)
    expect(isValidRsn("Zezima")).toBe(true)
  })

  it("rejects other characters and names that are too long", () => {
    expect(isValidRsn("Iron.Man")).toBe(false)
    expect(isValidRsn("abcdefghijklm")).toBe(false)
  })
})
