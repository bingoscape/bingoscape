import { relations, sql } from "drizzle-orm"
import {
  type AnyPgColumn,
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTableCreator,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core"

// Relative (not `@/`) so drizzle-kit can load this file; a plain module.
import type {
  DraftAutoPickRule,
  DraftOnTimeout,
  DraftOrderType,
  DraftPoolStatus,
  DraftStatus,
} from "../../lib/draft/constants"
import type { OsrsImageCacheStatus } from "../../lib/osrs-image-cache-status"

export const createTable = pgTableCreator((name) => `bingoscape-next_${name}`)

export const users = createTable(
  "user",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 255 }),
    email: varchar("email", { length: 255 }),
    emailVerified: timestamp("email_verified", {
      mode: "date",
      withTimezone: true,
    }).default(sql`CURRENT_TIMESTAMP`),
    image: varchar("image", { length: 255 }),
    runescapeName: varchar("runescapeName", { length: 255 }),
    // Username field for Credentials provider authentication
    // Nullable to support OAuth-only users (Discord, GitHub, Google)
    username: varchar("username", { length: 50 }),
    // Password field for Credentials provider authentication
    // Nullable to support OAuth-only users (Discord, GitHub, Google)
    password: varchar("password", { length: 255 }),
    // Read by the NextAuth app only (JWT revocation, RBAC 7/8, #190). Better
    // Auth deletes session rows instead; the column goes in phase 4 (#254).
    sessionRevokedAt: timestamp("session_revoked_at", { withTimezone: true }),
    // The email address an OAuth provider vouched for at the last sign-in
    // (normalised, lower case), NULL when the provider did not verify it or
    // the user never signed in through a provider. The super-admin allowlist
    // only honours an email that equals this column; `email_verified` cannot
    // be used because it defaults to CURRENT_TIMESTAMP.
    providerVerifiedEmail: varchar("provider_verified_email", { length: 255 }),
    // Better Auth's boolean `emailVerified` (epic #250); the timestamp above
    // stays for NextAuth until the contract phase.
    isEmailVerified: boolean("is_email_verified").default(false).notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // The app looks users up with `eq(users.username, name.toLowerCase())` and
    // NextAuth with `eq(users.email, email)`, so the indexes cover the raw
    // columns. Created by migration 0038 only when no duplicates exist (it
    // skips them with a NOTICE otherwise); see docs/DATABASE-MIGRATION.md.
    usernameUnique: uniqueIndex("users_username_unique").on(table.username),
    emailUnique: uniqueIndex("users_email_unique").on(table.email),
  })
)

export const usersRelations = relations(users, ({ many }) => ({
  accounts: many(accounts),
  eventParticipants: many(eventParticipants),
  teamMembers: many(teamMembers),
  createdEvents: many(events),
  clanMemberships: many(clanMembers),
  // Add relation to submissions
  submissions: many(submissions, { relationName: "submitter" }),
  reviewedSubmissions: many(submissions, { relationName: "reviewer" }),
  bingoTemplates: many(bingoTemplates), // Add this line
  apiKeys: many(apiKeys),
  registrationRequests: many(eventRegistrationRequests, {
    relationName: "requester",
  }), // Add relation to registration requests
  reviewedRegistrationRequests: many(eventRegistrationRequests, {
    relationName: "reviewer",
  }),
  playerMetadata: many(playerMetadata),
}))

export const accounts = createTable(
  "account",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 255 })
      // NextAuth's account types (old table, dropped in phase 4).
      .$type<"oauth" | "oidc" | "email" | "webauthn">()
      .notNull(),
    provider: varchar("provider", { length: 255 }).notNull(),
    providerAccountId: varchar("provider_account_id", {
      length: 255,
    }).notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: varchar("token_type", { length: 255 }),
    scope: varchar("scope", { length: 255 }),
    id_token: text("id_token"),
    session_state: varchar("session_state", { length: 255 }),
  },
  (account) => ({
    compoundKey: primaryKey({
      columns: [account.provider, account.providerAccountId],
    }),
    userIdIdx: index("account_user_id_idx").on(account.userId),
  })
)

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
}))

export const sessions = createTable(
  "session",
  {
    sessionToken: varchar("session_token", { length: 255 })
      .notNull()
      .primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expires: timestamp("expires", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
  },
  (session) => ({
    userIdIdx: index("session_user_id_idx").on(session.userId),
  })
)

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}))

export const verificationTokens = createTable(
  "verification_token",
  {
    identifier: varchar("identifier", { length: 255 }).notNull(),
    token: varchar("token", { length: 255 }).notNull(),
    expires: timestamp("expires", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
  },
  (vt) => ({
    compoundKey: primaryKey({ columns: [vt.identifier, vt.token] }),
  })
)

// Better Auth tables (epic #250). Property names are Better Auth's field
// names, so only the `user` table needs a field mapping. The NextAuth tables
// above stay until the contract phase; scripts/auth-copy.sql fills these.

export const authAccounts = createTable(
  "auth_account",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // "credential" for username/password sign-in, else the OAuth provider.
    providerId: varchar("provider_id", { length: 255 }).notNull(),
    // The provider's account id; the user id for "credential".
    accountId: varchar("account_id", { length: 255 }).notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      mode: "date",
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      mode: "date",
      withTimezone: true,
    }),
    scope: text("scope"),
    password: varchar("password", { length: 255 }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (account) => ({
    // One local account per provider identity; the copy relies on it.
    providerAccountUnique: uniqueIndex("auth_account_provider_account_unique").on(
      account.providerId,
      account.accountId
    ),
    userIdIdx: index("auth_account_user_id_idx").on(account.userId),
  })
)

export const authSessions = createTable(
  "auth_session",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: varchar("token", { length: 255 }).notNull().unique(),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (session) => ({
    userIdIdx: index("auth_session_user_id_idx").on(session.userId),
  })
)

export const authVerifications = createTable(
  "auth_verification",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (verification) => ({
    identifierIdx: index("auth_verification_identifier_idx").on(
      verification.identifier
    ),
  })
)

// Enums
// Change the submissionStatusEnum to remove "declined" and use clearer names
export const submissionStatusEnum = pgEnum("submission_status", [
  "pending",
  "approved", // renamed from "accepted"
  "needs_review", // renamed from "requires_interaction"
])
export const tileCompletionStatusEnum = pgEnum("tile_completion_status", [
  "incomplete",
  "completed",
  "needs_attention",
])
export const clanRoleEnum = pgEnum("clan_role", [
  "admin",
  "management",
  "member",
  "guest",
])
export const eventRoleEnum = pgEnum("event_role", [
  "admin",
  "management",
  "participant",
])
export const registrationStatusEnum = pgEnum("registration_status", [
  "pending",
  "approved",
  "rejected",
])
export const bingoTypeEnum = pgEnum("bingo_type", [
  "standard",
  "progression",
  "battleship",
])
export type BingoType = (typeof bingoTypeEnum.enumValues)[number]
export const gameTypeEnum = pgEnum("game_type", ["osrs", "rs3"])
export const logicalOperatorEnum = pgEnum("logical_operator", [
  "AND",
  "OR",
  "SUM",
])
export const goalTypeEnum = pgEnum("goal_type", ["generic", "item", "metric"])
export const skillLevelEnum = pgEnum("skill_level", [
  "beginner",
  "intermediate",
  "advanced",
  "expert",
  "pvmgod",
])

export const playerMetadata = createTable(
  "player_metadata",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    ehp: real("ehp"), // Efficient Hours Played (nullable)
    ehb: real("ehb"), // Efficient Hours Bossed (nullable)
    combatLevel: integer("combat_level"), // OSRS combat level from WiseOldMan
    totalLevel: integer("total_level"), // Total skill level from WiseOldMan
    skillLevel: skillLevelEnum("skill_level"), // Perceived skill level
    timezone: varchar("timezone", { length: 100 }), // e.g., "America/New_York", "Europe/London"
    dailyHoursAvailable: real("daily_hours_available"), // Planned daily participation time
    notes: text("notes"), // Management notes about the player
    runescapeNameOverride: varchar("runescape_name_override", { length: 255 }),
    womPlayerData: text("wom_player_data"), // JSON string of full WiseOldMan data (skills, bosses)
    lastFetchedFromWOM: timestamp("last_fetched_from_wom"), // Timestamp of last WOM fetch
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    // Unique constraint: one metadata record per user per event
    userEventUnique: uniqueIndex("player_metadata_user_event_unique").on(
      table.userId,
      table.eventId
    ),
  })
)

export const playerMetadataRelations = relations(playerMetadata, ({ one }) => ({
  user: one(users, {
    fields: [playerMetadata.userId],
    references: [users.id],
  }),
  event: one(events, {
    fields: [playerMetadata.eventId],
    references: [events.id],
  }),
}))

export const events = createTable("events", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: varchar("name", { length: 255 }).notNull(),
  description: varchar("description", { length: 1000 }),
  startDate: timestamp("start_date", {
    mode: "date",
    withTimezone: true,
  }).notNull(),
  endDate: timestamp("end_date", {
    mode: "date",
    withTimezone: true,
  }).notNull(),
  registrationDeadline: timestamp("registration_deadline", {
    mode: "date",
    withTimezone: true,
  }),
  timezone: varchar("timezone", { length: 100 }).notNull().default("UTC"),
  creatorId: uuid("creator_id").references(() => users.id, {
    onDelete: "set null",
  }),
  clanId: uuid("clan_id").references(() => clans.id, { onDelete: "set null" }),
  gameType: gameTypeEnum("game_type").default("osrs").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  locked: boolean("locked").default(false).notNull(),
  public: boolean("public").default(false).notNull(), // Renamed from 'visible' to 'public'
  basePrizePool: bigint("basePrizePool", { mode: "number" })
    .default(0)
    .notNull(),
  minimumBuyIn: bigint("minimumBuyIn", { mode: "number" }).default(0).notNull(),
  requiresApproval: boolean("requires_approval").default(false).notNull(), // New field for registration approval
})

export const eventsRelations = relations(events, ({ many, one }) => ({
  bingos: many(bingos),
  eventParticipants: many(eventParticipants),
  creator: one(users, {
    fields: [events.creatorId],
    references: [users.id],
  }),
  teams: many(teams),
  clan: one(clans, { fields: [events.clanId], references: [clans.id] }),
  invites: many(eventInvites),
  registrationRequests: many(eventRegistrationRequests), // Add relation to registration requests
  discordWebhooks: many(discordWebhooks),
  playerMetadata: many(playerMetadata),
  rules: many(eventRules),
}))

export const eventRules = createTable("event_rules", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  orderIndex: integer("order_index").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const eventRulesRelations = relations(eventRules, ({ one }) => ({
  event: one(events, {
    fields: [eventRules.eventId],
    references: [events.id],
  }),
}))

// New table for event registration requests
export const eventRegistrationRequests = createTable(
  "event_registration_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: registrationStatusEnum("status").default("pending").notNull(),
    message: text("message"), // Optional message from the user
    adminNotes: text("admin_notes"), // Optional notes from admin
    responseMessage: text("response_message"), // Optional response message to the user
    reviewedBy: uuid("reviewed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  }
)

export const eventRegistrationRequestsRelatixons = relations(
  eventRegistrationRequests,
  ({ one }) => ({
    event: one(events, {
      fields: [eventRegistrationRequests.eventId],
      references: [events.id],
    }),
    user: one(users, {
      fields: [eventRegistrationRequests.userId],
      references: [users.id],
      relationName: "requester",
    }),
    reviewer: one(users, {
      fields: [eventRegistrationRequests.reviewedBy],
      references: [users.id],
      relationName: "reviewer",
    }),
  })
)

export const bingos = createTable("bingos", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  rows: integer("rows").notNull(),
  columns: integer("columns").notNull(),
  codephrase: varchar("codephrase", { length: 255 }).notNull(),
  bingoType: bingoTypeEnum("bingo_type").default("standard").notNull(),
  tiersUnlockRequirement: integer("tiers_unlock_requirement")
    .default(5)
    .notNull(), // XP required to unlock next tier
  mainDiagonalBonusXP: integer("main_diagonal_bonus_xp").default(0).notNull(),
  antiDiagonalBonusXP: integer("anti_diagonal_bonus_xp").default(0).notNull(),
  completeBoardBonusXP: integer("complete_board_bonus_xp").default(0).notNull(), // Bonus XP for completing all tiles
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  locked: boolean("locked").default(false).notNull(),
  visible: boolean("visible").default(false).notNull(),
  scheduledUnlockDate: timestamp("scheduled_unlock_date", {
    mode: "date",
    withTimezone: true,
  }),
  womCompetitionId: integer("wom_competition_id"),
  womVerificationCode: varchar("wom_verification_code", { length: 255 }),
  // Tracker: the linked WOM competition's window, stored from every competition read
  womStartsAt: timestamp("wom_starts_at", { mode: "date", withTimezone: true }),
  womEndsAt: timestamp("wom_ends_at", { mode: "date", withTimezone: true }),
  trackerAutoSync: boolean("tracker_auto_sync").default(true).notNull(),
  trackerLastSyncedAt: timestamp("tracker_last_synced_at", {
    mode: "date",
    withTimezone: true,
  }),
  // 'scheduled' | 'manual', enforced by a CHECK constraint in the migration
  trackerLastSyncSource: varchar("tracker_last_sync_source", { length: 16 }).$type<
    "scheduled" | "manual"
  >(),
  trackerLastRefreshedAt: timestamp("tracker_last_refreshed_at", {
    mode: "date",
    withTimezone: true,
  }),
  trackerSyncError: text("tracker_sync_error"),
})

export const bingosRelations = relations(bingos, ({ one, many }) => ({
  event: one(events, {
    fields: [bingos.eventId],
    references: [events.id],
  }),
  tiles: many(tiles),
  tierProgress: many(teamTierProgress),
  tierXpRequirements: many(tierXpRequirements),
  rowBonuses: many(rowBonuses),
  columnBonuses: many(columnBonuses),
  shipRules: one(bingoShipRules),
  ships: many(battleshipShips),
}))

export const teams = createTable(
  "teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 255 }).notNull(),
    trackerTeamName: varchar("tracker_team_name", { length: 255 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    // Target of the composite foreign key on team_members(team_id, event_id),
    // which keeps team_members.event_id equal to the Team's Event.
    idEventUnique: unique("teams_id_event_id_unique").on(
      table.id,
      table.eventId
    ),
  })
)

export const teamsRelations = relations(teams, ({ many, one }) => ({
  teamMembers: many(teamMembers),
  event: one(events, {
    fields: [teams.eventId],
    references: [events.id],
  }),
  goalProgress: many(teamGoalProgress),
  tierProgress: many(teamTierProgress),
  battleshipShips: many(battleshipShips),
}))

export const teamMembers = createTable(
  "team_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    // Denormalised from teams.event_id so the database can enforce "a Player
    // is on at most one Team per Event". The composite foreign key below keeps
    // it equal to the Team's Event.
    eventId: uuid("event_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    isLeader: boolean("is_leader").default(false).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    teamEventFk: foreignKey({
      name: "team_members_team_event_fk",
      columns: [table.teamId, table.eventId],
      foreignColumns: [teams.id, teams.eventId],
    }).onDelete("cascade"),
    teamUserUnique: uniqueIndex("team_members_team_user_unique").on(
      table.teamId,
      table.userId
    ),
    eventUserUnique: uniqueIndex("team_members_event_user_unique").on(
      table.eventId,
      table.userId
    ),
    userIdx: index("team_members_user_idx").on(table.userId),
  })
)

export const teamMembersRelations = relations(teamMembers, ({ one }) => ({
  team: one(teams, {
    fields: [teamMembers.teamId],
    references: [teams.id],
  }),
  user: one(users, {
    fields: [teamMembers.userId],
    references: [users.id],
  }),
}))

export const tiles = createTable("tiles", {
  id: uuid("id").defaultRandom().primaryKey(),
  bingoId: uuid("bingo_id")
    .notNull()
    .references(() => bingos.id, { onDelete: "cascade" }),
  headerImage: varchar("header_image", { length: 255 }),
  title: text("title").notNull(),
  description: text("description").notNull(),
  weight: integer("weight").notNull(),
  index: integer("index").notNull(),
  isHidden: boolean("is_hidden").default(true).notNull(),
  tier: integer("tier").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const tilesRelations = relations(tiles, ({ one, many }) => ({
  bingo: one(bingos, {
    fields: [tiles.bingoId],
    references: [bingos.id],
  }),
  goals: many(goals),
  goalGroups: many(goalGroups),
  teamTileSubmissions: many(teamTileSubmissions),
  shipTiles: many(battleshipShipTiles),
}))

export const goalGroups = createTable("goal_groups", {
  id: uuid("id").defaultRandom().primaryKey(),
  tileId: uuid("tile_id")
    .notNull()
    .references(() => tiles.id, { onDelete: "cascade" }),

  parentGroupId: uuid("parent_group_id").references(
    (): AnyPgColumn => goalGroups.id,
    { onDelete: "cascade" }
  ),
  name: text("name"), // Optional custom name for the group
  logicalOperator: logicalOperatorEnum("logical_operator").notNull(),
  minRequiredGoals: integer("min_required_goals").notNull().default(1), // For OR: min goals complete. For SUM: target cumulative progress
  orderIndex: integer("order_index").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const goalGroupsRelations = relations(goalGroups, ({ one, many }) => ({
  tile: one(tiles, {
    fields: [goalGroups.tileId],
    references: [tiles.id],
  }),
  parentGroup: one(goalGroups, {
    fields: [goalGroups.parentGroupId],

    references: [goalGroups.id],
    relationName: "groupHierarchy",
  }),
  childGroups: many(goalGroups, {
    relationName: "groupHierarchy",
  }),
  goals: many(goals),
}))

export const goals = createTable("goals", {
  id: uuid("id").defaultRandom().primaryKey(),
  tileId: uuid("tile_id")
    .notNull()
    .references(() => tiles.id, { onDelete: "cascade" }),
  parentGroupId: uuid("parent_group_id").references(() => goalGroups.id, {
    onDelete: "cascade",
  }),
  description: text("description").notNull(),
  targetValue: integer("target_value").notNull(),
  goalType: goalTypeEnum("goal_type").notNull().default("generic"),
  orderIndex: integer("order_index").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const goalValues = createTable("goal_values", {
  id: uuid("id").defaultRandom().primaryKey(),
  goalId: uuid("goal_id")
    .notNull()
    .references(() => goals.id, { onDelete: "cascade" }),
  value: real("value").notNull(), // Using real for float values
  description: text("description").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const goalValuesRelations = relations(goalValues, ({ one }) => ({
  goal: one(goals, {
    fields: [goalValues.goalId],
    references: [goals.id],
  }),
}))

export const itemGoals = createTable("item_goals", {
  id: uuid("id").defaultRandom().primaryKey(),
  goalId: uuid("goal_id")
    .notNull()
    .unique()
    .references(() => goals.id, { onDelete: "cascade" }),
  itemId: integer("item_id").notNull(),
  baseName: text("base_name").notNull(),
  exactVariant: text("exact_variant"),
  imageUrl: text("image_url").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const itemGoalsRelations = relations(itemGoals, ({ one }) => ({
  goal: one(goals, {
    fields: [itemGoals.goalId],
    references: [goals.id],
  }),
}))

export const metricGoals = createTable("metric_goals", {
  id: uuid("id").defaultRandom().primaryKey(),
  goalId: uuid("goal_id")
    .notNull()
    .unique()
    .references(() => goals.id, { onDelete: "cascade" }),
  metricType: varchar("metric_type", { length: 50 }).notNull().default("skill"),
  metricName: varchar("metric_name", { length: 100 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const metricGoalsRelations = relations(metricGoals, ({ one }) => ({
  goal: one(goals, {
    fields: [metricGoals.goalId],
    references: [goals.id],
  }),
}))

export const goalsRelations = relations(goals, ({ one, many }) => ({
  tile: one(tiles, {
    fields: [goals.tileId],
    references: [tiles.id],
  }),
  parentGroup: one(goalGroups, {
    fields: [goals.parentGroupId],

    references: [goalGroups.id],
  }),
  teamProgress: many(teamGoalProgress),
  goalValues: many(goalValues),
  itemGoal: one(itemGoals, {
    fields: [goals.id],
    references: [itemGoals.goalId],
  }),
  metricGoal: one(metricGoals, {
    fields: [goals.id],
    references: [metricGoals.goalId],
  }),
}))

export const teamTileSubmissions = createTable(
  "team_tile_submissions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tileId: uuid("tile_id")
      .notNull()
      .references(() => tiles.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    status: tileCompletionStatusEnum("status").default("incomplete").notNull(),
    reviewedBy: uuid("reviewed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    notificationSent: boolean("notification_sent").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
    // Set (clock_timestamp()) only on the transition to completed; null otherwise
    completedAt: timestamp("completed_at"),
  },
  (table) => {
    return {
      tileTeamUnique: uniqueIndex("tile_team_unique").on(
        table.tileId,
        table.teamId
      ),
      completedAtIdIdx: index("tts_completed_at_id_idx").on(
        table.completedAt,
        table.id
      ),
    }
  }
)

export const teamTileSubmissionsRelations = relations(
  teamTileSubmissions,
  ({ one, many }) => ({
    tile: one(tiles, {
      fields: [teamTileSubmissions.tileId],
      references: [tiles.id],
    }),
    team: one(teams, {
      fields: [teamTileSubmissions.teamId],
      references: [teams.id],
    }),
    reviewer: one(users, {
      fields: [teamTileSubmissions.reviewedBy],
      references: [users.id],
    }),
    submissions: many(submissions),
  })
)

export const submissions = createTable(
  "submissions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamTileSubmissionId: uuid("team_tile_submission_id")
      .notNull()
      .references(() => teamTileSubmissions.id, { onDelete: "cascade" }),
    imageId: uuid("image_id")
      .notNull()
      .references(() => images.id, { onDelete: "cascade" }),
    // Add goalId to link submissions to specific goals
    goalId: uuid("goal_id").references(() => goals.id, {
      onDelete: "set null",
    }),
    // Add userId to track which user submitted the image
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Add submission value - can be from goalValues or custom
    submissionValue: real("submission_value").default(1.0).notNull(), // The actual value assigned to this submission
    // Add individual submission status
    status: submissionStatusEnum("status").default("pending").notNull(),
    reviewedBy: uuid("reviewed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at"),
    // Auto-submission metadata fields
    isAutoSubmission: boolean("is_auto_submission").default(false).notNull(),
    sourceNpcId: integer("source_npc_id"), // NPC ID that dropped the item (nullable)
    sourceName: varchar("source_name", { length: 255 }), // Name of source (NPC name, activity, etc.)
    sourceItemId: integer("source_item_id"), // Item ID that triggered the submission
    pluginAccountName: varchar("plugin_account_name", { length: 255 }), // Account name from plugin at time of submission
    // RuneLite `client.getAccountHash()` at the time of submission (a signed 64-bit number as text).
    pluginAccountHash: varchar("plugin_account_hash", { length: 32 }),
    // Plugin-chosen id of the in-game event; a repeat of (submitted_by, client_event_id) returns the first submission.
    clientEventId: varchar("client_event_id", { length: 64 }),
    // Why a goal-matched auto-submission was left for review instead of auto-approved
    // (`AUTO_MATCH_REASONS` in `@/lib/auto-submission`); null when auto-approved or unmatched.
    autoMatchReason: varchar("auto_match_reason", { length: 32 }),
    // How the game account (`plugin_account_hash`) relates to the submitter
    // (`ACCOUNT_LINK_STATUSES` in `@/lib/auto-submission`); null for manual
    // submissions and auto-submissions from before game accounts were tracked.
    accountLinkStatus: varchar("account_link_status", { length: 16 }),
    // The earlier submission of the same event whose screenshot has the same
    // bytes (`images.content_hash`); a reused screenshot is never auto-approved.
    // When the auto-submission route approved it without a reviewer; stays set
    // when a reviewer later takes the approval back (a reversal).
    autoApprovedAt: timestamp("auto_approved_at", { withTimezone: true }),
    duplicateOfSubmissionId: uuid("duplicate_of_submission_id").references(
      (): AnyPgColumn => submissions.id,
      { onDelete: "set null" }
    ),
    sourceType: varchar("source_type", { length: 100 }), // Type of source: "NPC loot", "Pickpocket", "Event reward", etc.
    locationWorldX: integer("location_world_x"),
    locationWorldY: integer("location_world_y"),
    locationPlane: integer("location_plane"),
    locationWorldNumber: integer("location_world_number"),
    locationRegionId: integer("location_region_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    createdAtIdIdx: index("submission_created_at_id_idx").on(
      table.createdAt,
      table.id
    ),
    teamTileCreatedAtIdx: index("submission_team_tile_created_at_idx").on(
      table.teamTileSubmissionId,
      table.createdAt
    ),
    clientEventUnique: uniqueIndex("submission_client_event_unique").on(
      table.submittedBy,
      table.clientEventId
    ),
  })
)

export const submissionComments = createTable("submission_comments", {
  id: uuid("id").defaultRandom().primaryKey(),
  submissionId: uuid("submission_id")
    .notNull()
    .references(() => submissions.id, { onDelete: "cascade" }),
  authorId: uuid("author_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  comment: text("comment").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const submissionCommentsRelations = relations(
  submissionComments,
  ({ one }) => ({
    submission: one(submissions, {
      fields: [submissionComments.submissionId],
      references: [submissions.id],
    }),
    author: one(users, {
      fields: [submissionComments.authorId],
      references: [users.id],
    }),
  })
)

export const submissionsRelations = relations(submissions, ({ one, many }) => ({
  image: one(images, {
    fields: [submissions.imageId],
    references: [images.id],
  }),
  teamTileSubmission: one(teamTileSubmissions, {
    fields: [submissions.teamTileSubmissionId],
    references: [teamTileSubmissions.id],
  }),
  // Add relation to goal
  goal: one(goals, {
    fields: [submissions.goalId],
    references: [goals.id],
  }),
  // Add relation to user
  user: one(users, {
    fields: [submissions.submittedBy],
    references: [users.id],
    relationName: "submitter",
  }),
  // Add relation to reviewer
  reviewer: one(users, {
    fields: [submissions.reviewedBy],
    references: [users.id],
    relationName: "reviewer",
  }),
  // Add relation to comments
  comments: many(submissionComments),
}))

export const eventParticipants = createTable(
  "event_participants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: eventRoleEnum("role").default("participant").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
    // Staff access (#268): set while a super-admin holds this admin row
    // because they joined from the console. Cleared by any later role change.
    elevatedBySuperAdminAt: timestamp("elevated_by_super_admin_at", {
      mode: "date",
      withTimezone: true,
    }),
    // The role before the super-admin was promoted; null when they were not a
    // member. Leaving restores it (or removes the row when null).
    previousRole: eventRoleEnum("previous_role"),
  },
  (table) => ({
    eventUserUnique: uniqueIndex("event_participants_event_user_unique").on(
      table.eventId,
      table.userId
    ),
    userIdx: index("event_participants_user_idx").on(table.userId),
    // "Which Events does this user manage?" without scanning every membership.
    managerIdx: index("event_participants_manager_idx")
      .on(table.userId, table.eventId)
      .where(sql`${table.role} IN ('admin', 'management')`),
  })
)

export const eventParticipantsRelations = relations(
  eventParticipants,
  ({ one, many }) => ({
    event: one(events, {
      fields: [eventParticipants.eventId],
      references: [events.id],
    }),
    user: one(users, {
      fields: [eventParticipants.userId],
      references: [users.id],
    }),
    buyIns: many(eventBuyIns),
    donations: many(eventDonations),
  })
)

export const clans = createTable("clans", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  description: varchar("description", { length: 1000 }),
  ownerId: uuid("owner_id")
    // .notNull()
    .references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const clansRelations = relations(clans, ({ many }) => ({
  members: many(clanMembers),
  events: many(events),
  invites: many(clanInvites),
}))

export const clanMembers = createTable(
  "clan_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clanId: uuid("clan_id")
      .notNull()
      .references(() => clans.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    isMain: boolean("is_main").notNull().default(false),
    role: clanRoleEnum("role").default("guest").notNull(),
    joinedAt: timestamp("joined_at").defaultNow().notNull(),
  },
  (table) => {
    return {
      uniqUserMainClan: uniqueIndex("uniq_user_main_clan")
        .on(table.userId)
        .where(sql`${table.isMain} = true`),
      uniqClanUser: uniqueIndex("uniq_clan_user").on(
        table.clanId,
        table.userId
      ),
    }
  }
)

export const clanMembersRelations = relations(clanMembers, ({ one }) => ({
  clan: one(clans, {
    fields: [clanMembers.clanId],
    references: [clans.id],
  }),
  user: one(users, {
    fields: [clanMembers.userId],
    references: [users.id],
  }),
}))

export const clanInvites = createTable("clan_invites", {
  id: uuid("id").defaultRandom().primaryKey(),
  clanId: uuid("clan_id")
    .notNull()
    .references(() => clans.id, { onDelete: "cascade" }),
  inviteCode: varchar("invite_code", { length: 10 }).notNull().unique(),
  expiresAt: timestamp("expires_at"), // NULL = permanent invite
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // An invite outlives the member who made it: nullable, set to NULL when that
  // user is deleted (the UI shows "Unknown").
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  label: varchar("label", { length: 100 }), // Optional friendly name
  maxUses: integer("max_uses"), // NULL = unlimited uses
  currentUses: integer("current_uses").default(0).notNull(),
  isActive: boolean("is_active").default(true).notNull(), // Soft delete flag
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const clanInvitesRelations = relations(clanInvites, ({ one }) => ({
  clan: one(clans, { fields: [clanInvites.clanId], references: [clans.id] }),
  creator: one(users, {
    fields: [clanInvites.createdBy],
    references: [users.id],
  }),
}))

export const eventInvites = createTable("event_invites", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  inviteCode: varchar("invite_code", { length: 10 }).notNull().unique(),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
})

export const eventInvitesRelations = relations(eventInvites, ({ one }) => ({
  event: one(events, {
    fields: [eventInvites.eventId],
    references: [events.id],
  }),
}))

export const images = createTable(
  "images",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    path: varchar("path", { length: 4096 }).notNull(),
    // SHA-256 (hex) of the file's bytes, for duplicate detection; null for
    // images stored before it was recorded.
    contentHash: varchar("content_hash", { length: 64 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    contentHashIdx: index("images_content_hash_idx").on(table.contentHash),
  })
)

export const imagesRelations = relations(images, ({ many }) => ({
  submissions: many(submissions),
}))

export const teamGoalProgress = createTable(
  "team_goal_progress",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    currentValue: integer("current_value").notNull().default(0),
    completedAt: timestamp("completed_at"),
    notificationSent: boolean("notification_sent").notNull().default(false),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => {
    return {
      goalTeamUnique: uniqueIndex("goal_team_unique").on(
        table.goalId,
        table.teamId
      ),
    }
  }
)

export const teamGoalProgressRelations = relations(
  teamGoalProgress,
  ({ one }) => ({
    team: one(teams, {
      fields: [teamGoalProgress.teamId],
      references: [teams.id],
    }),
    goal: one(goals, {
      fields: [teamGoalProgress.goalId],
      references: [goals.id],
    }),
  })
)

export const teamTierProgress = createTable(
  "team_tier_progress",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    bingoId: uuid("bingo_id")
      .notNull()
      .references(() => bingos.id, { onDelete: "cascade" }),
    tier: integer("tier").notNull(),
    isUnlocked: boolean("is_unlocked").default(false).notNull(),
    unlockedAt: timestamp("unlocked_at"),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => {
    return {
      teamBingoTierUnique: uniqueIndex("team_bingo_tier_unique").on(
        table.teamId,
        table.bingoId,
        table.tier
      ),
    }
  }
)

export const teamTierProgressRelations = relations(
  teamTierProgress,
  ({ one }) => ({
    team: one(teams, {
      fields: [teamTierProgress.teamId],
      references: [teams.id],
    }),
    bingo: one(bingos, {
      fields: [teamTierProgress.bingoId],
      references: [bingos.id],
    }),
  })
)

export const tierXpRequirements = createTable(
  "tier_xp_requirements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bingoId: uuid("bingo_id")
      .notNull()
      .references(() => bingos.id, { onDelete: "cascade" }),
    tier: integer("tier").notNull(),
    xpRequired: integer("xp_required").notNull().default(5), // XP required to unlock NEXT tier
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => {
    return {
      bingoTierUnique: uniqueIndex("bingo_tier_unique").on(
        table.bingoId,
        table.tier
      ),
    }
  }
)

export const tierXpRequirementsRelations = relations(
  tierXpRequirements,
  ({ one }) => ({
    bingo: one(bingos, {
      fields: [tierXpRequirements.bingoId],
      references: [bingos.id],
    }),
  })
)

export const rowBonuses = createTable(
  "row_bonuses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bingoId: uuid("bingo_id")
      .notNull()
      .references(() => bingos.id, { onDelete: "cascade" }),
    rowIndex: integer("row_index").notNull(), // 0-based row number
    bonusXP: integer("bonus_xp").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => {
    return {
      bingoRowUnique: uniqueIndex("bingo_row_unique").on(
        table.bingoId,
        table.rowIndex
      ),
    }
  }
)

export const rowBonusesRelations = relations(rowBonuses, ({ one }) => ({
  bingo: one(bingos, {
    fields: [rowBonuses.bingoId],
    references: [bingos.id],
  }),
}))

export const columnBonuses = createTable(
  "column_bonuses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bingoId: uuid("bingo_id")
      .notNull()
      .references(() => bingos.id, { onDelete: "cascade" }),
    columnIndex: integer("column_index").notNull(), // 0-based column number
    bonusXP: integer("bonus_xp").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => {
    return {
      bingoColumnUnique: uniqueIndex("bingo_column_unique").on(
        table.bingoId,
        table.columnIndex
      ),
    }
  }
)

export const columnBonusesRelations = relations(columnBonuses, ({ one }) => ({
  bingo: one(bingos, {
    fields: [columnBonuses.bingoId],
    references: [bingos.id],
  }),
}))

export const eventBuyIns = createTable("event_buy_ins", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventParticipantId: uuid("event_participant_id")
    .notNull()
    .references(() => eventParticipants.id, { onDelete: "cascade" }),
  amount: bigint("amount", { mode: "number" }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const eventBuyInsRelations = relations(eventBuyIns, ({ one }) => ({
  eventParticipant: one(eventParticipants, {
    fields: [eventBuyIns.eventParticipantId],
    references: [eventParticipants.id],
  }),
}))

export const eventDonations = createTable("event_donations", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventParticipantId: uuid("event_participant_id")
    .notNull()
    .references(() => eventParticipants.id, { onDelete: "cascade" }),
  amount: bigint("amount", { mode: "number" }).notNull(),
  description: text("description"), // Optional description for the donation
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const eventDonationsRelations = relations(eventDonations, ({ one }) => ({
  eventParticipant: one(eventParticipants, {
    fields: [eventDonations.eventParticipantId],
    references: [eventParticipants.id],
  }),
}))

export const notifications = createTable("notifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  // Null for an Event-level notification (e.g. staff access, #268).
  tileId: uuid("tile_id").references(() => tiles.id, { onDelete: "cascade" }),
  teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }),
  message: text("message").notNull(),
  isRead: boolean("is_read").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
})

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
  event: one(events, {
    fields: [notifications.eventId],
    references: [events.id],
  }),
  tile: one(tiles, {
    fields: [notifications.tileId],
    references: [tiles.id],
  }),
  team: one(teams, {
    fields: [notifications.teamId],
    references: [teams.id],
  }),
}))

// Add this to your existing schema.ts file
// This creates a new table for bingo templates

export const bingoTemplates = createTable(
  "bingo_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description"),
    previewImage: varchar("preview_image", { length: 255 }),
    creatorId: uuid("creator_id")
      // .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    originalBingoId: uuid("original_bingo_id").references(() => bingos.id, {
      onDelete: "set null",
    }),
    category: varchar("category", { length: 100 }),
    tags: varchar("tags", { length: 255 }),
    isPublic: boolean("is_public").default(true).notNull(),
    templateData: text("template_data").notNull(), // Stores the exported JSON data
    // Denormalised summary of `templateData` (see summarizeTemplate). All
    // nullable: NULL means "not summarised yet" (rows saved before these
    // columns existed, until scripts/backfill-template-metadata.ts has run) and
    // queries fall back to reading the JSON.
    schemaVersion: varchar("schema_version", { length: 20 }),
    bingoType: bingoTypeEnum("bingo_type"),
    rows: integer("rows"),
    columns: integer("columns"),
    tileCount: integer("tile_count"),
    tierCount: integer("tier_count"),
    totalXp: bigint("total_xp", { mode: "number" }),
    hasPatternBonuses: boolean("has_pattern_bonuses"),
    hasHiddenTiles: boolean("has_hidden_tiles"),
    downloadCount: integer("download_count").default(0).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    publicCreatedIdx: index("bingo_templates_public_created_idx").on(
      table.isPublic,
      table.createdAt
    ),
    creatorIdx: index("bingo_templates_creator_idx").on(table.creatorId),
    categoryIdx: index("bingo_templates_category_idx").on(table.category),
    publicSizeIdx: index("bingo_templates_public_size_idx").on(
      table.isPublic,
      table.rows,
      table.columns
    ),
  })
)

export const bingoTemplatesRelations = relations(bingoTemplates, ({ one }) => ({
  creator: one(users, {
    fields: [bingoTemplates.creatorId],
    references: [users.id],
  }),
  originalBingo: one(bingos, {
    fields: [bingoTemplates.originalBingoId],
    references: [bingos.id],
  }),
}))

// Add this to your existing schema.ts file
// This creates a new table for API keys

export const apiKeys = createTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    description: text("description"),
    // SHA-256 (hex) of the key (the plaintext is never stored), and its first
    // characters for display.
    keyHash: varchar("key_hash", { length: 64 }),
    keyPrefix: varchar("key_prefix", { length: 16 }),
    // What the key may do (`API_KEY_SCOPES` in `@/lib/api-key`).
    scopes: text("scopes")
      .array()
      .notNull()
      .default(sql`ARRAY['read','submit']::text[]`),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    lastUsed: timestamp("last_used"),
    // The `X-BingoScape-Plugin` version last seen with this key.
    lastPluginVersion: varchar("last_plugin_version", { length: 32 }),
  },
  (table) => ({
    keyHashUnique: uniqueIndex("api_keys_key_hash_unique").on(table.keyHash),
  })
)

export const apiKeysRelations = relations(apiKeys, ({ one }) => ({
  user: one(users, {
    fields: [apiKeys.userId],
    references: [users.id],
  }),
}))

/**
 * A RuneLite client linked to a user through the device flow
 * (`/api/runelite/v1/device/*`). It holds the access and refresh tokens
 * (`device_tokens`); revoking it ends every token. `rsn` and `account_hash`
 * are what the plugin reported when the link was approved.
 */
export const pluginDevices = createTable(
  "plugin_devices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    rsn: varchar("rsn", { length: 12 }),
    accountHash: varchar("account_hash", { length: 32 }),
    scopes: text("scopes")
      .array()
      .notNull()
      .default(sql`ARRAY['read','submit']::text[]`),
    lastPluginVersion: varchar("last_plugin_version", { length: 32 }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    // `user` (revoked on the website), `plugin` ("Unlink" in the plugin) or
    // `refresh_reuse` (a rotated refresh token was used again, so the token
    // may have leaked).
    revokedReason: varchar("revoked_reason", { length: 32 }),
  },
  (table) => ({
    userIdx: index("plugin_devices_user_idx").on(table.userId),
  })
)

/**
 * Tokens of a linked device, stored as SHA-256 hashes. `access` (`bsa_`) is
 * short-lived; `refresh` (`bsr_`) is rotated on every use: `used_at` marks a
 * spent refresh token, and presenting it again revokes the device.
 */
export const deviceTokens = createTable(
  "device_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => pluginDevices.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 16 }).$type<"access" | "refresh">().notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    tokenHashUnique: uniqueIndex("device_tokens_token_hash_unique").on(
      table.tokenHash
    ),
    deviceIdx: index("device_tokens_device_idx").on(table.deviceId),
  })
)

/**
 * One device-flow sign-in attempt (OAuth 2.0 Device Authorization Grant
 * style): the plugin holds the device code (stored hashed), the user types the
 * user code on the website and approves or denies. `status` is `pending`,
 * `approved`, `denied` or `consumed` (tokens issued); expired rows are
 * pending rows past `expires_at`.
 */
export const deviceAuthorizations = createTable(
  "device_authorizations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    deviceCodeHash: varchar("device_code_hash", { length: 64 }).notNull(),
    userCode: varchar("user_code", { length: 16 }).notNull(),
    status: varchar("status", { length: 16 })
      .$type<"pending" | "approved" | "denied" | "consumed">()
      .notNull()
      .default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    intervalSeconds: integer("interval_seconds").notNull().default(5),
    lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
    deviceName: varchar("device_name", { length: 100 }),
    requestedRsn: varchar("requested_rsn", { length: 12 }),
    requestedAccountHash: varchar("requested_account_hash", { length: 32 }),
    pluginVersion: varchar("plugin_version", { length: 32 }),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    deviceId: uuid("device_id").references(() => pluginDevices.id, {
      onDelete: "set null",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    deviceCodeUnique: uniqueIndex("device_authorizations_device_code_unique").on(
      table.deviceCodeHash
    ),
    userCodeUnique: uniqueIndex("device_authorizations_user_code_unique").on(
      table.userCode
    ),
  })
)

/**
 * The RuneLite game accounts of a user, by `client.getAccountHash()` (stable
 * across name changes). A row means the user played the account with the
 * plugin (seen); `linked_at` is set once it is trusted for automatic
 * approval: the user approved a device link that reported it, a linked device
 * reported it under the profile RSN, or the user linked it on the RuneLite
 * page (`LinkReason` in `src/server/plugin-accounts.ts`). Accounts only seen
 * through a legacy API key stay unlinked. One account hash is linked to at
 * most one user. Unlinking (by the user or a super admin) clears `linked_at`
 * and records `unlinked_at`/`unlinked_by`; the row stays. `last_rsn` follows
 * name changes.
 */
export const pluginAccounts = createTable(
  "plugin_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountHash: varchar("account_hash", { length: 32 }).notNull(),
    lastRsn: varchar("last_rsn", { length: 12 }),
    linkedAt: timestamp("linked_at", { withTimezone: true }),
    /** When and by whom the link was last removed; cleared by linking again. */
    unlinkedAt: timestamp("unlinked_at", { withTimezone: true }),
    unlinkedBy: uuid("unlinked_by").references(() => users.id, {
      onDelete: "set null",
    }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    userHashUnique: uniqueIndex("plugin_accounts_user_hash_unique").on(
      table.userId,
      table.accountHash
    ),
    linkedHashUnique: uniqueIndex("plugin_accounts_linked_hash_unique")
      .on(table.accountHash)
      .where(sql`${table.linkedAt} is not null`),
  })
)

/**
 * Rate limit counters shared by every app instance (`PostgresRateLimitStore`
 * in `@/server/rate-limit-postgres`). One row per policy and key: a fixed
 * window that starts at `window_start` (epoch milliseconds, aligned to the
 * window length) with `count` allowed requests in it. Rows of past windows are
 * overwritten by the next hit and swept now and then.
 */
export const rateLimitCounters = createTable("rate_limit_counters", {
  key: varchar("key", { length: 255 }).primaryKey(),
  windowStart: bigint("window_start", { mode: "number" }).notNull(),
  count: integer("count").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
})

/**
 * RuneLite API usage per hour (`recordRuneliteUsage` in
 * `@/server/runelite-usage`): one row per hour, user, credential kind
 * (`api_key`/`device`) and plugin version ('' when none was sent), with the
 * number of authenticated requests. Feeds the requests-per-user-per-hour and
 * plugin-version metrics.
 */
export const runeliteUsageHourly = createTable(
  "runelite_usage_hourly",
  {
    hour: timestamp("hour", { withTimezone: true }).notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialKind: varchar("credential_kind", { length: 16 })
      .$type<"api_key" | "device">()
      .notNull(),
    pluginVersion: varchar("plugin_version", { length: 32 })
      .notNull()
      .default(""),
    requests: integer("requests").notNull().default(0),
  },
  (table) => ({
    pk: primaryKey({
      name: "runelite_usage_hourly_pk",
      columns: [
        table.hour,
        table.userId,
        table.credentialKind,
        table.pluginVersion,
      ],
    }),
    userIdx: index("runelite_usage_hourly_user_idx").on(table.userId),
  })
)

export const discordWebhooks = createTable("discord_webhooks", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 255 }).notNull(),
  webhookUrl: text("webhook_url").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  // Nullable: the webhook belongs to the Event and outlives whoever created it.
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const discordWebhooksRelations = relations(
  discordWebhooks,
  ({ one }) => ({
    event: one(events, {
      fields: [discordWebhooks.eventId],
      references: [events.id],
    }),
    creator: one(users, {
      fields: [discordWebhooks.createdBy],
      references: [users.id],
    }),
  })
)

/**
 * Append-only trail of super-admin mutations. `actor_id` deliberately has no
 * foreign key: rows must survive deletion of the actor (or of the target), so
 * the log stays readable through `actor_label` / `target_label`.
 * `before` / `after` hold only allowlisted, non-sensitive fields (never
 * password hashes or tokens; emails are masked).
 */
export const adminAuditLog = createTable(
  "admin_audit_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    actorId: text("actor_id"),
    actorLabel: text("actor_label"),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    before: jsonb("before").$type<Record<string, unknown> | null>(),
    after: jsonb("after").$type<Record<string, unknown> | null>(),
    reason: text("reason"),
    outcome: text("outcome").$type<"success" | "denied" | "failed">().notNull(),
    requestId: text("request_id"),
    ip: text("ip"),
  },
  (table) => ({
    createdAtIdx: index("admin_audit_created_at_idx").on(
      table.createdAt.desc()
    ),
    actorIdx: index("admin_audit_actor_idx").on(table.actorId),
    targetIdx: index("admin_audit_target_idx").on(
      table.targetType,
      table.targetId
    ),
  })
)

export type ShipRule = {
  length: number
  count: number
}

export const bingoShipRules = createTable("bingo_ship_rules", {
  bingoId: uuid("bingo_id")
    .primaryKey()
    .references(() => bingos.id, { onDelete: "cascade" }),
  rulesJson: jsonb("rules_json").$type<ShipRule[]>().notNull().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const bingoShipRulesRelations = relations(bingoShipRules, ({ one }) => ({
  bingo: one(bingos, {
    fields: [bingoShipRules.bingoId],
    references: [bingos.id],
  }),
}))

export const battleshipShips = createTable("battleship_ships", {
  id: uuid("id").defaultRandom().primaryKey(),
  bingoId: uuid("bingo_id")
    .notNull()
    .references(() => bingos.id, { onDelete: "cascade" }),
  teamId: uuid("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  shipLength: integer("ship_length").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const battleshipShipsRelations = relations(
  battleshipShips,
  ({ one, many }) => ({
    bingo: one(bingos, {
      fields: [battleshipShips.bingoId],
      references: [bingos.id],
    }),
    team: one(teams, {
      fields: [battleshipShips.teamId],
      references: [teams.id],
    }),
    tiles: many(battleshipShipTiles),
  })
)

// teamId is denormalised from the ship so the database itself guarantees that
// a team can never place two ships on the same tile, even under concurrent
// saves.
export const battleshipShipTiles = createTable(
  "battleship_ship_tiles",
  {
    shipId: uuid("ship_id")
      .notNull()
      .references(() => battleshipShips.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    tileId: uuid("tile_id")
      .notNull()
      .references(() => tiles.id, { onDelete: "cascade" }),
  },
  (table) => ({
    shipTileUnique: uniqueIndex("battleship_ship_tiles_ship_tile_unique").on(
      table.shipId,
      table.tileId
    ),
    teamTileUnique: uniqueIndex("battleship_ship_tiles_team_tile_unique").on(
      table.teamId,
      table.tileId
    ),
  })
)

export const battleshipShipTilesRelations = relations(
  battleshipShipTiles,
  ({ one }) => ({
    ship: one(battleshipShips, {
      fields: [battleshipShipTiles.shipId],
      references: [battleshipShips.id],
    }),
    tile: one(tiles, {
      fields: [battleshipShipTiles.tileId],
      references: [tiles.id],
    }),
  })
)

// ---------------------------------------------------------------------------
// RBAC consolidation (epic #183), phase 2: quarantine, role ledger, audit log.
//
// None of these tables has a foreign key: rows must outlive the Events, Teams
// and users they describe, and a user-erasure request is served by nulling the
// user id columns (see docs/DATABASE-MIGRATION.md).
//
// The CHECK constraints on the enumerated columns (scope_type, action, source,
// old_role / new_role per scope, outcome) exist only in migration 0038:
// CHECK constraints are deliberately SQL-only (modelling existing ones with
// check() would make `db:generate` add them again), so they are written by
// hand there. Keep the constant arrays below and that SQL in sync.
// ---------------------------------------------------------------------------

/**
 * Event participants removed by migration 0038 because the same user was in
 * the same Event more than once. Their buy-ins and donations were re-pointed to
 * `keptParticipantId` before the row was deleted. Kept for manual review.
 */
export const eventParticipantsQuarantine = createTable(
  "event_participants_quarantine",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quarantinedAt: timestamp("quarantined_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    reason: text("reason").notNull(),
    // Copy of the removed row.
    originalId: uuid("original_id").notNull(),
    eventId: uuid("event_id").notNull(),
    userId: uuid("user_id").notNull(),
    role: text("role").notNull(),
    originalCreatedAt: timestamp("original_created_at").notNull(),
    originalUpdatedAt: timestamp("original_updated_at").notNull(),
    keptParticipantId: uuid("kept_participant_id").notNull(),
  },
  (table) => ({
    originalIdUnique: uniqueIndex(
      "event_participants_quarantine_original_id_unique"
    ).on(table.originalId),
  })
)

/**
 * Team memberships removed by migration 0038 (the same user twice in one Team,
 * or on several Teams of one Event). Moving a Player changes standings, so
 * nothing is silently lost: restore by hand if the kept Team is wrong.
 */
export const teamMembersQuarantine = createTable(
  "team_members_quarantine",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quarantinedAt: timestamp("quarantined_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    reason: text("reason")
      .$type<"duplicate_in_team" | "multiple_teams_in_event">()
      .notNull(),
    // Copy of the removed row.
    originalId: uuid("original_id").notNull(),
    teamId: uuid("team_id").notNull(),
    eventId: uuid("event_id"),
    userId: uuid("user_id").notNull(),
    isLeader: boolean("is_leader").notNull(),
    originalCreatedAt: timestamp("original_created_at").notNull(),
    originalUpdatedAt: timestamp("original_updated_at").notNull(),
    keptTeamMemberId: uuid("kept_team_member_id").notNull(),
    keptTeamId: uuid("kept_team_id").notNull(),
  },
  (table) => ({
    originalIdUnique: uniqueIndex(
      "team_members_quarantine_original_id_unique"
    ).on(table.originalId),
  })
)

export const ROLE_CHANGE_SCOPE_TYPES = ["event", "clan"] as const
export type RoleChangeScopeType = (typeof ROLE_CHANGE_SCOPE_TYPES)[number]

/**
 * `baseline`: seeded by the migration for a membership that already existed.
 * `backfill`: the migration created the membership (creator admin row).
 * `add` / `change` / `remove` / `transfer_ownership`: written by changeRole().
 */
export const ROLE_CHANGE_ACTIONS = [
  "baseline",
  "backfill",
  "add",
  "change",
  "remove",
  "transfer_ownership",
] as const
export type RoleChangeAction = (typeof ROLE_CHANGE_ACTIONS)[number]

export const ROLE_CHANGE_SOURCES = [
  "migration",
  "app",
  "api",
  "super_admin",
  "system",
  // Written by the database trigger for a membership write that did not go
  // through changeRole() (e.g. the previous app version).
  "trigger",
] as const
export type RoleChangeSource = (typeof ROLE_CHANGE_SOURCES)[number]

/**
 * Relational ledger of every role (membership) change in an Event or Clan. The
 * latest row per (scope, subject) must equal the live role: the reconciliation
 * query in src/server/authz/verification.ts replays it. `seq` gives a total
 * order (created_at is the transaction start time and can tie).
 */
export const roleChangeLog = createTable(
  "role_change_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    seq: bigint("seq", { mode: "number" })
      .generatedAlwaysAsIdentity()
      .notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    scopeType: text("scope_type").$type<RoleChangeScopeType>().notNull(),
    scopeId: uuid("scope_id").notNull(),
    // Nullable so that user erasure can anonymise a row.
    subjectUserId: uuid("subject_user_id"),
    actorUserId: uuid("actor_user_id"),
    action: text("action").$type<RoleChangeAction>().notNull(),
    // Event roles: admin | management | participant.
    // Clan roles: admin | management | member | guest. NULL = no membership.
    oldRole: text("old_role"),
    newRole: text("new_role"),
    source: text("source").$type<RoleChangeSource>().notNull(),
    reason: text("reason"),
    requestId: text("request_id"),
  },
  (table) => ({
    scopeSubjectIdx: index("role_change_log_scope_subject_idx").on(
      table.scopeType,
      table.scopeId,
      table.subjectUserId,
      table.seq
    ),
    subjectIdx: index("role_change_log_subject_idx").on(table.subjectUserId),
    actorIdx: index("role_change_log_actor_idx").on(table.actorUserId),
    seqUnique: uniqueIndex("role_change_log_seq_unique").on(table.seq),
  })
)

export type RoleChangeLogInsert = typeof roleChangeLog.$inferInsert
export type RoleChangeLogRow = typeof roleChangeLog.$inferSelect

export const EVENT_AUDIT_OUTCOMES = ["success", "denied", "failed"] as const
export type EventAuditOutcome = (typeof EVENT_AUDIT_OUTCOMES)[number]

/**
 * Append-only record of denials and sensitive changes inside an Event (the
 * Event-scoped counterpart of `admin_audit_log`). Rows are never updated
 * except to anonymise a user (null `actor_user_id`), and are purged after
 * EVENT_AUDIT_RETENTION_DAYS (src/server/authz/audit-log.ts; the purge job is #242).
 */
export const eventAuditLog = createTable(
  "event_audit_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    eventId: uuid("event_id"),
    actorUserId: uuid("actor_user_id"),
    // Dotted action name, e.g. "participant.role_change", "event.delete".
    action: text("action").notNull(),
    // The Permission that was checked, when the entry is about an authz check.
    permission: text("permission"),
    targetType: text("target_type"),
    targetId: text("target_id"),
    outcome: text("outcome").$type<EventAuditOutcome>().notNull(),
    before: jsonb("before").$type<Record<string, unknown> | null>(),
    after: jsonb("after").$type<Record<string, unknown> | null>(),
    reason: text("reason"),
    requestId: text("request_id"),
  },
  (table) => ({
    eventIdx: index("event_audit_log_event_idx").on(
      table.eventId,
      table.createdAt.desc()
    ),
    actorIdx: index("event_audit_log_actor_idx").on(table.actorUserId),
    createdAtIdx: index("event_audit_log_created_at_idx").on(table.createdAt),
  })
)

export type EventAuditLogInsert = typeof eventAuditLog.$inferInsert
export type EventAuditLogRow = typeof eventAuditLog.$inferSelect

// ---------------------------------------------------------------------------
// Team draft (epic #214, phase 1/4 #215). Captains take turns picking players
// from a pool into Teams. Additive only: nothing here touches `teams` or
// `team_members` (drafted players reach `team_members` through
// src/server/authz/team-membership.ts when a manager applies the draft).
// Enumerated columns are text with CHECK constraints in the migration
// (drizzle-kit does not emit CHECKs), like the role ledger above.
// ---------------------------------------------------------------------------

/** One draft per Event at a time (a cancelled draft does not count). */
export const drafts = createTable(
  "draft",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id").notNull(),
    status: text("status").$type<DraftStatus>().notNull().default("setup"),
    orderType: text("order_type")
      .$type<DraftOrderType>()
      .notNull()
      .default("snake"),
    rounds: integer("rounds").notNull(),
    // NULL: no timer.
    pickTimerSeconds: integer("pick_timer_seconds"),
    onTimeout: text("on_timeout")
      .$type<DraftOnTimeout>()
      .notNull()
      .default("auto_pick"),
    autoPickRule: text("auto_pick_rule")
      .$type<DraftAutoPickRule>()
      .notNull()
      .default("best_rated"),
    // 1-based number of the pick that is due next.
    currentPickNo: integer("current_pick_no").notNull().default(1),
    // Database clock, never the client's. NULL: no timer, or the draft is
    // paused (see `pausedRemainingMs`).
    turnDeadline: timestamp("turn_deadline", {
      mode: "date",
      withTimezone: true,
    }),
    // Time left on the turn when the draft was paused; `resume` restores it.
    pausedRemainingMs: integer("paused_remaining_ms"),
    // Bumped by every change; clients and the state endpoint compare it.
    version: integer("version").notNull().default(0),
    // Seed of the random order, set when the draft starts.
    seed: bigint("seed", { mode: "number" }),
    // Highest `draft_event.seq` already handed to the Discord poster (team
    // draft 4/4, #218). Advanced after the transaction that wrote the events
    // committed, so an event is posted at most once.
    discordPostedSeq: bigint("discord_posted_seq", { mode: "number" })
      .notNull()
      .default(0),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    startedAt: timestamp("started_at", { mode: "date", withTimezone: true }),
    completedAt: timestamp("completed_at", { mode: "date", withTimezone: true }),
    appliedAt: timestamp("applied_at", { mode: "date", withTimezone: true }),
  },
  (table) => ({
    eventFk: foreignKey({
      name: "draft_event_fk",
      columns: [table.eventId],
      foreignColumns: [events.id],
    }).onDelete("cascade"),
    createdByFk: foreignKey({
      name: "draft_created_by_fk",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    // Target of the composite foreign keys of the child tables.
    idEventUnique: unique("draft_id_event_id_unique").on(
      table.id,
      table.eventId
    ),
    eventActiveUnique: uniqueIndex("draft_event_active_unique")
      .on(table.eventId)
      .where(sql`${table.status} <> 'cancelled'`),
  })
)

export type DraftRow = typeof drafts.$inferSelect

/** One captain's place in the order (and, from the start, the Team). */
export const draftTeamSlots = createTable(
  "draft_team_slot",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    draftId: uuid("draft_id").notNull(),
    eventId: uuid("event_id").notNull(),
    // NULL once the captain's account is deleted.
    captainUserId: uuid("captain_user_id"),
    teamName: varchar("team_name", { length: 255 }).notNull(),
    // 0-based place in the setup order.
    position: integer("position").notNull(),
    maxTeamSize: integer("max_team_size").notNull(),
    // Set when the draft starts; NULL again if the Team is deleted.
    teamId: uuid("team_id"),
    // Turns in a row this captain let the timer run out; a pick resets it.
    consecutiveTimeouts: integer("consecutive_timeouts").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    draftEventFk: foreignKey({
      name: "draft_team_slot_draft_event_fk",
      columns: [table.draftId, table.eventId],
      foreignColumns: [drafts.id, drafts.eventId],
    }).onDelete("cascade"),
    captainFk: foreignKey({
      name: "draft_team_slot_captain_fk",
      columns: [table.captainUserId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    teamFk: foreignKey({
      name: "draft_team_slot_team_fk",
      columns: [table.teamId],
      foreignColumns: [teams.id],
    }).onDelete("set null"),
    draftPositionUnique: uniqueIndex("draft_team_slot_draft_position_unique").on(
      table.draftId,
      table.position
    ),
    draftCaptainUnique: uniqueIndex("draft_team_slot_draft_captain_unique").on(
      table.draftId,
      table.captainUserId
    ),
    idDraftUnique: unique("draft_team_slot_id_draft_id_unique").on(
      table.id,
      table.draftId
    ),
    teamIdx: index("draft_team_slot_team_idx").on(table.teamId),
  })
)

export type DraftTeamSlotRow = typeof draftTeamSlots.$inferSelect

/** A player in the frozen pool, with the rating at the time of the start. */
export const draftPoolEntries = createTable(
  "draft_pool_entry",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    draftId: uuid("draft_id").notNull(),
    eventId: uuid("event_id").notNull(),
    // NULL once the player's account is deleted.
    userId: uuid("user_id"),
    status: text("status")
      .$type<DraftPoolStatus>()
      .notNull()
      .default("available"),
    // 0..1; NULL: unrated (no Wise Old Man data).
    ratingSnapshot: real("rating_snapshot"),
    ratingSource: text("rating_source").notNull(),
    snapshotAt: timestamp("snapshot_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    draftEventFk: foreignKey({
      name: "draft_pool_entry_draft_event_fk",
      columns: [table.draftId, table.eventId],
      foreignColumns: [drafts.id, drafts.eventId],
    }).onDelete("cascade"),
    userFk: foreignKey({
      name: "draft_pool_entry_user_fk",
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    draftUserUnique: uniqueIndex("draft_pool_entry_draft_user_unique").on(
      table.draftId,
      table.userId
    ),
    idDraftUnique: unique("draft_pool_entry_id_draft_id_unique").on(
      table.id,
      table.draftId
    ),
    draftStatusIdx: index("draft_pool_entry_draft_status_idx").on(
      table.draftId,
      table.status
    ),
  })
)

export type DraftPoolEntryRow = typeof draftPoolEntries.$inferSelect

/**
 * A pick. The composite foreign keys keep a pick inside its draft: the slot
 * and the pool entry must belong to `draft_id`.
 */
export const draftPicks = createTable(
  "draft_pick",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    draftId: uuid("draft_id").notNull(),
    pickNo: integer("pick_no").notNull(),
    round: integer("round").notNull(),
    slotId: uuid("slot_id").notNull(),
    poolEntryId: uuid("pool_entry_id").notNull(),
    pickedBy: uuid("picked_by"),
    pickedAt: timestamp("picked_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    auto: boolean("auto").default(false).notNull(),
    reason: text("reason"),
    // Soft delete: an undone pick stays for the audit trail, and its pick
    // number and player are free again (the unique indexes ignore it).
    undoneAt: timestamp("undone_at", { mode: "date", withTimezone: true }),
  },
  (table) => ({
    draftFk: foreignKey({
      name: "draft_pick_draft_fk",
      columns: [table.draftId],
      foreignColumns: [drafts.id],
    }).onDelete("cascade"),
    slotFk: foreignKey({
      name: "draft_pick_slot_draft_fk",
      columns: [table.slotId, table.draftId],
      foreignColumns: [draftTeamSlots.id, draftTeamSlots.draftId],
    }).onDelete("cascade"),
    poolEntryFk: foreignKey({
      name: "draft_pick_pool_entry_draft_fk",
      columns: [table.poolEntryId, table.draftId],
      foreignColumns: [draftPoolEntries.id, draftPoolEntries.draftId],
    }).onDelete("cascade"),
    pickedByFk: foreignKey({
      name: "draft_pick_picked_by_fk",
      columns: [table.pickedBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    draftPickNoUnique: uniqueIndex("draft_pick_draft_pick_no_unique")
      .on(table.draftId, table.pickNo)
      .where(sql`${table.undoneAt} IS NULL`),
    draftPoolEntryUnique: uniqueIndex("draft_pick_draft_pool_entry_unique")
      .on(table.draftId, table.poolEntryId)
      .where(sql`${table.undoneAt} IS NULL`),
  })
)

export type DraftPickRow = typeof draftPicks.$inferSelect

/**
 * A captain's private list of preferred players (team draft 3/4, #217). When
 * the timer runs out, the first still-available entry is picked before the
 * auto-pick rule applies. Never sent to other viewers.
 */
export const draftQueueEntries = createTable(
  "draft_queue_entry",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    draftId: uuid("draft_id").notNull(),
    slotId: uuid("slot_id").notNull(),
    poolEntryId: uuid("pool_entry_id").notNull(),
    // 0-based, in the captain's order.
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    slotFk: foreignKey({
      name: "draft_queue_entry_slot_draft_fk",
      columns: [table.slotId, table.draftId],
      foreignColumns: [draftTeamSlots.id, draftTeamSlots.draftId],
    }).onDelete("cascade"),
    poolEntryFk: foreignKey({
      name: "draft_queue_entry_pool_entry_draft_fk",
      columns: [table.poolEntryId, table.draftId],
      foreignColumns: [draftPoolEntries.id, draftPoolEntries.draftId],
    }).onDelete("cascade"),
    slotEntryUnique: uniqueIndex("draft_queue_entry_slot_entry_unique").on(
      table.slotId,
      table.poolEntryId
    ),
    slotPositionIdx: index("draft_queue_entry_slot_position_idx").on(
      table.slotId,
      table.position
    ),
  })
)

export type DraftQueueEntryRow = typeof draftQueueEntries.$inferSelect

/**
 * Append-only log of what happened in a draft, written in the same
 * transaction as the change it records. `seq` gives a total order (it drives
 * `?since=` catch-up). `actor_user_id` has no foreign key so a row can be
 * anonymised (set to NULL) when a user is erased.
 */
export const draftEvents = createTable(
  "draft_event",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    draftId: uuid("draft_id").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    type: text("type").notNull(),
    actorUserId: uuid("actor_user_id"),
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (table) => ({
    draftFk: foreignKey({
      name: "draft_event_draft_fk",
      columns: [table.draftId],
      foreignColumns: [drafts.id],
    }).onDelete("cascade"),
    seqUnique: uniqueIndex("draft_event_seq_unique").on(table.seq),
    draftSeqIdx: index("draft_event_draft_seq_idx").on(table.draftId, table.seq),
  })
)

export type DraftEventRow = typeof draftEvents.$inferSelect

/**
 * State of the OSRS Wiki image cache (epic #226). One row per wiki image: the
 * `key` is the normalised path under `/images/` (see `src/lib/osrs-image.ts`),
 * the file itself lives in the cache volume under `file_name`. `not_found` and
 * `error` rows record a failed fetch; nothing asks the wiki again before
 * `retry_after`. Only the image cache reads or writes this table. The CHECK
 * constraint on `status` exists only in the migration (CHECKs are
 * deliberately SQL-only).
 */
export const osrsImageCache = createTable(
  "osrs_image_cache",
  {
    key: text("key").primaryKey(),
    status: text("status").$type<OsrsImageCacheStatus>().notNull(),
    fileName: text("file_name"),
    contentType: varchar("content_type", { length: 100 }),
    bytes: integer("bytes"),
    etag: text("etag"),
    lastModified: text("last_modified"),
    fetchedAt: timestamp("fetched_at", { mode: "date", withTimezone: true }),
    refreshedAt: timestamp("refreshed_at", {
      mode: "date",
      withTimezone: true,
    }),
    attempts: integer("attempts").default(0).notNull(),
    retryAfter: timestamp("retry_after", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
)

export type OsrsImageCacheRow = typeof osrsImageCache.$inferSelect
