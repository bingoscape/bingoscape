import {
  dropMarker,
  findDropPosition,
  isSamePlace,
  type CanvasGeometry,
  type CanvasNode,
  type Rect,
} from "../canvas-drop"

const goal = (id: string): CanvasNode => ({ id, type: "goal" })
const group = (id: string, children: CanvasNode[]): CanvasNode => ({
  id,
  type: "group",
  children,
})
const rect = (
  left: number,
  top: number,
  right: number,
  bottom: number
): Rect => ({ left, top, right, bottom })

/**
 * The Tile at 100%, with two columns:
 *
 *   a           b
 *   G: g1, g2   H: h1, I: i1
 */
const tree = [
  goal("a"),
  group("G", [goal("g1"), goal("g2")]),
  goal("b"),
  group("H", [goal("h1"), group("I", [goal("i1")])]),
]
const geometry: CanvasGeometry = {
  view: rect(0, 0, 1000, 800),
  tile: rect(100, 100, 726, 484),
  zoom: 1,
  nodes: new Map([
    ["a", rect(116, 160, 406, 200)],
    ["G", rect(116, 214, 406, 385)],
    ["g1", rect(126, 257, 396, 297)],
    ["g2", rect(126, 305, 396, 345)],
    ["b", rect(420, 160, 710, 200)],
    ["H", rect(420, 214, 710, 468)],
    ["h1", rect(430, 257, 700, 297)],
    ["I", rect(430, 305, 700, 428)],
    ["i1", rect(440, 348, 690, 388)],
  ]),
}
const at = (
  x: number,
  y: number,
  draggedIds: string[] = [],
  where: CanvasGeometry = geometry
) => findDropPosition(tree, where, { x, y }, draggedIds)

describe("findDropPosition", () => {
  it("is before the first item of the column whose middle is below the pointer", () => {
    expect(at(500, 170)).toEqual({
      parentId: null,
      index: 2,
      atColumnEnd: false,
    })
    expect(at(500, 190)).toEqual({
      parentId: null,
      index: 3,
      atColumnEnd: false,
    })
  })

  it("is at the end of the column when the pointer is below its last item", () => {
    // Below G, so before b in the tree, but marked under G.
    expect(at(200, 395)).toEqual({
      parentId: null,
      index: 2,
      atColumnEnd: true,
    })
  })

  it("is in the innermost group under the pointer", () => {
    expect(at(500, 270)).toMatchObject({ parentId: "H", index: 0 })
    expect(at(500, 360)).toMatchObject({ parentId: "I", index: 0 })
    expect(at(500, 400)).toMatchObject({ parentId: "I", index: 1 })
  })

  it("leaves the rim of a group to its parent", () => {
    expect(at(424, 350)).toMatchObject({ parentId: null, index: 4 })
    expect(at(434, 360)).toMatchObject({ parentId: "H" })
  })

  it("does not count the dragged items", () => {
    expect(at(200, 210, ["a"])).toMatchObject({ parentId: null, index: 0 })
    expect(at(200, 340, ["g1"])).toMatchObject({ parentId: "G", index: 1 })
  })

  it("still finds a column when all its items are dragged", () => {
    expect(at(500, 300, ["b", "H"])).toEqual({
      parentId: null,
      index: 2,
      atColumnEnd: false,
    })
  })

  it("never puts a group into itself or its descendants", () => {
    expect(at(500, 270, ["H"])).toMatchObject({ parentId: null, index: 3 })
    expect(at(500, 360, ["H"])).toMatchObject({ parentId: null, index: 3 })
    expect(at(500, 360, ["I"])).toMatchObject({ parentId: "H", index: 1 })
  })

  it("is nowhere outside the Tile or the visible canvas", () => {
    expect(at(50, 300)).toBeNull()
    const scrolledOff = { ...geometry, view: rect(0, 0, 1000, 180) }
    expect(at(500, 170, [], scrolledOff)).not.toBeNull()
    expect(at(500, 190, [], scrolledOff)).toBeNull()
  })

  it("reads a two-column group down and then across", () => {
    const ids = ["1", "2", "3", "4", "5", "6", "7", "8", "9"]
    const wide = [group("W", ids.map(goal))]
    const nodes = new Map([["W", rect(116, 160, 726, 460)]])
    ids.forEach((id, i) => {
      const left = i < 5 ? 126 : 424
      const top = 203 + (i % 5) * 48
      nodes.set(id, rect(left, top, left + 290, top + 40))
    })
    const drop = (x: number, y: number) =>
      findDropPosition(
        wide,
        { ...geometry, tile: rect(100, 100, 742, 476), nodes },
        { x, y },
        []
      )
    expect(drop(200, 260)).toMatchObject({ parentId: "W", index: 1 })
    expect(drop(200, 440)).toEqual({
      parentId: "W",
      index: 5,
      atColumnEnd: true,
    })
    expect(drop(500, 210)).toEqual({
      parentId: "W",
      index: 5,
      atColumnEnd: false,
    })
    expect(drop(500, 440)).toEqual({
      parentId: "W",
      index: 9,
      atColumnEnd: true,
    })
  })

  it.each([0.4, 0.7, 1.5])("finds the same places at zoom %d", (zoom) => {
    const place = (x: number, y: number) => ({
      x: 37 + x * zoom,
      y: y * zoom - 21,
    })
    const scale = (r: Rect): Rect => {
      const topLeft = place(r.left, r.top)
      const bottomRight = place(r.right, r.bottom)
      return rect(topLeft.x, topLeft.y, bottomRight.x, bottomRight.y)
    }
    const zoomed: CanvasGeometry = {
      view: rect(-100, -100, 2000, 2000),
      tile: scale(geometry.tile),
      nodes: new Map([...geometry.nodes].map(([id, r]) => [id, scale(r)])),
      zoom,
    }
    for (let x = 90.3; x < 740; x += 13) {
      for (let y = 90.3; y < 500; y += 11) {
        expect(findDropPosition(tree, zoomed, place(x, y), ["g1"])).toEqual(
          at(x, y, ["g1"])
        )
      }
    }
  })
})

describe("isSamePlace", () => {
  it("is true when the drop would change nothing", () => {
    const place = (parentId: string | null, index: number) => ({
      parentId,
      index,
      atColumnEnd: false,
    })
    expect(isSamePlace(tree, place("G", 0), ["g1"])).toBe(true)
    expect(isSamePlace(tree, place("G", 1), ["g1"])).toBe(false)
    expect(isSamePlace(tree, place(null, 0), ["g1"])).toBe(false)
    expect(isSamePlace(tree, place("I", 0), ["i1"])).toBe(true)
  })

  it("compares several items as the block they become", () => {
    const place = (index: number) => ({
      parentId: null,
      index,
      atColumnEnd: false,
    })
    expect(isSamePlace(tree, place(1), ["b", "G"])).toBe(true)
    // a and b have G between them, so they would close up.
    expect(isSamePlace(tree, place(0), ["a", "b"])).toBe(false)
  })
})

describe("dropMarker", () => {
  const marker = (
    parentId: string | null,
    index: number,
    { atColumnEnd = false, draggedIds = [] as string[], where = geometry } = {}
  ) => dropMarker(tree, where, { parentId, index, atColumnEnd }, draggedIds)

  it("is centred in the space above the next item", () => {
    // H starts at 214 and b ends at 200.
    expect(marker(null, 3)).toEqual({
      left: 420,
      top: 205,
      width: 290,
      height: 4,
    })
    // g1 ends at 297 and g2 starts at 305.
    expect(marker("G", 1)).toEqual({
      left: 126,
      top: 299,
      width: 270,
      height: 4,
    })
  })

  it("stays below the last item at the end of a column", () => {
    expect(marker(null, 2, { atColumnEnd: true })).toMatchObject({
      left: 116,
      top: 390,
    })
  })

  it("is below the last item when nothing follows", () => {
    expect(marker("G", 2)).toMatchObject({ left: 126, top: 347 })
  })

  it("skips the dragged items", () => {
    expect(marker("G", 0, { draggedIds: ["g1"] })).toMatchObject({ top: 299 })
  })

  it("is below the header of a group with nothing left in it", () => {
    // The body of I starts at 348, inset by 10.
    expect(marker("I", 0, { draggedIds: ["i1"] })).toMatchObject({
      left: 440,
      top: 348,
      width: 250,
    })
  })

  it("keeps its thickness when zoomed, in a space that shrinks", () => {
    const where = {
      ...geometry,
      zoom: 0.5,
      nodes: new Map([
        ["g1", rect(63, 128.5, 198, 148.5)],
        ["g2", rect(63, 152.5, 198, 172.5)],
      ]),
    }
    expect(marker("G", 1, { where })).toEqual({
      left: 63,
      top: 148.5,
      width: 135,
      height: 4,
    })
  })
})
