// create_order through the real MCP endpoint, plus the all-or-nothing transaction helper.
import { env } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { seedCompany } from "../scripts/seed";
import { inTransaction, withDb } from "../src/db";
import { callTool } from "./mcp-client";
import { signUp, type SignedIn } from "./oauth";

// The superuser on the test database, for seeding and for counting rows behind the tools' backs.
const { DATABASE_URL, OWNER_DATABASE_URL } = env as unknown as { DATABASE_URL: string; OWNER_DATABASE_URL: string };

let owner: SignedIn;    // has the sample customers and products
let stranger: SignedIn; // a company with none

/** How many orders a company has, counted directly in the database. */
const orderCount = (orgId: string) =>
  withDb(DATABASE_URL, async (db) => Number((await db.query<{ n: string }>("SELECT count(*) n FROM sales.orders WHERE org_id = $1", [orgId])).rows[0].n));

beforeAll(async () => {
  owner = await signUp("CreateOwner");
  stranger = await signUp("CreateStranger");
  const client = new Client({ connectionString: OWNER_DATABASE_URL });
  client.on("error", () => {});
  await client.connect();
  try {
    await seedCompany(client, owner.orgId);
  } finally {
    await client.end();
  }
});

describe("create_order", () => {
  it("saves the order and its lines, charging today's list price, and list_orders then shows it", async () => {
    const before = await orderCount(owner.orgId);
    const { isError, structuredContent } = await callTool("create_order", {
      customer: "ali traders", // any case
      orderDate: "2026-12-20",
      items: [{ product: "Cooking Oil 3L", quantity: 2 }, { product: "Sugar 5kg", quantity: 1 }],
    }, owner.token);
    expect(isError).toBeFalsy();
    expect(structuredContent).toMatchObject({ customer: "Ali Traders", order_date: "2026-12-20" });
    expect(structuredContent.order_ref).toMatch(/^SO-[0-9A-F]{8}$/);
    // Cooking Oil's list price is 2550 now (it was 2400 before July): the new line gets today's price.
    expect(structuredContent.lines).toContainEqual({ product: "Cooking Oil 3L", quantity: 2, unit_price: 2550, line_total: 5100 });
    expect(await orderCount(owner.orgId)).toBe(before + 1);

    const listed = await callTool("list_orders", { customer: "Ali Traders", from: "2026-12-20", to: "2026-12-20" }, owner.token);
    expect(listed.structuredContent.orders.map((o: { order_ref: string }) => o.order_ref)).toContain(structuredContent.order_ref);
  });

  it("saves nothing when a product is unknown, and says how to fix it", async () => {
    const before = await orderCount(owner.orgId);
    const r = await callTool("create_order", {
      customer: "Ali Traders",
      items: [{ product: "Cooking Oil 3L", quantity: 1 }, { product: "Unicorn Milk", quantity: 1 }],
    }, owner.token);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/No product named "Unicorn Milk"/);
    expect(await orderCount(owner.orgId)).toBe(before); // no half-saved order
  });

  it("gives another company the same 'not found' as a name that doesn't exist", async () => {
    // Ali Traders exists, but only in the owner's company.
    const theirs = await callTool("create_order", { customer: "Ali Traders", items: [{ product: "Sugar 5kg", quantity: 1 }] }, stranger.token);
    const nobody = await callTool("create_order", { customer: "Nobody Ltd", items: [{ product: "Sugar 5kg", quantity: 1 }] }, stranger.token);
    expect(theirs.isError).toBe(true);
    expect(theirs.content[0].text.replace("Ali Traders", "X")).toBe(nobody.content[0].text.replace("Nobody Ltd", "X"));
    expect(await orderCount(stranger.orgId)).toBe(0);
  });

  it("refuses a repeated product, a future date and a zero quantity before touching the database", async () => {
    const twice = await callTool("create_order", { customer: "Ali Traders", items: [{ product: "Sugar 5kg", quantity: 1 }, { product: "sugar 5KG", quantity: 2 }] }, owner.token);
    expect(twice.isError || twice.rpcError).toBeTruthy();
    const future = await callTool("create_order", { customer: "Ali Traders", orderDate: "2099-01-01", items: [{ product: "Sugar 5kg", quantity: 1 }] }, owner.token);
    expect(future.isError).toBe(true);
    const zero = await callTool("create_order", { customer: "Ali Traders", items: [{ product: "Sugar 5kg", quantity: 0 }] }, owner.token);
    expect(zero.isError || zero.rpcError).toBeTruthy();
  });
});

describe("inTransaction", () => {
  it("undoes every write when something fails partway through", async () => {
    const before = await orderCount("demo");
    await expect(
      withDb(DATABASE_URL, (db) =>
        inTransaction(db, async (tx) => {
          // A real write first: an order header for the demo company...
          const customer = (await tx.query<{ id: string }>("SELECT customer_id::text id FROM sales.customers WHERE org_id = 'demo' LIMIT 1")).rows[0].id;
          await tx.query("INSERT INTO sales.orders (org_id, order_ref, order_date, customer_id) VALUES ('demo', 'SO-ROLLBACK', '2026-12-01', $1)", [customer]);
          // ...then a failure, as if a line had been refused.
          throw new Error("a line failed");
        }),
      ),
    ).rejects.toThrow("a line failed");
    expect(await orderCount("demo")).toBe(before); // the header was rolled back too
  });
});
