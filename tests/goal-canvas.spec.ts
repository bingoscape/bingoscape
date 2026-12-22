import { expect, test, type Locator, type Page } from "@playwright/test"
import { db } from "../src/server/db"
import { goalGroups, goals, tiles } from "../src/server/db/schema"
import { eq } from "drizzle-orm"
import {
  createUser,
  seedEvent,
  signIn,
  type SeededEvent,
} from "./utils/seed-event"

/**
 * The Goal canvas (`?view=canvas`): one Tile's Goal tree, changed by pointer
 * and keyboard. Every test reloads the page at the end, so it also checks what
 * was saved.
 */

/** Goals by name, groups as `{ name: children }`. */
type Tree = (string | Record<string, Tree>)[]

const suffix = Date.now().toString(36)
let manager: SeededEvent
let player: SeededEvent

// They share a Tile, so they run one after another.
test.describe.configure({ mode: "default" })
test.setTimeout(180_000)
test.use({ viewport: { width: 1440, height: 900 } })

test.beforeAll(async () => {
  const seed = async (role: "admin" | "participant") => {
    const username = `canvas${role}${suffix}`
    return seedEvent({
      userId: await createUser(username),
      username,
      role,
      boards: [{ title: "Winter Bingo", rows: 2, columns: 2 }],
    })
  }
  manager = await seed("admin")
  player = await seed("participant")
})

const firstTile = ({ boards, firstTileByBoard }: SeededEvent) =>
  firstTileByBoard[boards[0]!.id]!

async function seedTree(tileId: string, tree: Tree) {
  await db.delete(goals).where(eq(goals.tileId, tileId))
  await db.delete(goalGroups).where(eq(goalGroups.tileId, tileId))
  const add = async (items: Tree, parentGroupId: string | null) => {
    for (const [orderIndex, item] of items.entries()) {
      const place = { tileId, parentGroupId, orderIndex }
      if (typeof item === "string") {
        await db
          .insert(goals)
          .values({ ...place, description: item, targetValue: 1 })
        continue
      }
      const [name, children] = Object.entries(item)[0]!
      const [group] = await db
        .insert(goalGroups)
        .values({ ...place, name, logicalOperator: "AND" })
        .returning()
      await add(children, group!.id)
    }
  }
  await add(tree, null)
}

/** A Goal or a group on the canvas. */
const item = (page: Page, name: string) =>
  page.getByRole("group", { name: new RegExp(`^(Goal|AND group): ${name}, `) })

/** What the canvas shows, read from the names of its boxes. */
const shown = (page: Page) =>
  page.evaluate(() => {
    const all = Array.from(
      document.querySelectorAll<HTMLElement>("[data-canvas-world] [data-id]")
    )
    const under = (parent: Element | null): Tree =>
      all
        .filter(
          (box) => (box.parentElement!.closest("[data-id]") ?? null) === parent
        )
        .map((box) => {
          const [, kind, name] = /^(.*?): (.*?), /.exec(box.ariaLabel!)!
          return kind === "Goal" ? name! : { [name!]: under(box) }
        })
    return under(null)
  })
const expectTree = (page: Page, tree: Tree) =>
  expect.poll(() => shown(page)).toEqual(tree)

/** The tree on the canvas now, and again after a reload. */
async function expectSaved(page: Page, tree: Tree) {
  await expectTree(page, tree)
  await expect(page.getByText("All changes saved")).toBeVisible()
  await page.reload()
  await expectTree(page, tree)
}

async function openCanvas(page: Page, tree: Tree) {
  const tileId = firstTile(manager)
  await seedTree(tileId, tree)
  await signIn(page, manager.username)
  await page.goto(`/events/${manager.eventId}?tile=${tileId}&view=canvas`)
  await expectTree(page, tree)
}

/** Drags by the grip and drops just above or below the middle of an item. */
async function drag(page: Page, from: Locator, to: Locator, below: boolean) {
  const start = (await from.locator("[data-grip]").first().boundingBox())!
  const x = start.x + start.width / 2
  const y = start.y + start.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 10, y + 10, { steps: 3 })
  const end = (await to.boundingBox())!
  await page.mouse.move(
    end.x + end.width / 2,
    end.y + end.height * (below ? 0.75 : 0.25),
    { steps: 8 }
  )
  await expect(page.getByTestId("drop-marker")).toBeVisible()
  await page.mouse.up()
}

test("opens from the Goals tab and goes back to the Board", async ({
  page,
}) => {
  const tileId = firstTile(manager)
  await seedTree(tileId, ["Nex", { Bandos: ["Chestplate"] }])
  await signIn(page, manager.username)
  await page.goto(`/events/${manager.eventId}?tile=${tileId}`)
  await page.getByRole("tab", { name: "Goals" }).click()
  await page.getByRole("button", { name: "Open canvas" }).click()
  await expect(page).toHaveURL(/view=canvas/)
  await expectTree(page, ["Nex", { Bandos: ["Chestplate"] }])

  const canvas = page.getByRole("region", { name: /^Goal canvas/ })
  await canvas.getByRole("button", { name: "Back to board" }).click()
  await expect(canvas).toBeHidden()
  await expect(page).not.toHaveURL(/view=canvas/)
})

test("moves by pointer while zoomed", async ({ page }) => {
  await openCanvas(page, ["A", { G: ["B", "C"] }, "D"])

  await page.getByRole("button", { name: "Zoom out" }).click()
  await page.getByRole("button", { name: "Zoom out" }).click()
  await expect(page.getByText("69%")).toBeVisible()
  await drag(page, item(page, "A"), item(page, "C"), false)
  await expectTree(page, [{ G: ["B", "A", "C"] }, "D"])

  await item(page, "D").hover()
  await page.keyboard.down("Control")
  await page.mouse.wheel(0, -400)
  await page.keyboard.up("Control")
  await expect(page.getByText("127%")).toBeVisible()
  await drag(page, item(page, "D"), item(page, "B"), false)
  await expectSaved(page, [{ G: ["D", "B", "A", "C"] }])
})

test("moves by keyboard", async ({ page }) => {
  await openCanvas(page, ["A", { G: ["B"] }])

  await item(page, "A").focus()
  await page.keyboard.press("m")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowDown")
  await expect(page.getByText("Moving A: Into G, place 2")).toBeVisible()
  await page.keyboard.press("Space")
  await expect(item(page, "A")).toBeFocused()
  await expectSaved(page, [{ G: ["B", "A"] }])
})

test("adds a Goal and a group, and edits them", async ({ page }) => {
  await openCanvas(page, ["A"])

  await page.getByRole("button", { name: "Add to the top level" }).click()
  await page.getByRole("menuitem", { name: /^Group/ }).click()
  await page.keyboard.type("Raids")
  await page.keyboard.press("Enter")
  await expect(item(page, "Raids")).toBeFocused()

  // The first menu fades out.
  await expect(page.getByRole("menu")).toHaveCount(0)
  await page.keyboard.press("a")
  await page.getByRole("menuitem", { name: /^Goal/ }).click()
  const add = page.getByRole("dialog", { name: "Add to Raids" })
  await add.getByRole("radio", { name: "Other" }).click()
  await add.getByRole("textbox").first().fill("Team photo")
  await page.keyboard.press("Enter")
  await expectTree(page, ["A", { Raids: ["Team photo"] }])
  await page.keyboard.press("Escape")

  await item(page, "A").focus()
  await page.keyboard.press("Enter")
  const edit = page.getByRole("dialog", { name: "Edit goal" })
  await edit.getByRole("textbox").first().fill("Fire cape")
  await edit.getByRole("button", { name: "Save" }).click()
  await expectSaved(page, ["Fire cape", { Raids: ["Team photo"] }])
})

test("selects, groups and moves several items", async ({ page }) => {
  await openCanvas(page, ["A", "B", { G: ["C"] }, "D"])

  await item(page, "D").click({ modifiers: ["ControlOrMeta"] })
  await expect(page.getByText("1 item selected", { exact: true })).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Group selected" })
  ).toBeDisabled()
  await item(page, "B").focus()
  await page.keyboard.press("Space")
  await page.getByRole("button", { name: "Group selected" }).click()
  await page.keyboard.type("Both")
  await page.keyboard.press("Enter")
  await expectTree(page, ["A", { Both: ["B", "D"] }, { G: ["C"] }])
  await expect(page.getByRole("group", { name: "Selection" })).toBeHidden()

  await item(page, "A").click({ modifiers: ["Shift"] })
  await item(page, "D").click({ modifiers: ["Shift"] })
  await drag(page, item(page, "A"), item(page, "C"), true)
  await expectSaved(page, [{ Both: ["B"] }, { G: ["C", "A", "D"] }])
})

test("a player gets the Board instead", async ({ page }) => {
  await signIn(page, player.username)
  const [tile] = await db
    .select({ title: tiles.title })
    .from(tiles)
    .where(eq(tiles.id, firstTile(player)))
  await page.goto(
    `/events/${player.eventId}?tile=${firstTile(player)}&view=canvas`
  )
  await expect(page.getByRole("grid", { name: /^Bingo board/ })).toBeVisible()
  await expect(page.getByText(tile!.title).first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Open canvas" })).toBeHidden()
  await expect(page.getByRole("region", { name: /^Goal canvas/ })).toBeHidden()
})
