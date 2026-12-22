import {
  balanceColumns,
  bestColumnCount,
  nextColumnCount,
} from "../canvas-columns"

describe("balanceColumns", () => {
  it("cuts the items into consecutive runs that are about equally tall", () => {
    expect(balanceColumns([100, 100, 100, 300], 2)).toEqual([
      { start: 0, end: 3 },
      { start: 3, end: 4 },
    ])
  })

  it("keeps every item once and in order, whatever the heights", () => {
    const heights = [40, 312, 40, 96, 520, 40, 200, 40]
    for (let count = 1; count <= heights.length; count++) {
      const runs = balanceColumns(heights, count)
      expect(runs).toHaveLength(count)
      expect(
        runs.flatMap(({ start, end }) => heights.slice(start, end))
      ).toEqual(heights)
    }
  })

  it("never makes an empty column", () => {
    expect(balanceColumns([40, 40], 5)).toEqual([
      { start: 0, end: 1 },
      { start: 1, end: 2 },
    ])
    expect(balanceColumns([], 3)).toEqual([])
  })
})

describe("bestColumnCount", () => {
  const items = (count: number, width: number, height: number) =>
    Array.from({ length: count }, () => ({ width, height }))

  it("picks the count that can be shown largest", () => {
    // In the 1000 x 600 inside the margins: one column is 1465 tall (41%), two are 763 tall (79%), three are 902 x 529 (100%).
    expect(
      bestColumnCount(items(6, 280, 220), { width: 1048, height: 680 })
    ).toBe(3)
  })

  it("picks the fewest on a tie", () => {
    // Everything fits at 100% in one column already.
    expect(
      bestColumnCount(items(3, 280, 40), { width: 2000, height: 1000 })
    ).toBe(1)
  })

  it("prefers one column in a tall, narrow view", () => {
    expect(
      bestColumnCount(items(4, 280, 100), { width: 400, height: 900 })
    ).toBe(1)
  })

  it("is one column for an empty Tile", () => {
    expect(bestColumnCount([], { width: 1000, height: 600 })).toBe(1)
  })
})

describe("nextColumnCount", () => {
  const view = { width: 1048, height: 680 }
  const items = (count: number) =>
    Array.from({ length: count }, () => ({ width: 280, height: 220 }))

  it("stays while the Tile still fits at 70%, even if more columns would show larger", () => {
    // Two columns of three: 763 tall, fits at 79%; three columns would be 100%.
    expect(nextColumnCount(2, items(6), view)).toBe(2)
  })

  it("grows to the best count once the Tile no longer fits at 70%", () => {
    // Two columns of four: 997 tall, 60%. Three: 763 tall, 79%. Four: 1196
    // wide, 84%.
    expect(nextColumnCount(2, items(8), view)).toBe(4)
  })

  it("never shrinks, even if fewer columns would show larger", () => {
    expect(nextColumnCount(3, items(3), { width: 600, height: 900 })).toBe(3)
  })

  it("has no more columns than items, and at least one", () => {
    expect(nextColumnCount(3, items(2), view)).toBe(2)
    expect(nextColumnCount(3, [], view)).toBe(1)
  })
})
