// Embeddings, splitting policies into passages, and loading them for one company.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { seedCompany } from "../scripts/seed";
import { forTenant, withDb } from "../src/db";
import { checkVectors, DIMENSIONS, embedderFor, testEmbedder, TEST_MODEL } from "../src/embed";
import { splitPolicy } from "../src/policy-split";
import { embedProducts, replaceDocument } from "../src/policy-store";
import discounts from "../policies/distributor/discounts.md?raw";

const { HYPERDRIVE, OWNER_DATABASE_URL } = env as unknown as { HYPERDRIVE: Hyperdrive; OWNER_DATABASE_URL: string };
const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0); // both have length 1

describe("checkVectors", () => {
  it("accepts one 1,024-number vector per text, and fails loudly on anything else", () => {
    const good = [new Array(DIMENSIONS).fill(0.1)];
    expect(checkVectors(good, 1)).toBe(good);
    expect(() => checkVectors(undefined, 1)).toThrow(/expected 1 vectors/);
    expect(() => checkVectors([[1, 2, 3]], 1)).toThrow(/exactly 1024/);
    expect(() => checkVectors([...good, ...good], 1)).toThrow(/expected 1 vectors, got 2/);
    expect(() => checkVectors([new Array(DIMENSIONS).fill(Number.NaN)], 1)).toThrow(/exactly 1024/);
  });
});

describe("the test embedder", () => {
  it("is deterministic, 1,024 numbers long, and puts texts that share words closer together", async () => {
    const [a, again, near, far] = await testEmbedder.embed([
      "Opened packs can be returned if damaged", "Opened packs can be returned if damaged", "Can I return an opened pack?", "Late invoices are charged 2% a month",
    ]);
    expect(a).toEqual(again);
    expect(a).toHaveLength(DIMENSIONS);
    expect(cosine(a, near)).toBeGreaterThan(cosine(a, far));
  });

  it("is the one tests use (EMBEDDER=test), so no test ever calls Workers AI", () => {
    expect(embedderFor(env as never).model).toBe(TEST_MODEL);
  });
});

describe("splitPolicy", () => {
  it("makes one passage per numbered rule, with the line it is on in the file", () => {
    const doc = splitPolicy(discounts);
    expect(doc.title).toBe("Discount rules");
    expect(doc.passages).toHaveLength(6);
    expect(doc.passages[0]).toEqual({ line: 5, content: "A salesperson may give up to 10% off the list price without asking anyone." });
    expect(discounts.split("\n")[doc.passages[3].line - 1]).toContain("A new customer"); // the line really is there
  });

  it("refuses a document with no title or no rules", () => {
    expect(() => splitPolicy("1. A rule")).toThrow(/title/);
    expect(() => splitPolicy("# Title\n\nJust prose.")).toThrow(/no numbered rules/);
  });
});

describe("loading passages for one company", () => {
  it("stores every rule with its vector, and a reload replaces the old version", async () => {
    const orgId = `embed-test-${crypto.randomUUID()}`;
    const doc = splitPolicy(discounts);
    await withDb(HYPERDRIVE.connectionString, (db) => forTenant(db, orgId, async (tx) => {
      expect(await replaceDocument(tx, orgId, "discounts.md", doc, testEmbedder)).toEqual({ version: 1, passages: 6 });
      expect(await replaceDocument(tx, orgId, "discounts.md", doc, testEmbedder)).toEqual({ version: 2, passages: 6 });
      const { rows } = await tx.query<{ n: string; dims: number }>(
        "SELECT count(*) n, min(vector_dims(embedding)) dims FROM sales.policy_passages WHERE org_id = $1", [orgId]);
      expect(rows[0]).toEqual({ n: "6", dims: DIMENSIONS }); // the old version's passages are gone
    }));
  });

  it("embeds the company's product descriptions", async () => {
    const orgId = `embed-products-${crypto.randomUUID()}`;
    await withDb(OWNER_DATABASE_URL, (db) => seedCompany(db as never, orgId));
    const embedded = await withDb(HYPERDRIVE.connectionString, (db) => forTenant(db, orgId, (tx) => embedProducts(tx, orgId, testEmbedder)));
    expect(embedded).toBe(15);
  });
});
