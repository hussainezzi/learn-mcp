import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { callTool, rpc } from "./mcp-client";
import { signUp } from "./oauth";

describe("sign-in and discovery", () => {
  it("answers a request with no token with 401 and a pointer to the resource metadata", async () => {
    const { status, headers } = await rpc("tools/list", {}, null);
    expect(status).toBe(401);
    expect(headers.get("www-authenticate")).toContain(
      'resource_metadata="https://example.com/.well-known/oauth-protected-resource/mcp"',
    );
  });

  it("publishes protected-resource metadata that names this server and its auth server", async () => {
    const res = await exports.default.fetch("https://example.com/.well-known/oauth-protected-resource/mcp");
    const body = (await res.json()) as { resource: string; authorization_servers: string[] };
    expect(body.resource).toBe("https://example.com/mcp");
    expect(body.authorization_servers).toEqual(["https://example.com/api/auth"]);
  });

  it("advertises Client ID Metadata Documents in the authorization-server metadata", async () => {
    const res = await exports.default.fetch("https://example.com/.well-known/oauth-authorization-server/api/auth");
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.client_id_metadata_document_supported).toBe(true);
    expect(body.code_challenge_methods_supported).toContain("S256");
  });

  it("rejects a token whose signature was tampered with", async () => {
    const { token } = await signUp("Tamper");
    const { status } = await rpc("tools/list", {}, `${token.slice(0, -4)}AAAA`);
    expect(status).toBe(401);
  });

  it("gives a new user a personal company with them as its admin, and puts it in the token", async () => {
    const user = await signUp("Founder");
    expect(user.orgId).toBeTruthy();
    const row = await env.AUTH_DB.prepare(`SELECT "role" FROM "member" WHERE "organizationId" = ? AND "userId" = ?`)
      .bind(user.orgId, user.userId)
      .first<{ role: string }>();
    expect(row?.role).toBe("admin");
  });
});

describe("roles", () => {
  it("lets an admin list the company's members", async () => {
    const admin = await signUp("Admin");
    const result = await callTool("list_company_members", {}, admin.token);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent.members).toEqual([expect.objectContaining({ userId: admin.userId, role: "admin" })]);
  });

  it("refuses the admin tool to a member with a 403-style error, checked on every request", async () => {
    const user = await signUp("Demoted");
    // Demote the user in the database: the token is unchanged, but the role is read per request.
    await env.AUTH_DB.prepare(`UPDATE "member" SET "role" = 'member' WHERE "organizationId" = ? AND "userId" = ?`)
      .bind(user.orgId, user.userId)
      .run();
    const result = await callTool("list_company_members", {}, user.token);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Forbidden (403)");
  });

  it("refuses every call once the user is removed from the company", async () => {
    const user = await signUp("Removed");
    await env.AUTH_DB.prepare(`DELETE FROM "member" WHERE "organizationId" = ? AND "userId" = ?`).bind(user.orgId, user.userId).run();
    const { status } = await rpc("tools/list", {}, user.token);
    expect(status).toBe(403);
  });
});
