/**
 * @jest-environment node
 *
 * The order of a Tile's Goal tree and the actions that change it, on real
 * Postgres. Trees are written as "A" for a Goal and "G[A B]" for a group.
 */
import { eq } from "drizzle-orm"

import {
  exportBingoBoard,
  importBingoBoard,
} from "@/app/actions/bingo-import-export"
import { createGoals } from "@/app/actions/bingo"
import { applyGoalsToTiles } from "@/app/actions/goal-batch"
import {
  createGoalGroup,
  deleteGoalGroup,
  getGoalTree,
  groupGoalItems,
  placeGoalItems,
  updateGoalGroup,
  type GoalTreeNode,
} from "@/app/actions/goal-groups"
import { buildGoalTreeForAPI } from "@/lib/bingo-formatter"
import { buildGoalTree } from "@/lib/goal-tree"
import { getServerAuthSession } from "@/server/auth"
import { db } from "@/server/db"
import { bingos, goalGroups, goals, tiles } from "@/server/db/schema"
import {
  createAuthzFixture,
  type AuthzFixture,
} from "@/server/__tests__/helpers/authz-fixture"

jest.mock("@/server/auth", () => ({ getServerAuthSession: jest.fn() }))
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }))
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}))

const session = getServerAuthSession as jest.Mock
let f: AuthzFixture
let tileId: string
let otherTileId: string
/** Ids of the rows made by `addGoal` and `addGroup`, by name. */
let ids: Record<string, string>

async function addTile(bingoId = f.event1.bingoId) {
  const [tile] = await db
    .insert(tiles)
    .values({ bingoId, title: "T", description: "", weight: 1, index: 0 })
    .returning()
  return tile!.id
}

async function addGoal(
  name: string,
  orderIndex: number,
  parent: string | null = null,
  tile = tileId
) {
  const [row] = await db
    .insert(goals)
    .values({
      tileId: tile,
      parentGroupId: parent && ids[parent]!,
      description: name,
      targetValue: 1,
      orderIndex,
    })
    .returning()
  ids[name] = row!.id
}

async function addGroup(
  name: string,
  orderIndex: number,
  parent: string | null = null,
  values: Partial<typeof goalGroups.$inferInsert> = {}
) {
  const [row] = await db
    .insert(goalGroups)
    .values({
      tileId,
      parentGroupId: parent && ids[parent]!,
      name,
      logicalOperator: "AND",
      orderIndex,
      ...values,
    })
    .returning()
  ids[name] = row!.id
}

interface PrintableNode {
  type: "goal" | "group"
  children?: PrintableNode[]
  /** `GoalTreeNode` of the app keeps the fields here, the RuneLite one does not. */
  data?: unknown
}

function print(nodes: PrintableNode[]): string {
  return nodes
    .map((node) => {
      const data = (node.data ?? node) as {
        name?: string | null
        description?: string
      }
      return node.type === "group"
        ? `${data.name ?? "new"}[${print(node.children ?? [])}]`
        : data.description
    })
    .join(" ")
}

const shown = async (tile = tileId) => print(await getGoalTree(tile))

/** The tree as the Event page builds it from its flat lists. */
async function shownOnPage() {
  const tile = await db.query.tiles.findFirst({
    where: eq(tiles.id, tileId),
    with: { goals: true, goalGroups: true },
  })
  const tree: GoalTreeNode[] = buildGoalTree(tile!.goals, tile!.goalGroups)
  return print(tree)
}

beforeAll(async () => {
  f = await createAuthzFixture()
})
afterAll(async () => {
  await f.cleanup()
})
beforeEach(async () => {
  session.mockResolvedValue({ user: { id: f.users.admin } })
  ids = {}
  tileId = await addTile()
  otherTileId = await addTile()
})
afterEach(async () => {
  await db.delete(tiles).where(eq(tiles.id, tileId))
  await db.delete(tiles).where(eq(tiles.id, otherTileId))
})

describe("mixed order of Goals and groups", () => {
  /** Shown as "A G[B H[] C] D". */
  async function mixedTile() {
    await addGroup("G", 1)
    await addGoal("A", 0)
    await addGoal("D", 2)
    await addGoal("C", 2, "G")
    await addGroup("H", 1, "G")
    await addGoal("B", 0, "G")
  }
  const MIXED = "A G[B H[] C] D"

  it("is kept by every reader", async () => {
    await mixedTile()

    expect(await shown()).toBe(MIXED)
    expect(await shownOnPage()).toBe(MIXED)
    expect(print(await buildGoalTreeForAPI(tileId, null))).toBe(MIXED)
  })

  it("puts groups first, then the older one, when rows share an index", async () => {
    await addGoal("A", 0)
    await addGoal("B", 0)
    await addGroup("G", 0)
    await addGroup("H", 0)
    // Postgres moves an updated row behind the others.
    await db.update(goals).set({ targetValue: 2 }).where(eq(goals.id, ids.A!))

    expect(await shown()).toBe("G[] H[] A B")
    expect(await shownOnPage()).toBe("G[] H[] A B")
  })

  it("survives copying the Goals to another Tile", async () => {
    await mixedTile()

    const result = await applyGoalsToTiles(f.event1.bingoId, [otherTileId], {
      kind: "copy",
      sourceTileId: tileId,
    })

    expect(result.success).toBe(true)
    expect(await shown(otherTileId)).toBe(MIXED)
  })

  describe("in an export", () => {
    const importedIds: string[] = []
    afterEach(async () => {
      for (const id of importedIds.splice(0))
        await db.delete(bingos).where(eq(bingos.id, id))
    })

    async function importTiles(data: unknown) {
      const result = await importBingoBoard(f.event1.id, data)
      if (!result.success || !result.bingoId) {
        throw new Error(JSON.stringify(result))
      }
      importedIds.push(result.bingoId)
      return db.query.tiles.findMany({
        where: eq(tiles.bingoId, result.bingoId),
      })
    }

    it("survives export and import", async () => {
      await mixedTile()
      const exported = await exportBingoBoard(f.event1.bingoId)
      if ("error" in exported) throw new Error(exported.error)

      const [tile] = await importTiles({
        ...exported,
        tiles: exported.tiles.filter(({ goals }) => goals?.length === 4),
      })

      expect(await shown(tile!.id)).toBe(MIXED)
    })

    it("keeps the order of the file when it has no order indexes", async () => {
      const names = Array.from({ length: 12 }, (_, i) => `goal${i}`)
      const [tile] = await importTiles({
        version: "1.0",
        metadata: { title: "Old", rows: 1, columns: 1 },
        tiles: [
          {
            title: "T",
            description: "",
            weight: 1,
            index: 0,
            goals: names.map((description) => ({
              description,
              targetValue: 1,
            })),
          },
        ],
      })

      expect(await shown(tile!.id)).toBe(names.join(" "))
    })
  })

  it("adds a new group after all of its siblings", async () => {
    await addGoal("A", 0)
    await addGoal("B", 1)
    await addGroup("G", 2)
    await addGoal("C", 0, "G")

    await createGoalGroup(tileId, "AND")
    await createGoalGroup(tileId, "OR", ids.G)

    expect(await shown()).toBe("A B G[C new[]] new[]")
  })

  it("does not create a group inside another Tile's group", async () => {
    await addGroup("G", 0)

    const result = await createGoalGroup(otherTileId, "AND", ids.G)

    expect(result).toMatchObject({ success: false })
    expect(await shown()).toBe("G[]")
  })
})

describe("placeGoalItems", () => {
  /** "A B G[C H[D] E] F" */
  beforeEach(async () => {
    await addGoal("A", 0)
    await addGoal("B", 1)
    await addGroup("G", 2)
    await addGoal("C", 0, "G")
    await addGroup("H", 1, "G")
    await addGoal("D", 0, "H")
    await addGoal("E", 2, "G")
    await addGoal("F", 3)
  })
  const START = "A B G[C H[D] E] F"

  const place = (names: string[], parent: string | null, index?: number) =>
    placeGoalItems(
      tileId,
      names.map((name) => ids[name]!),
      { parentId: parent && ids[parent]!, index }
    )

  it.each<[string, string[], string | null, number | undefined, string]>([
    ["up", ["F"], null, 1, "A F B G[C H[D] E]"],
    // The index does not count the moved item: B and G stand before it.
    ["down", ["A"], null, 2, "B G[C H[D] E] A F"],
    ["into a group", ["A"], "G", 1, "B G[C A H[D] E] F"],
    ["to the top level", ["D"], null, 0, "D A B G[C H[] E] F"],
    ["a group", ["H"], null, 1, "A H[D] B G[C E] F"],
    ["to the end without an index", ["A"], "G", undefined, "B G[C H[D] E A] F"],
    ["to the end past the last index", ["A"], null, 99, "B G[C H[D] E] F A"],
    ["to where it already is", ["B"], null, 1, START],
    ["several, in tree order", ["F", "C", "A"], "H", 1, "B G[H[D A C F] E]"],
    [
      "a group once with its own content",
      ["D", "H"],
      null,
      0,
      "H[D] A B G[C E] F",
    ],
  ])("moves %s", async (_, names, parent, index, expected) => {
    expect(await place(names, parent, index)).toEqual({ success: true })
    expect(await shown()).toBe(expected)
  })

  it("places by the order shown when rows share an index", async () => {
    await db
      .update(goals)
      .set({ orderIndex: 0 })
      .where(eq(goals.tileId, tileId))
    await db
      .update(goalGroups)
      .set({ orderIndex: 0 })
      .where(eq(goalGroups.tileId, tileId))
    expect(await shown()).toBe("G[H[D] C E] A B F")

    await place(["F"], null, 1)
    expect(await shown()).toBe("G[H[D] C E] F A B")
  })

  it("keeps every item when two managers move at the same time", async () => {
    const results = await Promise.all([
      place(["A"], "G", 0),
      place(["B"], "H", 0),
      place(["G"], null, 0),
      place(["F"], "G", 0),
    ])

    expect(results.every(({ success }) => success)).toBe(true)
    expect((await shown()).match(/\w/g)!.sort().join("")).toBe("ABCDEFGH")
  })

  describe("refuses, and changes nothing,", () => {
    const unchanged = async () => expect(await shown()).toBe(START)

    it.each([
      ["itself", "G"],
      ["its descendant", "H"],
    ])("a group into %s, also among other items", async (_, target) => {
      const result = await place(["A", "G"], target, 0)
      expect(result).toMatchObject({
        success: false,
        error: "A group cannot be moved into itself",
      })
      await unchanged()
    })

    it("an item of another Tile among the moved ones", async () => {
      await addGoal("X", 0, null, otherTileId)
      expect(await place(["A", "X"], "G", 0)).toMatchObject({ success: false })
      await unchanged()
      expect(await shown(otherTileId)).toBe("X")
    })

    it("a target in another Tile", async () => {
      await addGroup("Y", 0, null, { tileId: otherTileId })
      expect(await place(["A"], "Y", 0)).toMatchObject({ success: false })
      await unchanged()
      expect(await shown(otherTileId)).toBe("Y[]")
    })

    it.each([-1, 0.5, NaN])("the index %d", async (index) => {
      expect(await place(["A"], null, index)).toMatchObject({ success: false })
      await unchanged()
    })

    it("no items", async () => {
      expect(await place([], null, 0)).toMatchObject({ success: false })
    })

    it("someone who may not manage the Board", async () => {
      session.mockResolvedValue({ user: { id: f.users.participant } })
      expect(await place(["A"], null, 1)).toMatchObject({ code: "FORBIDDEN" })
      session.mockResolvedValue({ user: { id: f.users.admin } })
      await unchanged()
    })
  })
})

describe("groupGoalItems", () => {
  /** "A G[B C H[]] D E" */
  beforeEach(async () => {
    await addGoal("A", 0)
    await addGroup("G", 1)
    await addGoal("B", 0, "G")
    await addGoal("C", 1, "G")
    await addGroup("H", 2, "G")
    await addGoal("D", 2)
    await addGoal("E", 3)
  })
  const START = "A G[B C H[]] D E"

  const group = (...names: string[]) =>
    groupGoalItems(
      tileId,
      names.map((name) => ids[name]!)
    )

  it("puts the items, in their order, in an AND group where the first one was", async () => {
    const result = await group("E", "G")

    expect(result).toMatchObject({
      success: true,
      group: {
        logicalOperator: "AND",
        minRequiredGoals: 1,
        name: null,
        parentGroupId: null,
      },
    })
    expect(await shown()).toBe("A new[G[B C H[]] E] D")
  })

  it("works inside a group", async () => {
    await group("H", "C")
    expect(await shown()).toBe("A G[B new[C H[]]] D E")
  })

  it("refuses items of another Tile", async () => {
    await addGoal("X", 0, null, otherTileId)
    expect(await group("A", "X")).toMatchObject({ success: false })
    expect(await shown()).toBe(START)
    expect(await shown(otherTileId)).toBe("X")
  })

  it.each([
    ["one item", ["A"]],
    ["the same item twice", ["A", "A"]],
    ["items with different parents", ["A", "B"]],
    ["a group and an item in it", ["G", "B"]],
  ])("refuses %s", async (_, names) => {
    expect(await group(...names)).toMatchObject({ success: false })
    expect(await shown()).toBe(START)
  })

  it("refuses someone who may not manage the Board", async () => {
    session.mockResolvedValue({ user: { id: f.users.participant } })
    expect(await group("A", "D")).toMatchObject({ code: "FORBIDDEN" })
  })
})

describe("deleteGoalGroup", () => {
  it("puts the contents where the group was, in order", async () => {
    await addGoal("A", 0)
    await addGoal("F", 1)
    await addGroup("G", 2)
    await addGoal("B", 0, "G")
    await addGroup("H", 1, "G")
    await addGoal("C", 0, "H")
    await addGoal("D", 2, "G")
    await addGoal("E", 3)

    expect(await deleteGoalGroup(ids.G!)).toEqual({ success: true })
    expect(await shown()).toBe("A F B H[C] D E")

    await deleteGoalGroup(ids.H!)
    expect(await shown()).toBe("A F B C D E")
  })

  it("keeps a Goal of another Tile that an older move put into the group", async () => {
    await addGroup("G", 0)
    await addGoal("X", 0, "G", otherTileId)

    await deleteGoalGroup(ids.G!)

    expect(await shown(otherTileId)).toBe("X")
  })
})

describe("updateGoalGroup", () => {
  it.each([
    ["OR", { logicalOperator: "SUM" }, 1],
    ["SUM", { logicalOperator: "AND" }, 1],
    ["SUM", { logicalOperator: "OR", minRequiredGoals: 2 }, 2],
    ["OR", { logicalOperator: "AND" }, 5],
    ["SUM", { logicalOperator: "SUM" }, 5],
    ["SUM", { name: "Renamed" }, 5],
  ] as const)(
    "a %s group with the number 5, updated with %j, then has %d",
    async (logicalOperator, updates, expected) => {
      await addGroup("G", 0, null, { logicalOperator, minRequiredGoals: 5 })

      await updateGoalGroup(ids.G!, updates)

      const [node] = await getGoalTree(tileId)
      expect(node!.data).toMatchObject({ minRequiredGoals: expected })
    }
  )

  it.each([0, -1, 1.5, NaN, 2_147_483_648, "2", null])(
    "refuses the number %p and changes nothing",
    async (minRequiredGoals) => {
      await addGroup("G", 0, null, {
        logicalOperator: "OR",
        minRequiredGoals: 5,
      })

      const result = await updateGoalGroup(ids.G!, {
        name: "Renamed",
        minRequiredGoals: minRequiredGoals as number,
      })

      expect(result).toMatchObject({
        success: false,
        error: "Enter a whole number from 1 to 2,147,483,647",
      })
      const [node] = await getGoalTree(tileId)
      expect(node!.data).toMatchObject({ name: "G", minRequiredGoals: 5 })
    }
  )
})

describe("createGoalGroup", () => {
  it.each([0, 1.5])("refuses the number %p", async (number) => {
    const result = await createGoalGroup(tileId, "OR", null, number)

    expect(result).toMatchObject({
      success: false,
      error: "Enter a whole number from 1 to 2,147,483,647",
    })
    expect(await getGoalTree(tileId)).toEqual([])
  })
})

describe("an id chosen by the client", () => {
  const id = "0b5f1c0e-6f0a-4c53-9a55-0d2f6d0f4c11"
  const task = { type: "generic", description: "X", targetValue: 1 } as const

  it("becomes the id of the new group or Goal", async () => {
    expect(await createGoalGroup(tileId, "AND", null, 1, id)).toMatchObject({
      success: true,
      group: { id },
    })
    const goalId = id.replace("0b", "1b")
    expect(
      await createGoals(tileId, [task], { parentGroupId: id, goalId })
    ).toMatchObject({ success: true, goals: [{ goal: { id: goalId } }] })
  })

  it("becomes the id of the group that a selection goes into", async () => {
    await addGoal("A", 0)
    await addGoal("B", 1)
    expect(await groupGoalItems(tileId, [ids.A!, ids.B!], id)).toMatchObject({
      success: true,
      group: { id },
    })
    expect(await shown()).toBe("new[A B]")
  })

  it("cannot be one that exists, nor be shared by several Goals", async () => {
    await addGoal("A", 0, null, otherTileId)

    expect(await createGoals(tileId, [task], { goalId: ids.A! })).toMatchObject(
      { success: false }
    )
    expect(
      await createGoals(tileId, [task, task], { goalId: id })
    ).toMatchObject({ success: false })
    expect(await shown(otherTileId)).toBe("A")
    expect(await getGoalTree(tileId)).toEqual([])
  })
})
