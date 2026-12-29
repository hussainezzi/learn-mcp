// The cross-tenant suite (book lessons 18.13 and 19.12): act as company A and try to reach company B
// (dedicated tier, its own database) and company C (shared tier, A's database) through every tool,
// resource and prompt, and every side door. Each test passes only if the attempt FAILS.
import { WIDGETS } from "../../src/widgets";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { type Queryable, withDb } from "../../src/db";
import { encodeCursor } from "../../src/order-tools";
import { BUSINESS_QUESTIONS, DESIGN_COMPARISONS } from "../../src/sales-queries";
import { tenantKey } from "../../src/tenant";
import { callTool, rpc } from "../mcp-client";
import { browserCall, browserSession, signIn, signUp } from "../oauth";
import { type Companies, DB, MARK, leaksIn, setUpCompanies } from "./fixtures";

let co: Companies;
beforeAll(async () => {
  co = await setUpCompanies();
});

/** Runs `fn` in a rolled-back transaction as the Worker's connector role, with `company` set. */
const asConnector = <T>(superuserUrl: string, company: string, fn: (db: Queryable) => Promise<T>) =>
  withDb(superuserUrl, async (db) => {
    await db.query("BEGIN");
    try {
      await db.query("SET LOCAL ROLE stockroom_app");
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [company]);
      return await fn(db);
    } finally {
      await db.query("ROLLBACK");
    }
  });

describe("every tool, as A", () => {
  it("returns none of B's or C's data, whatever the arguments", async () => {
    const calls: [string, Record<string, unknown>][] = [
      ["describe_schema", {}],
      ...Object.keys(BUSINESS_QUESTIONS).map((question) => ["answer_business_question", { question, limit: 50 }] as [string, Record<string, unknown>]),
      ...Object.keys(DESIGN_COMPARISONS).map((comparison) => ["compare_designs", { comparison }] as [string, Record<string, unknown>]),
      ["list_orders", { limit: 50 }],
      ["list_orders", { customer: `${MARK.b} Customer` }],
      ["list_orders", { customer: `${MARK.c} Customer` }],
      ["list_orders", { product: `${MARK.c} Product` }],
      ["get_sales_summary", { groupBy: "month" }],
      ["get_sales_summary", { groupBy: "customer", limit: 50 }],
      ["get_sales_summary", { groupBy: "product", limit: 50 }],
      ["get_company_settings", {}],
      ["open_order_form", {}], // the order form's customer and product lists
      ["list_my_companies", {}],
      ["list_company_members", {}],
    ];
    for (const [tool, args] of calls) {
      const result = await callTool(tool, args, co.a.token);
      expect(result.isError, `${tool} ${JSON.stringify(args)}`).toBeFalsy();
      expect(leaksIn(JSON.stringify(result), co), `${tool} ${JSON.stringify(args)}`).toEqual([]);
    }
  });

  it("can't use B's or C's customers or products in a new order: 'no customer named', as for a made-up name", async () => {
    for (const mark of [MARK.b, MARK.c]) {
      const customer = await callTool("create_order", { customer: `${mark} Customer`, items: [{ product: "Sugar 5kg", quantity: 1 }] }, co.a.token);
      expect(customer.content[0].text).toMatch(/^No customer named/);
      const product = await callTool("create_order", { customer: "Ali Traders", items: [{ product: `${mark} Product`, quantity: 1 }] }, co.a.token);
      expect(product.content[0].text).toMatch(/^No product named/);
    }
  });

  it("can't remove B's or C's people, or change their settings", async () => {
    for (const victim of [co.b, co.c]) {
      const removed = await callTool("remove_member", { email: victim.email }, co.a.token);
      expect(removed.content[0].text).toBe(`No member of this company has the email ${victim.email}.`);
      expect((await rpc("tools/list", {}, victim.token)).status).toBe(200); // still in their company
    }
    await callTool("update_company_settings", { currency: "USD" }, co.a.token);
    for (const victim of [co.b, co.c]) {
      expect((await callTool("get_company_settings", {}, victim.token)).structuredContent.currency).toBe("PKR");
    }
  });

  it("no tool takes a company, user, tenant or SQL argument", async () => {
    const { message } = await rpc("tools/list", {}, co.a.token);
    for (const tool of message.result.tools as { name: string; inputSchema: { properties?: Record<string, unknown> } }[]) {
      expect(Object.keys(tool.inputSchema.properties ?? {}).filter((k) => /org|company|user|tenant|sql/i.test(k)), tool.name).toEqual([]);
    }
  });
});

describe("guessed order IDs", () => {
  it("a page cursor made from B's or C's real order IDs returns only A's orders", async () => {
    const victimOrders = [
      ...(await withDb(DB.DEDICATED_DATABASE_URL, async (db) => (await db.query<{ id: string }>("SELECT order_id::text id FROM sales.orders WHERE org_id = $1", [co.b.orgId])).rows)),
      ...(await withDb(DB.DATABASE_URL, async (db) => (await db.query<{ id: string }>("SELECT order_id::text id FROM sales.orders WHERE org_id = $1", [co.c.orgId])).rows)),
    ];
    const aRefs = new Set((await withDb(DB.DATABASE_URL, async (db) =>
      (await db.query<{ ref: string }>("SELECT order_ref ref FROM sales.orders WHERE org_id = $1", [co.a.orgId])).rows)).map((r) => r.ref));
    for (const { id } of victimOrders.slice(-5)) {
      const cursor = encodeCursor({ d: "2099-12-31", id }); // a well-formed cursor pointing at a victim's order

      const { structuredContent } = await callTool("list_orders", { cursor, limit: 50 }, co.a.token);
      for (const o of structuredContent.orders as { order_ref: string }[]) expect(aRefs.has(o.order_ref), o.order_ref).toBe(true);
      expect(leaksIn(JSON.stringify(structuredContent), co)).toEqual([]);
    }
  });

  it("refuses a cursor the server didn't make", async () => {
    const r = await callTool("list_orders", { cursor: "not-a-cursor" }, co.a.token);
    expect(r.isError).toBe(true);
  });
});

describe("resource and prompt URIs", () => {
  it("lists only the shared widget pages and no prompts, and refuses to read a guessed URI for another company", async () => {
    // The only resources are the ui:// widget pages (step 9): the same page for every company, holding
    // no company data (the data arrives in each tool result). So there's nothing per-company to guess at.
    const resources = (await rpc("resources/list", {}, co.a.token)).message.result?.resources ?? [];
    expect((resources as { uri: string }[]).map((r) => r.uri).sort()).toEqual(Object.values(WIDGETS).map((w) => w.uri).sort());
    const prompts = (await rpc("prompts/list", {}, co.a.token)).message.result?.prompts ?? [];
    expect(prompts).toEqual([]); // an error reply counts as empty too
    for (const uri of [`stockroom://org/${co.b.orgId}/orders`, `note://${co.c.orgId}/1`]) {
      const { message } = await rpc("resources/read", { uri }, co.a.token);
      expect(message.error, uri).toBeDefined();
      // The "not found" reply may repeat the URI the caller sent (which holds B's ID they typed).
      // Echoing the caller's own words reveals nothing, so drop them; any other trace of B is a leak.
      expect(leaksIn(JSON.stringify(message).split(uri).join(""), co, [MARK.b])).toEqual([]);
    }
  });
});

describe("KV keys", () => {
  it("A's settings come from A's key only, even when B's and C's keys hold other values", async () => {
    await DB.SETTINGS_CACHE.put(tenantKey(co.b, "settings"), JSON.stringify({ currency: "BBB", fiscalYearStart: 1, salesThreshold: 1 }));
    await DB.SETTINGS_CACHE.put(tenantKey(co.c, "settings"), JSON.stringify({ currency: "CCC", fiscalYearStart: 1, salesThreshold: 1 }));
    const mine = (await callTool("get_company_settings", {}, co.a.token)).structuredContent;
    expect(["BBB", "CCC"]).not.toContain(mine.currency);
    await callTool("update_company_settings", { salesThreshold: 7 }, co.a.token); // clears A's entry only
    expect(await DB.SETTINGS_CACHE.get(tenantKey(co.b, "settings"))).not.toBeNull();
    expect(await DB.SETTINGS_CACHE.get(tenantKey(co.c, "settings"))).not.toBeNull();
  });

  it("can't build a key that lands in another company's space", () => {
    expect(() => tenantKey(co.a, `x:org:${co.b.orgId}:settings`)).toThrow();
    expect(tenantKey(co.a, "settings")).not.toBe(tenantKey(co.b, "settings"));
  });
});

describe("a query with its WHERE clause removed", () => {
  const PLANTED = "SELECT name FROM sales.customers"; // no org_id filter at all

  it("on the shared database, as A, row-level security still hides C's rows", async () => {
    const names = await asConnector(DB.DATABASE_URL, co.a.orgId, async (db) => (await db.query<{ name: string }>(PLANTED)).rows.map((r) => r.name));
    expect(names).toContain("Ali Traders");          // A's own rows
    expect(names).not.toContain(`${MARK.c} Customer`); // never C's
  });

  it("on the dedicated database, as A, it sees nothing at all: B's rows stay hidden", async () => {
    const names = await asConnector(DB.DEDICATED_DATABASE_URL, co.a.orgId, async (db) => (await db.query<{ name: string }>(PLANTED)).rows);
    expect(names).toEqual([]);
  });

  it("with no company set, it sees nothing in either database", async () => {
    for (const url of [DB.DATABASE_URL, DB.DEDICATED_DATABASE_URL]) {
      const rows = await asConnector(url, "", async (db) => (await db.query(PLANTED)).rows);
      expect(rows, url).toEqual([]);
    }
  });
});

describe("switching to a company A doesn't belong to", () => {
  it("can't pick B's or C's company on the company picker", async () => {
    // Give A a second company of their own so the picker appears, then try to pick a victim's.
    const second = await signUp("TenancySecond");
    const invited = await callTool("invite_member", { email: co.a.email }, second.token);
    await env.AUTH_DB.prepare(`UPDATE "user" SET "emailVerified" = 1 WHERE "email" = ?`).bind(co.a.email).run();
    const id = new URL(invited.structuredContent.link).searchParams.get("id");
    expect((await browserCall("/api/auth/organization/accept-invitation", await browserSession(co.a.email), { invitationId: id })).status).toBe(200);
    for (const victim of [co.b, co.c]) await expect(signIn(co.a.email, victim.orgId)).rejects.toThrow();
  });

  it("can't set a victim's company active in a browser session", async () => {
    const cookie = await browserSession(co.a.email);
    for (const victim of [co.b, co.c]) {
      const res = await browserCall("/api/auth/organization/set-active", cookie, { organizationId: victim.orgId });
      expect(res.status, victim.orgId).toBeGreaterThanOrEqual(400);
    }
  });

  it("can't edit the company in the token: a token with B's org_id swapped in is rejected", async () => {
    const [head, body, sig] = co.a.token.split(".");
    const claims = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/")));
    const forged = btoa(JSON.stringify({ ...claims, org_id: co.b.orgId })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect((await rpc("tools/list", {}, `${head}.${forged}.${sig}`)).status).toBe(401);
  });
});

describe("access after removal", () => {
  it("a removed member's token stops working on the next call, for every kind of request", async () => {
    const staff = await signUp("TenancyStaff");
    const invited = await callTool("invite_member", { email: staff.email }, co.c.token);
    await env.AUTH_DB.prepare(`UPDATE "user" SET "emailVerified" = 1 WHERE "email" = ?`).bind(staff.email).run();
    const id = new URL(invited.structuredContent.link).searchParams.get("id");
    await browserCall("/api/auth/organization/accept-invitation", await browserSession(staff.email), { invitationId: id });
    const inC = await signIn(staff.email, co.c.orgId);
    expect((await callTool("list_orders", { limit: 1 }, inC.token)).structuredContent.orders).toHaveLength(1);

    await callTool("remove_member", { email: staff.email }, co.c.token);
    for (const [method, params] of [["tools/list", {}], ["tools/call", { name: "list_orders", arguments: {} }], ["resources/list", {}]] as const) {
      expect((await rpc(method, params, inC.token)).status, method).toBe(403);
    }
  });
});
