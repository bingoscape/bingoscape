-- The Event and Board dates are timestamptz in the schema and in migration 0026,
-- but production has them as `timestamp without time zone` (changed outside the
-- migrations, #270). Production stores UTC wall-clock times (database and app
-- run in UTC), so they are converted AT TIME ZONE 'UTC': every instant stays the
-- same. Only columns that are still without time zone are converted, so the
-- migration is a no-op on a database built from the migrations.
-- Compatible with the previous app version: it declares these columns timestamptz.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public'
      AND data_type = 'timestamp without time zone'
      AND (table_name, column_name) IN (
        ('bingoscape-next_events', 'start_date'),
        ('bingoscape-next_events', 'end_date'),
        ('bingoscape-next_events', 'registration_deadline'),
        ('bingoscape-next_bingos', 'scheduled_unlock_date'))
  LOOP
    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN %I SET DATA TYPE timestamptz USING %I AT TIME ZONE ''UTC''',
      r.table_name, r.column_name, r.column_name);
  END LOOP;
END $$;
