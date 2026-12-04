-- Live RuneLite team feed (/api/runelite/v1/stream): NOTIFY "runelite_feed"
-- whenever a team's feed or board may have changed. The payload is only a
-- hint ({"t": team id} and/or {"b": bingo id}); the stream reads the rows
-- itself. A NOTIFY is delivered at commit, never for rolled-back work, and
-- identical payloads of one transaction are delivered once. Additive: the
-- previous app version ignores the notifications.

-- A drop was submitted or its status changed: the team's feed.
CREATE OR REPLACE FUNCTION "bingoscape_next_runelite_notify_submission"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  team uuid;
BEGIN
  SELECT "team_id" INTO team
    FROM "bingoscape-next_team_tile_submissions"
    WHERE "id" = NEW."team_tile_submission_id";
  IF team IS NOT NULL THEN
    PERFORM pg_notify('runelite_feed', json_build_object('t', team)::text);
  END IF;
  RETURN NULL;
END;
$fn$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "submissions_runelite_notify" ON "bingoscape-next_submissions";--> statement-breakpoint
CREATE TRIGGER "submissions_runelite_notify"
AFTER INSERT OR UPDATE OF "status" ON "bingoscape-next_submissions"
FOR EACH ROW EXECUTE FUNCTION "bingoscape_next_runelite_notify_submission"();--> statement-breakpoint

-- A team's tile changed state (completed, reopened): its feed and its board.
CREATE OR REPLACE FUNCTION "bingoscape_next_runelite_notify_team_tile"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  bingo uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."status" IS NOT DISTINCT FROM OLD."status"
     AND NEW."completed_at" IS NOT DISTINCT FROM OLD."completed_at" THEN
    RETURN NULL;
  END IF;
  SELECT "bingo_id" INTO bingo FROM "bingoscape-next_tiles" WHERE "id" = NEW."tile_id";
  PERFORM pg_notify('runelite_feed', json_build_object('t', NEW."team_id", 'b', bingo)::text);
  RETURN NULL;
END;
$fn$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "team_tile_submissions_runelite_notify" ON "bingoscape-next_team_tile_submissions";--> statement-breakpoint
CREATE TRIGGER "team_tile_submissions_runelite_notify"
AFTER INSERT OR UPDATE ON "bingoscape-next_team_tile_submissions"
FOR EACH ROW EXECUTE FUNCTION "bingoscape_next_runelite_notify_team_tile"();--> statement-breakpoint

-- A board's tiles or the board itself changed: every team on it.
CREATE OR REPLACE FUNCTION "bingoscape_next_runelite_notify_board"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  row_data jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    row_data := to_jsonb(OLD);
  ELSE
    row_data := to_jsonb(NEW);
  END IF;
  PERFORM pg_notify('runelite_feed', json_build_object('b', row_data ->> TG_ARGV[0])::text);
  RETURN NULL;
END;
$fn$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "tiles_runelite_notify" ON "bingoscape-next_tiles";--> statement-breakpoint
CREATE TRIGGER "tiles_runelite_notify"
AFTER INSERT OR UPDATE OR DELETE ON "bingoscape-next_tiles"
FOR EACH ROW EXECUTE FUNCTION "bingoscape_next_runelite_notify_board"('bingo_id');--> statement-breakpoint

DROP TRIGGER IF EXISTS "bingos_runelite_notify" ON "bingoscape-next_bingos";--> statement-breakpoint
CREATE TRIGGER "bingos_runelite_notify"
AFTER UPDATE ON "bingoscape-next_bingos"
FOR EACH ROW EXECUTE FUNCTION "bingoscape_next_runelite_notify_board"('id');
