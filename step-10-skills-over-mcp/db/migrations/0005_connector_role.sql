-- 0005: the connector role, the least-privilege Postgres user the Worker logs in as (through Hyperdrive).
--
-- Two roles from now on:
--   * the owner (on Neon, neondb_owner) owns the tables and runs migrations and the seed script;
--   * stockroom_app, created here, can read and write business rows and nothing more.
--
-- Made in a migration, not in the Neon console: a role made in the console joins neon_superuser and
-- gets BYPASSRLS, which would skip every row-level security policy (step 6 adds them in 0006).
-- No password here, because this file is committed; scripts/set-connector-password.ts sets it.

-- A role belongs to the whole Postgres server, not to one database, so a second database on the
-- same server (the test runner's) finds it already there. The DO block creates it only once.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_app') THEN
    CREATE ROLE stockroom_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;

-- Business data: use the sales schema, and read and write its rows. No CREATE, so no schema changes.
GRANT USAGE ON SCHEMA sales TO stockroom_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA sales TO stockroom_app;
-- The id columns are identity columns; inserting a row takes the next number from their sequence.
GRANT USAGE ON ALL SEQUENCES IN SCHEMA sales TO stockroom_app;

-- compare_designs reads the original spreadsheet. It is the shared demo data, not a company's rows.
GRANT USAGE ON SCHEMA staging TO stockroom_app;
GRANT SELECT ON staging.flat_sales TO stockroom_app;

-- Row-level security does not apply to TRUNCATE, which empties a table for every company at once.
-- So no role may truncate a business table: not the connector, not the owner, not PUBLIC.
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA sales FROM stockroom_app, PUBLIC, CURRENT_USER;

-- Nobody but the owner may create objects in our schemas (PUBLIC has no CREATE on them by default,
-- and this makes it explicit). public is left alone: it holds other projects' tables on this database.
REVOKE CREATE ON SCHEMA sales, staging FROM PUBLIC;
