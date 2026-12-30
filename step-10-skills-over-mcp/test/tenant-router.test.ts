// The tenant router: a shared-tier company reaches the shared database, a dedicated company reaches
// its own, and the tools behave the same for both.
import { env } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { seedCompany } from "../scripts/seed";
import { withDb } from "../src/db";
import { resolveTenant } from "../src/tenant";
import { tenantRunner } from "../src/tenant-router";
import { callTool } from "./mcp-client";
import { signUp, type SignedIn } from "./oauth";

const { OWNER_DATABASE_URL, DEDICATED_OWNER_DATABASE_URL, DATABASE_URL, DEDICATED_DATABASE_URL } = env as unknown as Record<string, string>;

async function seedInto(ownerUrl: string, orgId: string): Promise<void> {
  const client = new Client({ connectionString: ownerUrl });
  client.on("error", () => {});
  await client.connect();
  try {
    await seedCompany(client, orgId);
  } finally {
    await client.end();
  }
}

/** Orders a company has in one database, counted as the superuser (no row-level security). */
const ordersIn = (superuserUrl: string, orgId: string) =>
  withDb(superuserUrl, async (db) => Number((await db.query<{ n: string }>("SELECT count(*) n FROM sales.orders WHERE org_id = $1", [orgId])).rows[0].n));

/** Makes a company dedicated, as an operator does when its contract says so. */
const makeDedicated = (orgId: string) =>
  env.AUTH_DB.prepare(`INSERT INTO "tenants" ("org_id", "tier", "database_binding") VALUES (?, 'dedicated', 'HYPERDRIVE_ENTERPRISE')`).bind(orgId).run();

let shared: SignedIn;
let dedicated: SignedIn;

beforeAll(async () => {
  shared = await signUp("RouterShared");
  dedicated = await signUp("RouterDedicated");
  await makeDedicated(dedicated.orgId);
  await seedInto(OWNER_DATABASE_URL, shared.orgId); // shared company: rows in the shared database
  await seedInto(DEDICATED_OWNER_DATABASE_URL, dedicated.orgId); // dedicated company: rows in its own
});

describe("the tenant context's tier", () => {
  it("is shared with no tenants row, and dedicated with its own binding when the row says so", async () => {
    expect(await resolveTenant(env.AUTH_DB, { sub: shared.userId, org_id: shared.orgId })).toMatchObject({ tier: "shared", databaseBinding: "HYPERDRIVE" });
    expect(await resolveTenant(env.AUTH_DB, { sub: dedicated.userId, org_id: dedicated.orgId })).toMatchObject({ tier: "dedicated", databaseBinding: "HYPERDRIVE_ENTERPRISE" });
  });

  it("refuses a tenants row that names something other than a Hyperdrive binding", async () => {
    const other = await signUp("RouterBadBinding");
    await expect(
      env.AUTH_DB.prepare(`INSERT INTO "tenants" ("org_id", "tier", "database_binding") VALUES (?, 'dedicated', 'AUTH_DB')`).bind(other.orgId).run(),
    ).rejects.toThrow();
  });
});

describe("the router", () => {
  it("puts each company's data in its own database: the dedicated company has no rows in the shared one", async () => {
    expect(await ordersIn(DATABASE_URL, shared.orgId)).toBe(166);
    expect(await ordersIn(DEDICATED_DATABASE_URL, dedicated.orgId)).toBe(166);
    expect(await ordersIn(DATABASE_URL, dedicated.orgId)).toBe(0);
    expect(await ordersIn(DEDICATED_DATABASE_URL, shared.orgId)).toBe(0);
  });

  it("serves both companies through the same tools, each from its own database", async () => {
    for (const company of [shared, dedicated]) {
      const { structuredContent } = await callTool("list_orders", { limit: 5 }, company.token);
      expect(structuredContent.orders).toHaveLength(5);
    }
  });

  it("writes a dedicated company's new order into its own database only", async () => {
    const before = await ordersIn(DEDICATED_DATABASE_URL, dedicated.orgId);
    const result = await callTool("create_order", { customer: "Ali Traders", items: [{ product: "Sugar 5kg", quantity: 1 }] }, dedicated.token);
    expect(result.isError).toBeFalsy();
    expect(await ordersIn(DEDICATED_DATABASE_URL, dedicated.orgId)).toBe(before + 1);
    expect(await ordersIn(DATABASE_URL, dedicated.orgId)).toBe(0); // nothing landed in the shared database
  });

  it("fails closed when a company's database binding isn't configured, instead of using the shared one", () => {
    const ctx = { orgId: "x", userId: "y", role: "member" as const, tier: "dedicated" as const, databaseBinding: "HYPERDRIVE_MISSING" };
    expect(() => tenantRunner(ctx, env)).toThrow(/not configured/);
    expect(() => tenantRunner({ ...ctx, databaseBinding: "AUTH_DB" }, env)).toThrow(/Not a database binding/);
  });
});
