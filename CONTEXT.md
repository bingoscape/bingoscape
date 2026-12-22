# Bingoscape

The core domain model for the Bingoscape OSRS bingo platform.

## Language

**Event**:
A top-level bingo competition.
_Avoid_: Game, Bingo, Competition

**Team**:
A group of one or more players participating together in an Event.
_Avoid_: Clan, Group, Party

**Board**:
The grid of challenges played during an Event. (Note: The database refers to this entity as `bingos`.)
_Avoid_: Grid, Card, Bingo

**Tile**:
An individual square or challenge on a Board.
_Avoid_: Task, Drop, Square

**Blind Tile**:
A Tile of a battleship Board before its Event starts, as seen by anyone who does not manage the Event. It keeps its id and grid position (so ships can still be placed on it) but has no title, description, image, Goals or Submissions; the server marks it `isBlind`. From the start on, and forever after (also once the Event ended), nothing is blind. Not the same as a hidden Tile (`isHidden`), which can never hold a ship.
_Avoid_: Hidden Tile, Masked Tile

**Submission**:
A claim by a Team that they have completed a Tile. Can be manual (requiring admin approval) or automatic (instantly approved).
_Avoid_: Proof, Drop

**RuneLite Plugin**:
The official OSRS client integration that sends Submissions either manually or via automatic drop detection.

**Player**:
A participant in Bingoscape. A Player can only belong to one Team per Event. Their OSRS username is tracked, but if it changes, it currently requires manual updates in Bingoscape and Wise Old Man.
_Avoid_: User, Account

**Wise Old Man**:
The external OSRS group and stat tracking service integrated with Bingoscape.

**Tracker**:
A Board's link to an external progress tracker whose gains count towards the Board's metric Goals. Today always a Wise Old Man competition.
_Avoid_: Competition (that word means an Event), WOM link

**Tracker Sync**:
Pulling a Tracker's gains into Team progress on metric Goals, which can complete Goals and Tiles. Either manual (started by a manager) or scheduled (run by Bingoscape on its own).
_Avoid_: WOM refresh, Update

**Owner**:
The Player who owns an Event (`events.creator_id`, always also an `admin` participant) or a Clan (`clans.owner_id`, always an `admin` member). A Player's role is exactly their participant row: the creator is not an implicit admin, they have an admin row. Only the Event owner can delete the Event, grant the admin role and transfer ownership; all other admin permissions belong to every admin. If an Event's creator account no longer exists, its oldest admin acts as the owner. The owner can be neither demoted nor removed; ownership is handed over by an explicit transfer, after which the previous owner remains an admin.
_Avoid_: Creator (for the permission concept), Host

**Staff access**:
A super-admin in an Event as `admin` because they joined from the super-admin console (`joinEventAsAdmin`), for support or to rescue an Event without a working admin. It is a real admin row marked with `elevated_by_super_admin_at` and the role they held before (`previous_role`, null when they were not a member); it does not make them the Owner. Leaving (`leaveEventStaffAccess`, any super-admin may end anyone's) restores that role or removes the row, and is refused for the Last admin. Any other Role change clears the mark and the membership becomes an ordinary one. Everyone who sees the member sees a "Staff" badge.
_Avoid_: Impersonation, God mode, Override

**Last admin**:
An Event and a Clan always keep at least one admin. A demotion or removal that would leave none is refused, also when two admins are demoted at the same moment (the Event or Clan row is locked while a role changes).

**Role change**:
Every change of an Event or Clan membership (join, add, role change, removal, ownership transfer) goes through `changeRole()` and its siblings in `src/server/authz/membership.ts`, in one transaction. Each writes one row to the `role_change_log` ledger (who, whom, old and new role, source, reason); replaying the ledger must give the live roles, which a daily reconciliation checks. Nobody grants or adds a role above their own.

**Read level**:
How a viewer stands towards an Event when they read it: `manager` (admin or management; the owner is an admin), `member` (any other participant or Team member), `public` (not a member, the Event is public), `summary` (signed in, not a member, the Event is not public: they hold the link and get the join card) or `none`. One policy (`src/lib/authz/read-policy.ts`, `src/server/authz/read.ts`) turns the level into what each read returns; draft Boards, hidden Tiles, Blind Tiles and the tracker verification code are managers only. The defaults for decisions 3-5 of the RBAC epic (link holders of non-public Events, public upload URLs, codephrase visible to players) are recorded in `docs/adr/0001-read-visibility-defaults.md` as pending maintainer confirmation; `RBAC_READ_POLICY=relaxed` is the temporary escape hatch.

**Permission**:
What an Event role may do, named `<subject>:<action>` and defined once in `src/lib/authz/permissions.ts` (the role -> permission map). Every server action, route handler and server page asks `authorize`, `requirePermission` or `hasPermission` (`src/server/authz`); nobody compares a role string. The whole model, with the open decisions of the RBAC epic and the defaults assumed for them, is recorded in `docs/adr/0002-rbac-roles-and-ownership.md`. Every public entry point is listed with its permission, or with why it is public, in `src/server/authz/registry.ts`, and a test fails when one is missing; the oxlint rule `rbac/no-role-comparison` rejects role string comparisons outside `src/lib/authz` and `src/server/authz`. Two of the epic's open decisions keep today's behaviour: `management` can edit buy-ins and donations (`finance:write`) but not roles (`participant:set-role` is admin only), and submission comments can be read by managers and the owning Team but written by managers only.
_Avoid_: Role check, Guard

**Capabilities**:
What the signed-in user may do in an Event, as plain booleans for the UI (`EventCapabilities`, `src/lib/authz/capabilities.ts`; `getEventCapabilities` in `src/server/authz` computes it once per request). Server pages pass it to client components as a prop; components never compare a role string. Capabilities only decide what is shown: the server guard on every action stays the authority.
_Avoid_: Role prop, Role check

**Draft**:
How an Event's Teams can be formed by its players: Captains take turns picking Players from the Event's participants who are not on a Team into Teams, in linear, snake or random snake order. A Captain is a participant who leads a Team (`team_members.is_leader`); the Teams are created when the Draft starts and the picked Players only join them when a manager applies the result. At most one live Draft per Event; a manager may undo picks, the Players' ratings are visible to every member, and every member may watch it (nothing is public). A finished Draft has a recap (final rosters, pick history, a shareable image) and, for managers, analytics.
_Avoid_: Auction, Lottery

**Clan**:
A persistent, long-term group of Players outside of any specific Event.
_Avoid_: Group, Guild

**Goal**:
The specific requirement(s) needed to complete a Tile (e.g., obtaining an item, gaining XP). Goals can be grouped logically (AND/OR/SUM).
_Avoid_: Requirement, Objective

**Goal tree**:
All Goals and groups of one Tile. The Goals and groups under one parent (a group, or the top level) share **one mixed order**, so a group can stand between two Goals. Every view, export and API shows that order. The top level is an implicit AND.

**Goal canvas**:
An optional view of one Tile's Goal tree for people who manage the Board: nested boxes on a surface that pans and zooms, in place of the Board. It edits the same tree as the list in the Goals tab and stores nothing of its own, no positions either. See `docs/GOAL-CANVAS.md`.
_Avoid_: Flowchart, Whiteboard, Diagram

**Prize Pool**:
The total OSRS GP available to be won in an Event, combining the base amount, Buy-Ins, and Donations.

**Buy-In**:
The entry fee to participate in an Event, paid in OSRS GP.

**Donation**:
Additional OSRS GP voluntarily contributed to an Event's Prize Pool.

**XP**:
The scoring metric earned by Teams for completing Tiles and securing Bonuses.
_Avoid_: Points, Score

**Bonus**:
Extra XP awarded for completing a specific pattern on the Board. Typically defined as a **Row Bonus**, **Column Bonus**, or **Diagonal Bonus**.
_Avoid_: Line Bonus

**Tier**:
A grouping of Tiles used in progressive bingos. Higher Tiers remain locked until a Team earns enough XP to unlock them.
