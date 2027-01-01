// The connector role (migration 0005) must not be able to undo the guard it works behind.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { withDb } from "../src/db";

// DATABASE_URL in the tests is the superuser on the "app" database (vitest.config.ts).
const { DATABASE_URL } = env as unknown as { DATABASE_URL: string };

/** Runs one query as the superuser and returns its rows. */
const q = <R extends Record<string, unknown>>(sql: string) => withDb(DATABASE_URL, async (db) => (await db.query<R>(sql)).rows);

describe("the stockroom_app connector role", () => {
  it("has no BYPASSRLS, superuser, CREATEROLE or CREATEDB", async () => {
    const [role] = await q("SELECT rolbypassrls, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'stockroom_app'");
    // BYPASSRLS would skip every row-level security policy, so this is the one that matters most.
    expect(role).toEqual({ rolbypassrls: false, rolsuper: false, rolcreaterole: false, rolcreatedb: false });
  });

  it("can't create anything in any schema, so it can't change the schema", async () => {
    // has_schema_privilege(role, schema, 'CREATE') for every schema that isn't Postgres's own.
    const rows = await q<{ schema: string }>(`
      SELECT nspname AS schema FROM pg_namespace
       WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
         AND has_schema_privilege('stockroom_app', oid, 'CREATE')`);
    expect(rows).toEqual([]); // no schema lets it create
  });

  it("reads and writes business rows, but may not TRUNCATE them, and neither may the owner", async () => {
    const rows = await q<{ table: string; can_write: boolean; app_truncate: boolean; owner_truncate: boolean }>(`
      SELECT c.relname AS table,
             has_table_privilege('stockroom_app', c.oid, 'SELECT,INSERT,UPDATE,DELETE') AS can_write,
             has_table_privilege('stockroom_app', c.oid, 'TRUNCATE') AS app_truncate,
             has_table_privilege(pg_get_userbyid(c.relowner), c.oid, 'TRUNCATE') AS owner_truncate
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'sales' AND c.relkind = 'r'`);
    expect(rows).toHaveLength(9); // the five business tables, company_settings, the two policy tables and company_playbooks
    for (const r of rows) expect(r, r.table).toMatchObject({ can_write: true, app_truncate: false, owner_truncate: false });
  });
});
