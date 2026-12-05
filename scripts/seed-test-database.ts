/**
 * The test environment's seed (#281): what a freshly reset test database
 * contains, so testers can start right away. Only the prepare-database
 * command (scripts/prepare-database.ts) runs it, after a guarded reset; it
 * never sees existing data. Lives outside src/ like every seeding script: it
 * writes memberships directly instead of through changeRole(), which the
 * membership write gate only allows there.
 *
 * One Clan owned by a placeholder owner, one public Event of that Clan with a
 * visible 5x5 Board of Tiles, and two Teams of two placeholder Players each.
 * The placeholder Players have no email, password or linked account, so
 * nobody can sign in as them: testers sign in with Discord and get full
 * access through SUPER_ADMIN_EMAILS.
 *
 * Plain inserts: the membership triggers (migration 0039) write the role
 * ledger for them, so the RBAC verification checks hold.
 */
import { drizzle } from "drizzle-orm/postgres-js"
import type postgres from "postgres"

import {
  bingos,
  clanMembers,
  clans,
  eventParticipants,
  events,
  teamMembers,
  teams,
  tiles,
  users,
} from "../src/server/db/schema"

const DAY_MS = 24 * 60 * 60 * 1000

const TILE_TITLES = [
  "Abyssal whip",
  "Dragon warhammer",
  "Zulrah's scales x5000",
  "Barrows chestplate",
  "Bandos tassets",
  "Armadyl crossbow",
  "Saradomin sword",
  "Zamorakian spear",
  "Dragon pickaxe",
  "Tanzanite fang",
  "Trident of the seas",
  "Occult necklace",
  "Abyssal dagger",
  "Dragon boots",
  "Granite maul",
  "Black mask",
  "Pet of any kind",
  "Fire cape",
  "100 Barrows chests",
  "Champion's cape",
  "Graceful outfit",
  "99 in any skill",
  "Clue scroll (elite)",
  "Dragon defender",
  "Infernal cape",
]

const TEAMS = [
  { name: "Team Red", players: ["Red Captain", "Red Player"] },
  { name: "Team Blue", players: ["Blue Captain", "Blue Player"] },
]

export async function seedTestDatabase(sql: postgres.Sql): Promise<void> {
  const db = drizzle(sql)

  await db.transaction(async (tx) => {
    const playerNames = TEAMS.flatMap((t) => t.players)
    const createdUsers = await tx
      .insert(users)
      .values(
        ["Seed Owner", ...playerNames].map((name) => ({
          name,
          runescapeName: name,
          emailVerified: null,
        }))
      )
      .returning({ id: users.id, name: users.name })
    const userId = (name: string) => {
      const user = createdUsers.find((u) => u.name === name)
      if (!user) throw new Error(`seed: no user ${name}`)
      return user.id
    }
    const ownerId = userId("Seed Owner")

    const [clan] = await tx
      .insert(clans)
      .values({
        name: "Seed Clan",
        description: "Seeded on the test environment.",
        ownerId,
      })
      .returning({ id: clans.id })
    if (!clan) throw new Error("seed: no clan")
    await tx.insert(clanMembers).values([
      { clanId: clan.id, userId: ownerId, role: "admin", isMain: true },
      ...playerNames.map((name) => ({
        clanId: clan.id,
        userId: userId(name),
        role: "member" as const,
        isMain: true,
      })),
    ])

    const now = Date.now()
    const [event] = await tx
      .insert(events)
      .values({
        title: "Seed Event",
        description: "Seeded on the test environment.",
        startDate: new Date(now - DAY_MS),
        endDate: new Date(now + 30 * DAY_MS),
        creatorId: ownerId,
        clanId: clan.id,
        public: true,
      })
      .returning({ id: events.id })
    if (!event) throw new Error("seed: no event")
    await tx.insert(eventParticipants).values([
      { eventId: event.id, userId: ownerId, role: "admin" },
      ...playerNames.map((name) => ({
        eventId: event.id,
        userId: userId(name),
        role: "participant" as const,
      })),
    ])

    const [board] = await tx
      .insert(bingos)
      .values({
        eventId: event.id,
        title: "Seed Board",
        description: "A 5x5 Board seeded on the test environment.",
        rows: 5,
        columns: 5,
        codephrase: "seed",
        visible: true,
      })
      .returning({ id: bingos.id })
    if (!board) throw new Error("seed: no board")
    await tx.insert(tiles).values(
      TILE_TITLES.map((title, index) => ({
        bingoId: board.id,
        title,
        description: `Obtain: ${title}.`,
        weight: 1 + (index % 3),
        index,
        isHidden: false,
      }))
    )

    for (const team of TEAMS) {
      const [created] = await tx
        .insert(teams)
        .values({ eventId: event.id, name: team.name })
        .returning({ id: teams.id })
      if (!created) throw new Error(`seed: no team ${team.name}`)
      await tx.insert(teamMembers).values(
        team.players.map((name, i) => ({
          teamId: created.id,
          eventId: event.id,
          userId: userId(name),
          isLeader: i === 0,
        }))
      )
    }
  })
}
