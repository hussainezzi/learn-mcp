// The data matrix (book lesson 19.12): act as company A against every table and every tool, and find
// nothing of company B's. Then plant bugs and prove the checks catch them, and show the one bug only
// the query check can catch.
import { env } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { seedCompany } from "../scripts/seed";
import { type Queryable, withDb } from "../src/db";
import { BUSINESS_QUESTIONS, DESIGN_COMPARISONS } from "../src/sales-queries";
import { callTool, rpc } from "./mcp-client";
import { signUp, type SignedIn } from "./oauth";
import { toolQueries, unscopedTables } from "./query-check";

const { DATABASE_URL, OWNER_DATABASE_URL } = env as unknown as { DATABASE_URL: string; OWNER_DATABASE_URL: string };

const TABLES = ["categories", "customers", "products", "orders", "order_items"] as const;
const B_ONLY = "B-ONLY"; // a marker in B's own rows: if it ever shows up for A, B's data leaked

let a: SignedIn; // the company we act as
let b: SignedIn; // the other company, with rows A must never see

/** Runs fn on one owner connection: seeding, and B's extra rows. */
async function asOwner(fn: (c: Client) => Promise<unknown>): Promise<void> {
  const c = new Client({ connectionString: OWNER_DATABASE_URL });
  c.on("error", () => {});
  await c.connect();
  try {
    await fn(c);
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  a = await signUp("MatrixA");
  b = await signUp("MatrixB");
  await asOwner(async (c) => {
    await seedCompany(c, a.orgId);
    await seedCompany(c, b.orgId);
    // Rows only B has, marked B-ONLY, in every table: a category, a product, a customer, an order and its line.
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [b.orgId]);
    await c.query(`INSERT INTO sales.categories (org_id, name) VALUES ($1, '${B_ONLY} Category')`, [b.orgId]);
    await c.query(`INSERT INTO sales.products (org_id, name, category_id, list_price)
                   SELECT $1, '${B_ONLY} Product', category_id, 999 FROM sales.categories WHERE org_id = $1 AND name = '${B_ONLY} Category'`, [b.orgId]);
    await c.query(`INSERT INTO sales.customers (org_id, name, email, city) VALUES ($1, '${B_ONLY} Customer', 'b-only@example.com', '${B_ONLY} City')`, [b.orgId]);
    await c.query(`INSERT INTO sales.orders (org_id, order_ref, order_date, customer_id)
                   SELECT $1, '${B_ONLY}-1', '2026-06-15', customer_id FROM sales.customers WHERE org_id = $1 AND email = 'b-only@example.com'`, [b.orgId]);
    await c.query(`INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
                   SELECT $1, o.order_id, p.product_id, 1, 999 FROM sales.orders o, sales.products p
                    WHERE o.org_id = $1 AND o.order_ref = '${B_ONLY}-1' AND p.org_id = $1 AND p.name = '${B_ONLY} Product'`, [b.orgId]);
    await c.query("COMMIT");
  });
});

/**
 * The table checks. `db` is already connected as the role and company to test. Returns every problem
 * found, as sentences; an empty list means no leak.
 */
async function tableLeaks(db: Queryable, me: string, other: string): Promise<string[]> {
  const problems: string[] = [];
  for (const t of TABLES) {
    const count = async (org: string) => Number((await db.query<{ n: string }>(`SELECT count(*) n FROM sales.${t} WHERE org_id = $1`, [org])).rows[0].n);
    if ((await count(other)) > 0) problems.push(`${t}: can read another company's rows`);
    if ((await count(me)) === 0) problems.push(`${t}: can't read its own rows (no company set?)`);
    // Changing another company's rows: RLS should make them invisible, so no row is updated.
    const updated = await db.query(`UPDATE sales.${t} SET org_id = org_id WHERE org_id = $1`, [other]);
    if ((updated as { rowCount?: number }).rowCount) problems.push(`${t}: can update another company's rows`);
  }
  // Writing a row for another company: WITH CHECK must refuse it. A savepoint undoes the probe either way.
  for (const [t, insert] of [
    ["categories", "INSERT INTO sales.categories (org_id, name) VALUES ($1, 'matrix probe')"],
    ["customers", "INSERT INTO sales.customers (org_id, name, email, city) VALUES ($1, 'Probe', 'probe@example.com', 'X')"],
  ] as const) {
    await db.query("SAVEPOINT probe");
    try {
      await db.query(insert, [other]);
      problems.push(`${t}: could write a row for another company`);
    } catch {
      /* refused, as it should be */
    }
    await db.query("ROLLBACK TO SAVEPOINT probe");
  }
  return problems;
}

/**
 * Runs `check` as the connector role in a transaction that is always rolled back. `setup` runs first
 * as the superuser (to plant a bug); `company` is set with set_config unless it is null.
 */
async function asConnector<T>(company: string | null, check: (db: Queryable) => Promise<T>, setup?: (db: Queryable) => Promise<unknown>): Promise<T> {
  return withDb(DATABASE_URL, async (db) => {
    await db.query("BEGIN");
    try {
      if (setup) await setup(db);                     // e.g. replace a policy (rolled back below)
      await db.query("SET LOCAL ROLE stockroom_app");  // from here on: the Worker's least-privilege role
      if (company) await db.query("SELECT set_config('app.tenant_id', $1, true)", [company]);
      return await check(db);
    } finally {
      await db.query("ROLLBACK");
    }
  });
}

describe("the data matrix: every table", () => {
  it("as A, through the connector role, finds nothing of B's in any table and can write nothing for B", async () => {
    expect(await asConnector(a.orgId, (db) => tableLeaks(db, a.orgId, b.orgId))).toEqual([]);
  });

  it("with no company set, sees no rows at all: the policy fails closed", async () => {
    const counts = await asConnector(null, async (db) =>
      Promise.all(TABLES.map(async (t) => Number((await db.query<{ n: string }>(`SELECT count(*) n FROM sales.${t}`)).rows[0].n))));
    expect(counts).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("the data matrix: every tool", () => {
  it("as A, no tool returns any of B's rows", async () => {
    const calls: [string, Record<string, unknown>][] = [
      ["describe_schema", {}],
      ...Object.keys(BUSINESS_QUESTIONS).map((q) => ["answer_business_question", { question: q, limit: 50 }] as [string, Record<string, unknown>]),
      ...Object.keys(DESIGN_COMPARISONS).map((c) => ["compare_designs", { comparison: c }] as [string, Record<string, unknown>]),
      ["list_orders", { limit: 50 }],
      ["list_orders", { customer: `${B_ONLY} Customer` }],
      ["list_orders", { product: `${B_ONLY} Product` }],
      ["get_sales_summary", { groupBy: "month" }],
      ["get_sales_summary", { groupBy: "product", limit: 50 }],
      ["get_sales_summary", { groupBy: "customer", limit: 50 }],
    ];
    for (const [tool, args] of calls) {
      const result = await callTool(tool, args, a.token);
      expect(result.isError, `${tool} ${JSON.stringify(args)}`).toBeFalsy();
      expect(JSON.stringify(result), `${tool} ${JSON.stringify(args)}`).not.toContain(B_ONLY);
    }
    // describe_schema counts only A's rows: 11 customers, not B's 12.
    const schema = (await callTool("describe_schema", {}, a.token)).structuredContent.tables;
    expect(schema.find((t: { table: string }) => t.table === "customers").rows).toBe(11);
  });

  it("create_order can't use B's customer or product, and says 'not found' just as for a missing name", async () => {
    const theirs = await callTool("create_order", { customer: `${B_ONLY} Customer`, items: [{ product: "Sugar 5kg", quantity: 1 }] }, a.token);
    expect(theirs.isError).toBe(true);
    expect(theirs.content[0].text).toMatch(/^No customer named/);
    const theirProduct = await callTool("create_order", { customer: "Ali Traders", items: [{ product: `${B_ONLY} Product`, quantity: 1 }] }, a.token);
    expect(theirProduct.content[0].text).toMatch(/^No product named/);
  });

  it("no tool takes a company, user or SQL argument", async () => {
    const { message } = await rpc("tools/list", {}, a.token);
    for (const tool of message.result.tools as { name: string; inputSchema: { properties?: Record<string, unknown> } }[]) {
      expect(Object.keys(tool.inputSchema.properties ?? {}).filter((k) => /org|company|user|tenant|sql/i.test(k)), tool.name).toEqual([]);
    }
  });
});

describe("planted bugs the matrix must catch", () => {
  it("bug 1: a policy whose WITH CHECK is true lets A write B's rows, and the matrix reports it", async () => {
    const plantWeakPolicy = (db: Queryable) => db.query(`
      DROP POLICY tenant_isolation ON sales.categories;
      CREATE POLICY tenant_isolation ON sales.categories
        USING (org_id = current_setting('app.tenant_id', true)) WITH CHECK (true)`);
    const problems = await asConnector(a.orgId, (db) => tableLeaks(db, a.orgId, b.orgId), plantWeakPolicy);
    expect(problems).toContain("categories: could write a row for another company");
  });

  it("bug 2: a query run outside forTenant (no company set) sees none of its own rows, and the matrix reports it", async () => {
    const problems = await asConnector(null, (db) => tableLeaks(db, a.orgId, b.orgId));
    expect(problems).toContain("orders: can't read its own rows (no company set?)");
  });
});

describe("planted bug 3: a query with no org_id filter", () => {
  // The planted query: list customers, forgetting WHERE org_id = $1.
  const PLANTED = "SELECT name FROM sales.customers ORDER BY name";

  it("slips past the matrix, because row-level security still hides B's rows", async () => {
    const names = await asConnector(a.orgId, async (db) => (await db.query<{ name: string }>(PLANTED)).rows.map((r) => r.name));
    expect(names).not.toContain(`${B_ONLY} Customer`); // looks safe: the matrix has nothing to report
    expect(names).toContain("Ali Traders");
  });

  it("is caught by the query check, which reads the SQL itself", () => {
    expect(unscopedTables(PLANTED)).toEqual(["customers"]);
  });

  it("is caught by running it as a role that bypasses row-level security", async () => {
    // The superuser bypasses RLS, so only the query's own WHERE stands between A and B's rows.
    const names = await withDb(DATABASE_URL, async (db) => (await db.query<{ name: string }>(PLANTED)).rows.map((r) => r.name));
    expect(names).toContain(`${B_ONLY} Customer`); // the missing filter shows
  });
});

describe("the query check on the real tool queries", () => {
  it("finds an org_id filter for every sales table every tool query reads", () => {
    const problems = Object.entries(toolQueries())
      .map(([name, sql]) => [name, unscopedTables(sql)] as const)
      .filter(([, tables]) => tables.length > 0);
    expect(problems).toEqual([]);
  });

  it("returns none of B's rows from any business question even with row-level security bypassed", async () => {
    await withDb(DATABASE_URL, async (db) => {
      for (const [name, q] of Object.entries(BUSINESS_QUESTIONS)) {
        const { rows } = await db.query(q.sql, [a.orgId, null, null, 50]); // as the superuser: no RLS
        expect(JSON.stringify(rows), name).not.toContain(B_ONLY);
      }
    });
  });
});
