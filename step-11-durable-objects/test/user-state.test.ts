// Step 11: the UserState Durable Object, the draft tools and the per-user rate limit.
import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { seedCompany } from "../scripts/seed";
import { withDb } from "../src/db";
import { DRAFT_TTL_MS, type Draft, type UserState } from "../src/user-state";
import { userStateFor, userStateName, WRITE_LIMIT, WRITE_WINDOW_MS } from "../src/user-state-client";
import { callTool, rpc } from "./mcp-client";
import { signUp, type SignedIn } from "./oauth";

const { DATABASE_URL, OWNER_DATABASE_URL } = env as unknown as { DATABASE_URL: string; OWNER_DATABASE_URL: string };

const orderCount = (orgId: string) =>
  withDb(DATABASE_URL, async (db) => Number((await db.query<{ n: string }>("SELECT count(*) n FROM sales.orders WHERE org_id = $1", [orgId])).rows[0].n));

/** The raw object (stub) for a name, for the alarm and storage checks. */
const objectFor = (name: string) => exports.UserState.getByName(name);

let rep: SignedIn; // a company with the sample customers and products
let other: SignedIn; // a second user in a different company

beforeAll(async () => {
  rep = await signUp("DraftRep");
  other = await signUp("DraftOther");
  const client = new Client({ connectionString: OWNER_DATABASE_URL });
  client.on("error", () => {});
  await client.connect();
  try {
    await seedCompany(client, rep.orgId);
  } finally {
    await client.end();
  }
});

describe("UserState naming", () => {
  it("names the object from the verified company and user: org:<orgId>:user:<userId>", () => {
    expect(userStateName({ orgId: "orgA", userId: "u1" })).toBe("org:orgA:user:u1");
  });

  it("never shares an object between the same user ID in two companies", async () => {
    const inA = userStateFor({ orgId: "orgA", userId: "same-user" });
    const inB = userStateFor({ orgId: "orgB", userId: "same-user" });
    await inA.addToDraft({ product: "Sugar 5kg", quantity: 3 }, "Company A customer");
    expect(await inB.getDraft()).toBeNull(); // B's object is a different object
    expect((await inA.getDraft())?.items).toEqual([{ product: "Sugar 5kg", quantity: 3 }]);
  });
});

describe("draft order tools", () => {
  it("builds a draft over several calls, then submit_draft saves it to Neon and clears it", async () => {
    const before = await orderCount(rep.orgId);
    expect((await callTool("add_to_draft", { product: "Cooking Oil 3L", quantity: 2, customer: "Ali Traders" }, rep.token)).isError).toBeFalsy();
    expect((await callTool("add_to_draft", { product: "Sugar 5kg", quantity: 1 }, rep.token)).isError).toBeFalsy();
    await callTool("add_to_draft", { product: "cooking oil 3l", quantity: 1 }, rep.token); // same product: adds up

    const viewed = await callTool("view_draft", {}, rep.token);
    expect(viewed.structuredContent).toMatchObject({
      customer: "Ali Traders",
      items: [{ product: "Cooking Oil 3L", quantity: 3 }, { product: "Sugar 5kg", quantity: 1 }],
    });

    const submitted = await callTool("submit_draft", { orderDate: "2026-12-20" }, rep.token);
    expect(submitted.isError).toBeFalsy();
    expect(submitted.structuredContent).toMatchObject({ customer: "Ali Traders", order_date: "2026-12-20" });
    expect(await orderCount(rep.orgId)).toBe(before + 1);
    expect((await callTool("view_draft", {}, rep.token)).structuredContent.items).toEqual([]);
  });

  it("keeps the draft when the order can't be saved, so the user can fix it", async () => {
    await callTool("clear_draft", {}, rep.token);
    await callTool("add_to_draft", { product: "Unicorn Milk", quantity: 1, customer: "Ali Traders" }, rep.token);
    const before = await orderCount(rep.orgId);
    const r = await callTool("submit_draft", {}, rep.token);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/No product named "Unicorn Milk".*draft was kept/s);
    expect(await orderCount(rep.orgId)).toBe(before);
    expect((await callTool("view_draft", {}, rep.token)).structuredContent.items).toHaveLength(1);
  });

  it("asks for a customer before submitting a draft without one", async () => {
    await callTool("clear_draft", {}, other.token);
    await callTool("add_to_draft", { product: "Sugar 5kg", quantity: 1 }, other.token);
    const r = await callTool("submit_draft", {}, other.token);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/no customer/);
  });

  it("shows each user only their own draft", async () => {
    await callTool("clear_draft", {}, other.token);
    await callTool("add_to_draft", { product: "Rice 10kg", quantity: 4, customer: "Ali Traders" }, rep.token);
    const theirs = await callTool("view_draft", {}, other.token);
    expect(JSON.stringify(theirs)).not.toContain("Rice 10kg");
  });

  it("sets the right annotations on the draft tools", async () => {
    const { result } = (await rpc("tools/list", {}, rep.token)).message;
    const byName = Object.fromEntries(result.tools.map((t: { name: string; annotations: object }) => [t.name, t.annotations]));
    expect(byName.view_draft).toMatchObject({ readOnlyHint: true });
    expect(byName.add_to_draft).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(byName.clear_draft).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
    expect(byName.submit_draft).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
  });
});

describe("per-user rate limit", () => {
  it(`allows exactly ${WRITE_LIMIT} of 30 truly simultaneous write calls`, async () => {
    const state = userStateFor({ orgId: "orgRate", userId: "burst" });
    const decisions = await Promise.all(Array.from({ length: 30 }, () => state.hitRateLimit(WRITE_LIMIT, WRITE_WINDOW_MS)));
    expect(decisions.filter((d) => d.allowed)).toHaveLength(WRITE_LIMIT);
    const refused = decisions.find((d) => !d.allowed)!;
    expect(refused.retryAfterSeconds).toBeGreaterThan(0);
    expect(refused.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it("refuses the write tool call after the limit with a clear, recoverable error, and counts no reads", async () => {
    const user = await signUp("RateUser");
    for (let i = 0; i < WRITE_LIMIT; i++) {
      expect((await callTool("add_to_draft", { product: "Sugar 5kg", quantity: 1 }, user.token)).isError).toBeFalsy();
    }
    expect((await callTool("view_draft", {}, user.token)).isError).toBeFalsy(); // reads are never limited
    const refused = await callTool("add_to_draft", { product: "Sugar 5kg", quantity: 1 }, user.token);
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toMatch(/Rate limit reached.*Try again in \d+ second/s);
    // Other write tools share the same limit (create_order is wrapped too).
    const order = await callTool("create_order", { customer: "x", items: [{ product: "y", quantity: 1 }] }, user.token);
    expect(order.content[0].text).toMatch(/Rate limit reached/);
    // Another user is unaffected.
    expect((await callTool("add_to_draft", { product: "Sugar 5kg", quantity: 1 }, other.token)).isError).toBeFalsy();
  });

  it("puts every write tool behind the limit and no read-only tool", async () => {
    const user = await signUp("RateCover");
    const state = userStateFor({ orgId: user.orgId, userId: user.userId });
    // Use up the limit directly, then every non-read-only tool must refuse.
    for (let i = 0; i < WRITE_LIMIT; i++) await state.hitRateLimit(WRITE_LIMIT, WRITE_WINDOW_MS);
    const { result } = (await rpc("tools/list", {}, user.token)).message;
    const writes = result.tools.filter((t: { annotations?: { readOnlyHint?: boolean } }) => t.annotations?.readOnlyHint !== true);
    expect(writes.length).toBeGreaterThanOrEqual(9);
    for (const t of writes) {
      const r = await callTool(t.name, {}, user.token);
      expect(r.content[0].text, t.name).toMatch(/Rate limit reached|Input validation|invalid/i);
    }
  });
});

describe("draft clean-up alarm", () => {
  it("clears a draft untouched for 24 hours and leaves no storage behind", async () => {
    const name = "org:orgAlarm:user:stale";
    await userStateFor({ orgId: "orgAlarm", userId: "stale" }).addToDraft({ product: "Sugar 5kg", quantity: 1 }, "Ali Traders");
    // Pretend the draft was last changed 25 hours ago.
    await runInDurableObject(objectFor(name), async (_obj: UserState, state: DurableObjectState) => {
      const draft = (await state.storage.get<Draft>("draft"))!;
      await state.storage.put("draft", { ...draft, updatedAt: Date.now() - DRAFT_TTL_MS - 3_600_000 });
    });
    expect(await runDurableObjectAlarm(objectFor(name))).toBe(true);
    await runInDurableObject(objectFor(name), async (_obj: UserState, state: DurableObjectState) => {
      expect(await state.storage.get("draft")).toBeUndefined();
      expect(await state.storage.getAlarm()).toBeNull();
    });
  });

  it("keeps a draft changed recently and moves the alarm to 24 hours after that change", async () => {
    const name = "org:orgAlarm:user:fresh";
    const { draft } = (await userStateFor({ orgId: "orgAlarm", userId: "fresh" }).addToDraft({ product: "Sugar 5kg", quantity: 1 })) as { draft: Draft };
    expect(await runDurableObjectAlarm(objectFor(name))).toBe(true); // runs the alarm early
    await runInDurableObject(objectFor(name), async (_obj: UserState, state: DurableObjectState) => {
      expect(await state.storage.get("draft")).toBeDefined();
      expect(await state.storage.getAlarm()).toBe(draft.updatedAt + DRAFT_TTL_MS);
    });
  });
});
