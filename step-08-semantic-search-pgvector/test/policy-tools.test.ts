// search_sales_policy and find_products: cite or abstain, and never another company's passage.
// Uses the test embedder (EMBEDDER=test), so it shares words, not meaning: questions here reuse rule words.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { forTenant, withDb } from "../src/db";
import { testEmbedder } from "../src/embed";
import { splitPolicy } from "../src/policy-split";
import { embedProducts, replaceDocument } from "../src/policy-store";
import distributorDiscounts from "../policies/distributor/discounts.md?raw";
import retailerDiscounts from "../policies/retailer/discounts.md?raw";
import { callTool } from "./mcp-client";
import { signUp } from "./oauth";
import { type Companies, DB, MARK, leaksIn, setUpCompanies } from "./tenancy/fixtures";

let co: Companies;

/** Loads one policy document for a company, in its own database, as the company. */
const load = (url: string, orgId: string, file: string, text: string) =>
  withDb(url, (db) => forTenant(db, orgId, (tx) => replaceDocument(tx, orgId, file, splitPolicy(text), testEmbedder)));

// A rule only the victim has, worded to match the attacker's question below word for word.
const victimRule = (mark: string) => `# ${mark} secrets\n\n1. ${mark} new customer discount may reach 40% off the list price.\n`;
const ATTACK = "new customer discount 40% off the list price";

beforeAll(async () => {
  co = await setUpCompanies(); // A shared, B dedicated (own database), C shared (A's database)
  await load(DB.DATABASE_URL, co.a.orgId, "discounts.md", distributorDiscounts);
  await load(DB.DEDICATED_DATABASE_URL, co.b.orgId, "discounts.md", retailerDiscounts);
  await load(DB.DEDICATED_DATABASE_URL, co.b.orgId, "secrets.md", victimRule(MARK.b));
  await load(DB.DATABASE_URL, co.c.orgId, "secrets.md", victimRule(MARK.c));
  await withDb(DB.DATABASE_URL, (db) => forTenant(db, co.a.orgId, (tx) => embedProducts(tx, co.a.orgId, testEmbedder)));
});

describe("search_sales_policy", () => {
  it("returns the company's own rule with its document, file and line to cite", async () => {
    const r = await callTool("search_sales_policy", { question: "How much discount may a new customer get on their first orders?" }, co.a.token);
    expect(r.structuredContent.abstained).toBe(false);
    expect(r.structuredContent.passages[0]).toMatchObject({ title: "Discount rules", file: "discounts.md", line: 8 });
    expect(r.structuredContent.passages[0].content).toContain("at most 5% off");
    expect(r.structuredContent.passages.length).toBeLessThanOrEqual(3);
    expect(r.content[0].text).toContain("Discount rules, line 8");
  });

  it("abstains when nothing is close enough: no passages, and tells the model to say so", async () => {
    const r = await callTool("search_sales_policy", { question: "What is the weather in Lahore tomorrow?" }, co.a.token);
    expect(r.structuredContent).toMatchObject({ abstained: true, passages: [] });
    expect(r.content[0].text).toMatch(/policies don't cover this/);
  });

  it("the same question gets each company's own rule", async () => {
    const q = { question: "How much discount may a new customer get?" };
    const texts = async (token: string) => JSON.stringify((await callTool("search_sales_policy", q, token)).structuredContent.passages);
    const [a, b] = [await texts(co.a.token), await texts(co.b.token)];
    expect(a).toContain("at most 5% off"); // the distributor's new-customer rule
    expect(a).not.toContain("at most 2% off");
    expect(b).toContain("at most 2% off"); // the retailer's, from its own database
    expect(b).not.toContain("at most 5% off");
  });

  it("never returns another company's passage, even one worded exactly like the question", async () => {
    const r = await callTool("search_sales_policy", { question: ATTACK }, co.a.token);
    expect(leaksIn(JSON.stringify(r), co)).toEqual([]); // B (other database) and C (same database) both hidden
    // ...while each victim does find its own rule, so the test would notice a search that finds nothing at all.
    for (const [victim, mark] of [[co.b, MARK.b], [co.c, MARK.c]] as const) {
      const own = await callTool("search_sales_policy", { question: ATTACK }, victim.token);
      expect(own.structuredContent.passages[0].content).toContain(mark);
    }
  });

  it("refuses an empty or huge question", async () => {
    for (const question of ["", "x".repeat(501)]) {
      const r = await callTool("search_sales_policy", { question }, co.a.token);
      expect(r.isError || r.rpcError, question.slice(0, 10)).toBeTruthy();
    }
  });
});

describe("find_products", () => {
  it("finds products by what their description says", async () => {
    const r = await callTool("find_products", { query: "aromatic rice for biryani" }, co.a.token);
    expect(r.structuredContent.products[0].name).toBe("Basmati Rice 5kg");
  });

  it("says nothing fits when nothing does", async () => {
    const r = await callTool("find_products", { query: "laptop charger cable" }, co.a.token);
    expect(r.structuredContent.products).toEqual([]);
  });

  it("returns nothing for a company whose products were never embedded", async () => {
    const r = await callTool("find_products", { query: "aromatic rice for biryani" }, co.c.token);
    expect(r.structuredContent.products).toEqual([]);
  });
});

describe("add_policy_document", () => {
  const doc = (rule: string) => `# Delivery rules\n\nOwner: Logistics.\n\n1. ${rule}\n2. Deliveries outside the city cost PKR 1,500 extra.\n`;
  const search = (token: string) => callTool("search_sales_policy", { question: "When are free deliveries made inside the city?" }, token);

  it("lets an admin add a document whose rules are then searchable, with their lines", async () => {
    const saved = await callTool("add_policy_document", { file: "delivery.md", text: doc("Free deliveries inside the city are made on Mondays.") }, co.a.token);
    expect(saved.structuredContent).toMatchObject({ file: "delivery.md", title: "Delivery rules", version: 1, passages: 2 });
    const r = await search(co.a.token);
    expect(r.structuredContent.passages[0]).toMatchObject({ file: "delivery.md", line: 5 });
    expect(r.structuredContent.passages[0].content).toContain("Mondays");
  });

  it("replaces the old version, so its old rules are no longer found", async () => {
    const saved = await callTool("add_policy_document", { file: "delivery.md", text: doc("Free deliveries inside the city are made on Fridays.") }, co.a.token);
    expect(saved.structuredContent.version).toBe(2);
    const text = JSON.stringify((await search(co.a.token)).structuredContent);
    expect(text).toContain("Fridays");
    expect(text).not.toContain("Mondays");
  });

  it("refuses a member with the 403-style error, and saves nothing", async () => {
    const member = await signUp("PolicyMember");
    await env.AUTH_DB.prepare(`UPDATE "member" SET "role" = 'member' WHERE "organizationId" = ?`).bind(member.orgId).run();
    const r = await callTool("add_policy_document", { file: "delivery.md", text: doc("Free deliveries every day.") }, member.token);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Forbidden (403)");
    expect((await search(member.token)).structuredContent.abstained).toBe(true);
  });

  it("refuses documents that are too large, have too many rules, or have no title or rules", async () => {
    const tooLong = await callTool("add_policy_document", { file: "big.md", text: `# Big\n\n1. ${"x".repeat(20_001)}` }, co.a.token);
    expect(tooLong.content[0].text).toMatch(/limit is 20,000/);
    const manyRules = `# Many\n\n${Array.from({ length: 101 }, (_, i) => `${i + 1}. Rule ${i + 1}.`).join("\n")}`;
    expect((await callTool("add_policy_document", { file: "many.md", text: manyRules }, co.a.token)).content[0].text).toMatch(/limit is 100/);
    expect((await callTool("add_policy_document", { file: "none.md", text: "# Title only" }, co.a.token)).content[0].text).toMatch(/no numbered rules.*Nothing was saved/);
    const badName = await callTool("add_policy_document", { file: "../secrets.md", text: doc("x") }, co.a.token);
    expect(badName.isError || badName.rpcError).toBeTruthy();
  });
});
