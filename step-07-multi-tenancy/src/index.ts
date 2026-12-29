import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from "@better-auth/oauth-provider";
import { AUTH_BASE_PATH, MCP_RESOURCE, auth } from "./auth";
import { resolveTenant, type TenantContext } from "./tenant";
import { consentPage, loginPage } from "./pages";
import { forTenant, withDb } from "./db";
import { registerCreateOrderTool } from "./create-order-tool";
import { registerOrderTools } from "./order-tools";
import { type DbRunner, registerSalesTools } from "./sales-tools";
import { registerAdminTools, type CompanyMember } from "./tools";

/** The members of one company, for the admin tool. */
async function loadMembers(orgId: string): Promise<CompanyMember[]> {
  const { results } = await env.AUTH_DB.prepare(
    `SELECT u."id" AS userId, u."name" AS name, u."email" AS email, m."role" AS role, m."createdAt" AS joinedAt
       FROM "member" m JOIN "user" u ON u."id" = m."userId"
      WHERE m."organizationId" = ? ORDER BY m."createdAt"`,
  )
    .bind(orgId)
    .all<{ userId: string; name: string; email: string; role: string; joinedAt: string | number }>();
  return results.map((r) => ({ ...r, joinedAt: new Date(r.joinedAt).toISOString() }));
}

/**
 * Built for every request: a new McpServer for this caller only. The tenant context comes from the
 * verified token (passed in as authInfo by the auth wrapper below), so every tool, resource and
 * prompt is already limited to this user's company.
 */
function buildServer(ctx: McpRequestContext): McpServer {
  const tenant = ctx.authInfo?.extra?.tenant as TenantContext | undefined;
  if (!tenant) throw new Error("MCP request reached the server without a tenant context");

  const server = new McpServer({ name: "learn-mcp-step-07", version: "0.7.0" });
  registerAdminTools(server, tenant, loadMembers);
  // The company comes from the verified token. Each tool call opens one Neon connection and closes it.
  // runDb: given a tool's database work, opens a connection through Hyperdrive, runs the work as this
  // company inside one transaction (forTenant, so row-level security applies), and closes it.
  const runDb: DbRunner = (fn) => withDb(env.HYPERDRIVE.connectionString, (db) => forTenant(db, tenant.orgId, fn));
  registerSalesTools(server, tenant, runDb);
  registerOrderTools(server, tenant, runDb); // list_orders, get_sales_summary
  registerCreateOrderTool(server, tenant, runDb); // create_order
  return server;
}

// Created once when the Worker starts. It holds no request data, only the open listen streams.
const mcpHandler = createMcpHandler(buildServer, { route: "/mcp", legacy: "reject" });

/**
 * The protected MCP endpoint. requireMcpAuth checks the bearer token's signature, issuer,
 * audience (it must be MCP_RESOURCE) and expiry. With no valid token it answers 401 with a
 * WWW-Authenticate header pointing at the protected-resource metadata, which starts sign-in.
 */
const protectedMcp = requireMcpAuth(
  auth,
  async (request, claims) => {
    const tenant = await resolveTenant(env.AUTH_DB, claims); // once per request: company, user, role, tier
    if (!tenant) {
      return Response.json(
        { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Forbidden: you are not a member of the company in this token. Reconnect to sign in again." } },
        { status: 403 },
      );
    }
    const clientId = typeof claims.azp === "string" ? claims.azp : String(claims.client_id ?? "unknown");
    const scopes = typeof claims.scope === "string" ? claims.scope.split(" ") : [];
    return mcpHandler.fetch(request, { authInfo: { token: "", clientId, scopes, extra: { tenant } } });
  },
  { resource: MCP_RESOURCE },
);

export default {
  async fetch(request): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === "/mcp") return protectedMcp(request);
    if (pathname.startsWith(`${AUTH_BASE_PATH}/`)) return auth.handler(request);

    // Discovery documents at the origin root, where MCP clients look for them.
    if (pathname.startsWith("/.well-known/oauth-protected-resource")) {
      // mcp() answers this path itself, at the origin root.
      return auth.handler(request);
    }
    if (pathname.startsWith("/.well-known/oauth-authorization-server")) {
      return oauthProviderAuthServerMetadata(auth)(request);
    }
    if (pathname.startsWith("/.well-known/openid-configuration")) {
      return oauthProviderOpenIdConfigMetadata(auth)(request);
    }

    if (request.method === "GET" && pathname === "/login") return loginPage();
    if (request.method === "GET" && pathname === "/consent") return consentPage();
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
