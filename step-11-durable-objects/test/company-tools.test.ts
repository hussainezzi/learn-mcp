// The company tools: settings (Neon + KV cache), invitations, removal, and the company picker.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { tenantKey } from "../src/tenant";
import { callTool, rpc } from "./mcp-client";
import { browserCall, browserSession, signIn, signUp, type SignedIn } from "./oauth";

const { SETTINGS_CACHE } = env as unknown as { SETTINGS_CACHE: KVNamespace };

/** Turns an admin into a plain member of their own company (the token is unchanged). */
const demote = (u: SignedIn) =>
  env.AUTH_DB.prepare(`UPDATE "member" SET "role" = 'member' WHERE "organizationId" = ? AND "userId" = ?`).bind(u.orgId, u.userId).run();

/** Marks a user's email as verified, as an operator does while the server sends no email. */
const verifyEmail = (email: string) => env.AUTH_DB.prepare(`UPDATE "user" SET "emailVerified" = 1 WHERE "email" = ?`).bind(email).run();

/** Has `admin` invite `invitee`, then has the invitee accept on the invitation page. Returns the link. */
async function inviteAndAccept(admin: SignedIn, invitee: SignedIn): Promise<string> {
  const invited = await callTool("invite_member", { email: invitee.email }, admin.token);
  expect(invited.isError).toBeFalsy();
  const link = new URL(invited.structuredContent.link);
  await verifyEmail(invitee.email);
  const cookie = await browserSession(invitee.email);
  const accepted = await browserCall("/api/auth/organization/accept-invitation", cookie, { invitationId: link.searchParams.get("id") });
  expect(accepted.status).toBe(200);
  return link.href;
}

describe("company settings", () => {
  let a: SignedIn;
  let b: SignedIn;
  beforeAll(async () => {
    a = await signUp("SettingsA");
    b = await signUp("SettingsB");
  });

  it("start at the defaults, and are cached in KV under the company's key", async () => {
    const { structuredContent } = await callTool("get_company_settings", {}, a.token);
    expect(structuredContent).toEqual({ currency: "PKR", fiscalYearStart: 7, salesThreshold: 100000 });
    expect(await SETTINGS_CACHE.get(tenantKey(a, "settings"), "json")).toEqual(structuredContent);
  });

  it("an admin's change is saved, clears the cache, and the next read shows it", async () => {
    await callTool("get_company_settings", {}, a.token); // warm the cache
    const saved = await callTool("update_company_settings", { currency: "USD", salesThreshold: 2500 }, a.token);
    expect(saved.isError).toBeFalsy();
    expect(saved.structuredContent).toEqual({ currency: "USD", fiscalYearStart: 7, salesThreshold: 2500 });
    expect(await SETTINGS_CACHE.get(tenantKey(a, "settings"))).toBeNull(); // cleared on update
    expect((await callTool("get_company_settings", {}, a.token)).structuredContent.currency).toBe("USD");
  });

  it("one company's change never shows in another's settings", async () => {
    await callTool("update_company_settings", { currency: "EUR" }, a.token);
    expect((await callTool("get_company_settings", {}, b.token)).structuredContent.currency).toBe("PKR");
  });

  it("refuses a member with a 403-style error, and rejects nonsense values", async () => {
    const m = await signUp("SettingsMember");
    await demote(m);
    const refused = await callTool("update_company_settings", { currency: "GBP" }, m.token);
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain("Forbidden (403)");
    for (const bad of [{ currency: "rupees" }, { fiscalYearStart: 13 }, { salesThreshold: -1 }, {}]) {
      const r = await callTool("update_company_settings", bad, a.token);
      expect(r.isError || r.rpcError, JSON.stringify(bad)).toBeTruthy();
    }
  });
});

describe("members: invite, accept, switch, remove", () => {
  let admin: SignedIn;  // admin of company A
  let guest: SignedIn;  // has their own company; invited into A
  beforeAll(async () => {
    admin = await signUp("TeamAdmin");
    guest = await signUp("TeamGuest");
  });

  it("refuses invite_member and remove_member to a member", async () => {
    const m = await signUp("TeamPlainMember");
    await demote(m);
    for (const [tool, args] of [["invite_member", { email: "x@example.com" }], ["remove_member", { email: admin.email }]] as const) {
      const r = await callTool(tool, args, m.token);
      expect(r.content[0].text, tool).toContain("Forbidden (403)");
    }
  });

  it("won't accept an invitation for an unverified email, or for someone else's email", async () => {
    const invited = await callTool("invite_member", { email: guest.email }, admin.token);
    const id = new URL(invited.structuredContent.link).searchParams.get("id");
    const unverified = await browserCall("/api/auth/organization/accept-invitation", await browserSession(guest.email), { invitationId: id });
    expect(unverified.status).toBe(403);
    const stranger = await signUp("TeamStranger");
    await verifyEmail(stranger.email);
    const wrongPerson = await browserCall("/api/auth/organization/accept-invitation", await browserSession(stranger.email), { invitationId: id });
    expect(wrongPerson.status).toBe(403);
  });

  it("an accepted invitation puts the guest in two companies; they pick each in turn when they connect", async () => {
    await inviteAndAccept(admin, guest);
    const inA = await signIn(guest.email, admin.orgId);
    expect(inA.orgId).toBe(admin.orgId);
    const inOwn = await signIn(guest.email, guest.orgId);
    expect(inOwn.orgId).toBe(guest.orgId);
    const listed = await callTool("list_my_companies", {}, inA.token);
    expect(listed.structuredContent.companies).toHaveLength(2);
    expect(listed.structuredContent.companies.filter((c: { current: boolean }) => c.current)).toHaveLength(1);
    expect(listed.content[0].text).toMatch(/reconnect/i);
  });

  it("can't pick a company the user doesn't belong to on the company picker", async () => {
    const outsider = await signUp("TeamOutsider");
    await expect(signIn(guest.email, outsider.orgId)).rejects.toThrow();
  });

  it("a removed member loses access on their next call; the last admin can't be removed", async () => {
    const inA = await signIn(guest.email, admin.orgId);
    expect((await rpc("tools/list", {}, inA.token)).status).toBe(200);
    const removed = await callTool("remove_member", { email: guest.email }, admin.token);
    expect(removed.isError).toBeFalsy();
    expect((await rpc("tools/list", {}, inA.token)).status).toBe(403);
    const last = await callTool("remove_member", { email: admin.email }, admin.token);
    expect(last.content[0].text).toMatch(/last admin/);
  });

  it("can't remove someone from another company: 'no member' just like an unknown email", async () => {
    const other = await signUp("TeamOther");
    const theirs = await callTool("remove_member", { email: other.email }, admin.token);
    expect(theirs.content[0].text).toBe(`No member of this company has the email ${other.email}.`);
    expect((await rpc("tools/list", {}, other.token)).status).toBe(200); // still in their own company
  });
});
