import { env } from "cloudflare:workers";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate, type Migration } from "../scripts/migrations";
import { withDb } from "../src/db";
import { seedCompany } from "../scripts/seed";

const { DATABASE_URL, OWNER_DATABASE_URL, RUNNER_DATABASE_URL, PG_MIGRATIONS } = env as unknown as {
  DATABASE_URL: string;
  OWNER_DATABASE_URL: string;
  RUNNER_DATABASE_URL: string;
  PG_MIGRATIONS: Migration[];
};

const file = (filename: string, sql: string): Migration => ({ filename, sql, checksum: `sum-of-${sql}` });

describe("withDb", () => {
  it("runs a parameterized query against the real Postgres", async () => {
    const rows = await withDb(DATABASE_URL, async (db) => (await db.query<{ n: number }>("SELECT $1::int + 1 AS n", [41])).rows);
    expect(rows).toEqual([{ n: 42 }]);
  });

  it("closes the connection even when the query fails", async () => {
    await expect(withDb(DATABASE_URL, (db) => db.query("SELECT * FROM no_such_table"))).rejects.toThrow(/no_such_table/);
    // The next call still gets a working connection.
    const rows = await withDb(DATABASE_URL, async (db) => (await db.query("SELECT 1 AS one")).rows);
    expect(rows).toEqual([{ one: 1 }]);
  });
});

describe("the app database, migrated before the tests", () => {
  it("has every migration file recorded, with the staging and sales schemas", async () => {
    const { applied, schemas } = await withDb(DATABASE_URL, async (db) => ({
      applied: (await db.query<{ filename: string }>("SELECT filename FROM public.schema_migrations ORDER BY filename")).rows,
      schemas: (await db.query<{ s: string }>("SELECT nspname AS s FROM pg_namespace WHERE nspname IN ('staging','sales') ORDER BY 1")).rows,
    }));
    expect(applied.map((r) => r.filename)).toEqual(PG_MIGRATIONS.map((m) => m.filename));
    expect(schemas.map((r) => r.s)).toEqual(["sales", "staging"]);
  });
});

describe("migration runner", () => {
  let client: Client;

  beforeEach(async () => {
    client = new Client({ connectionString: RUNNER_DATABASE_URL });
    client.on("error", () => {});
    await client.connect();
    await client.query("DROP SCHEMA IF EXISTS t CASCADE; DROP TABLE IF EXISTS public.schema_migrations");
  });
  afterEach(async () => client.end());

  it("applies the real migration files in order, then nothing on a second run", async () => {
    expect(await migrate(client, PG_MIGRATIONS)).toEqual(PG_MIGRATIONS.map((m) => m.filename));
    expect(await migrate(client, PG_MIGRATIONS)).toEqual([]);
  });

  it("applies only the new file when one is added", async () => {
    const first = file("0001_a.sql", "CREATE SCHEMA t; CREATE TABLE t.a (id int PRIMARY KEY)");
    const second = file("0002_b.sql", "CREATE TABLE t.b (id int PRIMARY KEY)");
    expect(await migrate(client, [first])).toEqual(["0001_a.sql"]);
    expect(await migrate(client, [first, second])).toEqual(["0002_b.sql"]);
  });

  it("refuses to run when a file that already ran was edited", async () => {
    await migrate(client, [file("0001_a.sql", "CREATE SCHEMA t")]);
    await expect(migrate(client, [file("0001_a.sql", "CREATE SCHEMA t; CREATE TABLE t.x (id int)")])).rejects.toThrow(
      /was edited after it was applied/,
    );
  });

  it("rolls a failed migration back completely and does not record it", async () => {
    const broken = file("0001_broken.sql", "CREATE SCHEMA t; CREATE TABLE t.a (id int); SELECT * FROM t.missing");
    await expect(migrate(client, [broken])).rejects.toThrow(/0001_broken.sql failed and was rolled back/);
    const schema = await client.query("SELECT 1 FROM pg_namespace WHERE nspname = 't'");
    const recorded = await client.query("SELECT 1 FROM public.schema_migrations");
    expect(schema.rowCount).toBe(0);
    expect(recorded.rowCount).toBe(0);
  });
});

describe("the normalized design (migrations 0002-0004)", () => {
  const q = <R extends Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    withDb(DATABASE_URL, async (db) => (await db.query<R>(sql, params)).rows);

  it("keeps every order line and the same revenue as the flat sheet split into 1NF", async () => {
    const [flat] = await q<{ n: string; total: string }>("SELECT count(*) n, sum(unit_price * quantity) total FROM staging.sales_1nf");
    const [norm] = await q<{ n: string; total: string }>("SELECT count(*) n, sum(unit_price * quantity) total FROM sales.order_items WHERE org_id = 'demo'");
    expect(norm).toEqual(flat);
    expect(Number(norm.n)).toBe(428);
  });

  it("stores each fact once: one city per customer, one category per product, one email spelling", async () => {
    expect(await q("SELECT city FROM sales.customers WHERE org_id = 'demo' AND name = 'Ali Traders'")).toEqual([{ city: "Islamabad" }]);
    expect(await q("SELECT email FROM sales.customers WHERE org_id = 'demo' AND name = 'Madina Mart'")).toEqual([{ email: "madina.mart@gmail.com" }]);
    expect(
      await q(`SELECT c.name FROM sales.products p JOIN sales.categories c USING (org_id, category_id)
                WHERE p.org_id = 'demo' AND p.name = 'Black Tea 950g'`),
    ).toEqual([{ name: "Beverages" }]);
  });

  it("keeps the price at the time of sale on each line, apart from today's list price", async () => {
    const rows = await q<{ unit_price: string }>(
      `SELECT DISTINCT i.unit_price FROM sales.order_items i JOIN sales.products p USING (org_id, product_id)
        WHERE p.org_id = 'demo' AND p.name = 'Cooking Oil 3L' ORDER BY 1`);
    expect(rows.map((r) => r.unit_price)).toEqual(["2400.00", "2550.00"]);
    expect(await q("SELECT list_price FROM sales.products WHERE org_id = 'demo' AND name = 'Cooking Oil 3L'")).toEqual([{ list_price: "2550.00" }]);
  });

  it("refuses bad rows from any writer: a negative quantity, a missing customer, a deleted customer's history", async () => {
    const [line] = await q<{ order_id: string; product_id: string }>("SELECT order_id, product_id FROM sales.order_items WHERE org_id = 'demo' LIMIT 1");
    await expect(q("UPDATE sales.order_items SET quantity = -3 WHERE org_id = 'demo' AND order_id = $1 AND product_id = $2", [line.order_id, line.product_id])).rejects.toThrow(/check constraint/);
    await expect(q("INSERT INTO sales.orders (org_id, order_ref, order_date, customer_id) VALUES ('demo', 'SO-X', '2026-01-01', 999999)")).rejects.toThrow(/foreign key/);
    await expect(q("DELETE FROM sales.customers WHERE org_id = 'demo' AND name = 'Ali Traders'")).rejects.toThrow(/foreign key/);
  });

  it("never lets a row point at another company's row, because org_id is part of every key", async () => {
    const [demoCustomer] = await q<{ customer_id: string }>("SELECT customer_id FROM sales.customers WHERE org_id = 'demo' LIMIT 1");
    await expect(
      q("INSERT INTO sales.orders (org_id, order_ref, order_date, customer_id) VALUES ('other-co', 'SO-1', '2026-01-01', $1)", [demoCustomer.customer_id]),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("seedCompany", () => {
  it("copies the demo data into a company, keeps the totals, and changes nothing on a second run", async () => {
    const orgId = `seed-test-${crypto.randomUUID()}`;
    const client = new Client({ connectionString: OWNER_DATABASE_URL });
    client.on("error", () => {});
    await client.connect();
    try {
      expect(await seedCompany(client, orgId)).toBe(166);
      expect(await seedCompany(client, orgId)).toBe(166);
      // Counted as the superuser, who sees both companies (the owner sees one at a time under forced RLS).
      const { rows } = await withDb(DATABASE_URL, (db) => db.query<{ org_id: string; total: string; n: string }>(
        `SELECT org_id, sum(unit_price * quantity) total, count(*) n FROM sales.order_items
          WHERE org_id IN ('demo', $1) GROUP BY org_id ORDER BY org_id = 'demo'`, [orgId]));
      expect(rows[0]).toMatchObject({ total: rows[1].total, n: rows[1].n });
    } finally {
      await client.end();
    }
  });

  it("refuses something that isn't a company ID, and the demo company itself", async () => {
    const client = new Client({ connectionString: OWNER_DATABASE_URL });
    await expect(seedCompany(client, "x'; DROP TABLE sales.orders; --")).rejects.toThrow(/Not a company ID/);
    await expect(seedCompany(client, "demo")).rejects.toThrow(/Not a company ID/);
  });
});
