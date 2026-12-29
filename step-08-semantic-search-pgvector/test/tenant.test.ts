// The tenant context (one per request, from the token and the database) and the tenant-scoped helpers.
import { env } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { seedCompany } from "../scripts/seed";
import { envelope, resolveTenant, tenantKey, tenantObjectName } from "../src/tenant";
import { callTool, rpc } from "./mcp-client";
import { signUp, type SignedIn } from "./oauth";

const { OWNER_DATABASE_URL } = env as unknown as { OWNER_DATABASE_URL: string };

describe("tenantKey, tenantObjectName and the envelope", () => {
  const a = { orgId: "orgA", userId: "userA" };
  const b = { orgId: "orgB", userId: "userB" };

  it("puts the company first in every KV key, so two companies never share one", () => {
    expect(tenantKey(a, "settings")).toBe("org:orgA:settings");
    expect(tenantKey(a, "settings")).not.toBe(tenantKey(b, "settings"));
    expect(tenantKey(a, "cache", "report-2026")).toBe("org:orgA:cache:report-2026");
  });

  it("refuses a key part that could forge another company's prefix", () => {
    expect(() => tenantKey(a, "x:org:orgB:settings")).toThrow(/Unsafe/);
    expect(() => tenantKey({ orgId: "orgA:evil" }, "settings")).toThrow(/Unsafe/);
    expect(() => tenantKey(a)).toThrow(/at least one part/);
  });

  it("names a Durable Object per company", () => {
    expect(tenantObjectName(a)).toBe("org:orgA");
    expect(tenantObjectName(a, "inbox")).toBe("org:orgA:inbox");
    expect(tenantObjectName(a)).not.toBe(tenantObjectName(b));
  });

  it("wraps background work in the caller's company and user, with a fresh request ID", () => {
    const first = envelope(a, { job: "report" });
    const second = envelope(a, { job: "report" });
    expect(first).toMatchObject({ orgId: "orgA", userId: "userA", payload: { job: "report" } });
    expect(first.requestId).not.toBe(second.requestId);
  });
});

describe("resolveTenant", () => {
  it("resolves company, user, role and tier for a member, and nothing for a token with no company", async () => {
    const user = await signUp("Resolver");
    expect(await resolveTenant(env.AUTH_DB, { sub: user.userId, org_id: user.orgId })).toEqual({
      orgId: user.orgId, userId: user.userId, role: "admin", tier: "shared", databaseBinding: "HYPERDRIVE",
    });
    expect(await resolveTenant(env.AUTH_DB, { sub: user.userId })).toBeNull();
  });

  it("refuses a user who isn't a member of the company named in the claims", async () => {
    const one = await signUp("MemberOne");
    const two = await signUp("MemberTwo");
    expect(await resolveTenant(env.AUTH_DB, { sub: one.userId, org_id: two.orgId })).toBeNull();
  });
});

describe("negative tests through the real endpoint", () => {
  let a: SignedIn;
  let b: SignedIn;

  beforeAll(async () => {
    a = await signUp("CtxA");
    b = await signUp("CtxB");
    const client = new Client({ connectionString: OWNER_DATABASE_URL });
    client.on("error", () => {});
    await client.connect();
    try {
      await seedCompany(client, b.orgId); // only B has sales
    } finally {
      await client.end();
    }
  });

  it("a removed member's still-valid token is refused on the next call", async () => {
    expect((await rpc("tools/list", {}, a.token)).status).toBe(200);
    await env.AUTH_DB.prepare(`DELETE FROM "member" WHERE "organizationId" = ? AND "userId" = ?`).bind(a.orgId, a.userId).run();
    expect((await rpc("tools/list", {}, a.token)).status).toBe(403);
    await env.AUTH_DB.prepare(`INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, 'admin', ?)`)
      .bind(crypto.randomUUID(), a.orgId, a.userId, Date.now()).run(); // put A back for the next tests
  });

  it("a demoted admin loses the admin tool on the next call", async () => {
    const user = await signUp("CtxDemoted");
    expect((await callTool("list_company_members", {}, user.token)).isError).toBeFalsy();
    await env.AUTH_DB.prepare(`UPDATE "member" SET "role" = 'member' WHERE "organizationId" = ? AND "userId" = ?`).bind(user.orgId, user.userId).run();
    const after = await callTool("list_company_members", {}, user.token);
    expect(after.isError).toBe(true);
    expect(after.content[0].text).toContain("Forbidden (403)");
  });

  it("a tool argument naming another company is ignored: A still sees only A's (empty) data", async () => {
    for (const extra of [{ org_id: b.orgId }, { orgId: b.orgId }, { company: b.orgId }, { user_id: b.userId }]) {
      const result = await callTool("list_orders", { ...extra }, a.token);
      const orders = result.structuredContent?.orders ?? [];
      expect(orders, JSON.stringify(extra)).toEqual([]); // B has 166 orders; A has none
    }
    // And B, calling normally, does see its own orders: the empty answer above isn't a broken tool.
    expect((await callTool("list_orders", {}, b.token)).structuredContent.orders.length).toBeGreaterThan(0);
  });
});
