/** Space between two items of a column, and between two columns, in px. */
export const COLUMN_GAP = 14

/** Padding on each side of the Tile's columns. */
export const TILE_PADDING = 16
/** Height of the Tile's header. */
export const TILE_HEADER = 43
/** Width of the Tile around its columns: padding and 1 px borders. */
export const TILE_CHROME_X = 2 * TILE_PADDING + 2
/** Height around them: header, a column gap above, padding below, borders. */
export const TILE_CHROME_Y = TILE_HEADER + COLUMN_GAP + TILE_PADDING + 2
/** Space kept free around the Tile when it is fitted into the view. */
export const VIEW_MARGIN_X = 48
/** Same, vertically. Leaves room for the zoom buttons at the bottom. */
export const VIEW_MARGIN_Y = 80

/** Opening the canvas never goes below this zoom. */
export const READABLE_ZOOM = 0.7

/** Unscaled size in px (what `offsetWidth` and `offsetHeight` give). */
export interface Size {
  width: number
  height: number
}

/** One column: the items from `start` up to, but not including, `end`. */
export interface ColumnRun {
  start: number
  end: number
}

/**
 * Cuts the items into `count` consecutive columns that are about equally tall.
 * The order never changes: read down one column and then the next.
 */
export function balanceColumns(
  heights: readonly number[],
  count: number
): ColumnRun[] {
  const total = heights.length
  const columns = Math.min(count, total)

  const offsets = [0]
  heights.forEach((height, i) =>
    offsets.push(offsets[i]! + height + COLUMN_GAP)
  )
  // The 4th power punishes tall columns, so the heights come out even.
  const cost = (start: number, end: number) =>
    (offsets[end]! - offsets[start]!) ** 4

  // Lowest cost of putting the first `end` items in the columns so far.
  let lowest = [0, ...Array<number>(total).fill(Infinity)]
  // starts[column][end]: where that cheapest last column begins.
  const starts: number[][] = []
  for (let column = 0; column < columns; column++) {
    const next = Array<number>(total + 1).fill(Infinity)
    const from = Array<number>(total + 1).fill(0)
    for (let end = column + 1; end <= total; end++) {
      for (let start = column; start < end; start++) {
        const value = lowest[start]! + cost(start, end)
        if (value < next[end]!) {
          next[end] = value
          from[end] = start
        }
      }
    }
    lowest = next
    starts.push(from)
  }

  const runs: ColumnRun[] = []
  let end = total
  for (const from of starts.reverse()) {
    const start = from[end]!
    runs.unshift({ start, end })
    end = start
  }
  return runs
}

/** The zoom, at most 100%, that shows the whole Tile with this many columns. */
function fittingZoom(items: readonly Size[], count: number, view: Size) {
  const columns = balanceColumns(
    items.map((item) => item.height),
    count
  ).map(({ start, end }) => items.slice(start, end))

  const gaps = (n: number) => Math.max(n - 1, 0) * COLUMN_GAP
  const width =
    TILE_CHROME_X +
    gaps(columns.length) +
    columns.reduce(
      (sum, column) => sum + Math.max(...column.map((item) => item.width)),
      0
    )
  const height =
    TILE_CHROME_Y +
    Math.max(
      ...columns.map((column) =>
        column.reduce((sum, item) => sum + item.height, gaps(column.length))
      )
    )

  return Math.min(
    1,
    (view.width - VIEW_MARGIN_X) / width,
    (view.height - VIEW_MARGIN_Y) / height
  )
}

/**
 * The number of columns that can be shown largest; on a tie, the fewest. For
 * opening, "Fit to screen" and a change of the window width.
 */
export function bestColumnCount(items: readonly Size[], view: Size): number {
  let best = 1
  let largest = 0
  for (let count = 1; count <= items.length; count++) {
    const zoom = fittingZoom(items, count, view)
    // The margin keeps rounding noise from counting as larger.
    if (zoom > largest + 0.001) {
      largest = zoom
      best = count
    }
  }
  return best
}

/**
 * The number of columns after a change to the tree. It only grows, and only
 * when the Tile no longer fits at a readable zoom, so the layout stays calm.
 */
export function nextColumnCount(
  current: number,
  items: readonly Size[],
  view: Size
): number {
  const kept = Math.max(1, Math.min(current, items.length))
  if (fittingZoom(items, kept, view) >= READABLE_ZOOM) return kept
  return Math.max(kept, bestColumnCount(items, view))
}
