// list_orders and get_sales_summary, called through the real MCP endpoint as a signed-in user.
import { env } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { seedCompany } from "../scripts/seed";
import { decodeCursor, encodeCursor } from "../src/order-tools";
import { callTool } from "./mcp-client";
import { signUp, type SignedIn } from "./oauth";

// The superuser on the test database: only for seeding (the tools themselves run as stockroom_app).
const { DATABASE_URL, OWNER_DATABASE_URL } = env as unknown as { DATABASE_URL: string; OWNER_DATABASE_URL: string };

interface Order { order_id: string; order_ref: string; order_date: string; customer: string; lines: number; total: number }

let owner: SignedIn;    // a company with the 166 sample orders
let stranger: SignedIn; // a company with no orders

beforeAll(async () => {
  owner = await signUp("OrdersOwner");
  stranger = await signUp("OrdersStranger");
  const client = new Client({ connectionString: OWNER_DATABASE_URL });
  client.on("error", () => {});
  await client.connect();
  try {
    await seedCompany(client, owner.orgId);
  } finally {
    await client.end();
  }
});

/** Calls list_orders and returns its structured result. */
const listOrders = async (args: Record<string, unknown>, who = owner) => callTool("list_orders", args, who.token);

describe("list_orders", () => {
  it("pages through every order exactly once, newest first, with no gaps or repeats", async () => {
    const seen: Order[] = [];
    let cursor: string | undefined;   // undefined = first page
    for (let page = 0; page < 20; page++) { // 166 orders / 50 per page = 4 pages; 20 is a safety stop
      const { structuredContent, isError } = await listOrders({ limit: 50, ...(cursor ? { cursor } : {}) });
      expect(isError).toBeFalsy();
      seen.push(...structuredContent.orders);
      cursor = structuredContent.nextCursor ?? undefined;
      if (!cursor) break; // null nextCursor: that was the last page
    }
    expect(seen).toHaveLength(166);                                   // every order...
    expect(new Set(seen.map((o) => o.order_id)).size).toBe(166);      // ...exactly once
    const keys = seen.map((o) => `${o.order_date}|${o.order_id.padStart(12, "0")}`);
    expect(keys).toEqual([...keys].sort().reverse());                 // newest first, the whole way
    const revenue = seen.reduce((s, o) => s + o.total, 0);
    expect(Math.round(revenue)).toBe(6514905);                        // the year's revenue from step 5
  });

  it("returns a small first page by default, with a cursor to the next", async () => {
    const { structuredContent } = await listOrders({});
    expect(structuredContent.orders).toHaveLength(20);
    expect(structuredContent.nextCursor).toEqual(expect.any(String));
  });

  it("filters by date range, customer and product", async () => {
    const july = (await listOrders({ from: "2026-07-01", to: "2026-07-31", limit: 50 })).structuredContent.orders as Order[];
    expect(july.length).toBeGreaterThan(0);
    expect(july.every((o) => o.order_date.startsWith("2026-07"))).toBe(true);

    const ali = (await listOrders({ customer: "ali traders", limit: 50 })).structuredContent.orders as Order[]; // any case
    expect(ali.length).toBeGreaterThan(0);
    expect(ali.every((o) => o.customer === "Ali Traders")).toBe(true);

    const saffron = (await listOrders({ product: "Saffron 1g" })).structuredContent.orders as Order[];
    expect(saffron).toHaveLength(1); // the one-time product from the flat sheet
  });

  it("refuses a cursor it didn't make, and a backwards date range, with a way to recover", async () => {
    const bad = await listOrders({ cursor: "not-a-cursor" });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toMatch(/without a cursor/);
    const backwards = await listOrders({ from: "2026-12-01", to: "2026-01-01" });
    expect(backwards.isError).toBe(true);
  });

  it("shows a company with no orders an empty page", async () => {
    const { structuredContent } = await listOrders({}, stranger);
    expect(structuredContent).toMatchObject({ orders: [], nextCursor: null, pageRevenue: 0 });
  });
});

describe("the cursor", () => {
  it("round-trips, and anything else decodes to null", () => {
    const cursor = { d: "2026-07-15", id: "42" };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    expect(decodeCursor("garbage")).toBeNull();
    expect(decodeCursor(encodeCursor({ d: "not a date", id: "42" } as never))).toBeNull(); // wrong shape
  });
});

describe("get_sales_summary", () => {
  it("groups by month, and the groups add up to the period's totals", async () => {
    const { structuredContent } = await callTool("get_sales_summary", { groupBy: "month" }, owner.token);
    expect(structuredContent.groups).toHaveLength(12);
    const sum = structuredContent.groups.reduce((s: number, g: { revenue: number }) => s + g.revenue, 0);
    expect(Math.round(sum)).toBe(Math.round(structuredContent.totals.revenue));
    expect(structuredContent.totals).toMatchObject({ orders: 166, revenue: 6514905 });
  });

  it("groups by product and by customer, within a date range", async () => {
    const products = await callTool("get_sales_summary", { groupBy: "product", limit: 3 }, owner.token);
    expect(products.structuredContent.groups).toHaveLength(3);
    const july = await callTool("get_sales_summary", { groupBy: "customer", from: "2026-07-01", to: "2026-07-31" }, owner.token);
    expect(july.structuredContent.totals.orders).toBeLessThan(166);
  });
});
