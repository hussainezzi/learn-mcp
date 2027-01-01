// What row-level security doesn't cover by itself (book lesson 19.10), checked against the database.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { withDb } from "../src/db";

const { DATABASE_URL } = env as unknown as { DATABASE_URL: string };
const q = <R extends Record<string, unknown>>(sql: string) => withDb(DATABASE_URL, async (db) => (await db.query<R>(sql)).rows);

describe("row-level security is in force", () => {
  it("is enabled and forced on every business table, with one policy that checks reads and writes", async () => {
    const tables = await q<{ table: string; enabled: boolean; forced: boolean }>(`
      SELECT c.relname AS table, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'sales' AND c.relkind = 'r' ORDER BY 1`);
    expect(tables).toHaveLength(9); // the five sales tables, company_settings (0007), policy_documents and policy_passages (0008), company_playbooks (0011)
    for (const t of tables) expect(t, t.table).toMatchObject({ enabled: true, forced: true });

    const policies = await q<{ table: string; roles: string[]; using_expr: string; check_expr: string }>(`
      SELECT tablename AS table, roles::text[] AS roles, qual AS using_expr, with_check AS check_expr
        FROM pg_policies WHERE schemaname = 'sales' ORDER BY 1`);
    expect(policies).toHaveLength(9); // exactly one per table: no extra, looser policy
    for (const p of policies) {
      expect(p.roles, p.table).toEqual(["public"]); // applies to every role, the owner included
      expect(p.using_expr, p.table).toMatch(/org_id = current_setting\('app\.tenant_id'::text, true\)/);
      expect(p.check_expr, p.table).toMatch(/org_id = current_setting\('app\.tenant_id'::text, true\)/);
    }
  });
});

describe("the gaps around row-level security", () => {
  it("the connector can run no SECURITY DEFINER function (one would run with its owner's rights)", async () => {
    const rows = await q(`
      SELECT n.nspname || '.' || p.proname AS fn
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')
         AND has_function_privilege('stockroom_app', p.oid, 'EXECUTE')`);
    expect(rows).toEqual([]);
  });

  it("the connector can read no view unless it is security_invoker, and no materialized view", async () => {
    // A normal view runs with its owner's rights and skips the policies; a materialized view is a copy.
    const rows = await q(`
      SELECT n.nspname || '.' || c.relname AS view
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('v', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
         AND has_table_privilege('stockroom_app', c.oid, 'SELECT')
         AND (c.relkind = 'm' OR NOT coalesce(c.reloptions @> ARRAY['security_invoker=true'], false))`);
    expect(rows).toEqual([]);
  });

  it("no role may TRUNCATE a business table (row-level security doesn't apply to TRUNCATE)", async () => {
    const rows = await q(`
      SELECT c.relname || ' by ' || r.rolname AS grant
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN (VALUES ('stockroom_app'), ('app_owner')) AS r(rolname)
       WHERE n.nspname = 'sales' AND c.relkind = 'r' AND has_table_privilege(r.rolname, c.oid, 'TRUNCATE')`);
    expect(rows).toEqual([]);
  });
});
