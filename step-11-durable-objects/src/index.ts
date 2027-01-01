import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from "@better-auth/oauth-provider";
import { AUTH_BASE_PATH, MCP_RESOURCE, auth } from "./auth";
import { resolveTenant, type TenantContext } from "./tenant";
import { acceptInvitationPage, consentPage, loginPage, selectCompanyPage } from "./pages";
import { tenantRunner } from "./tenant-router";
import { INVITATION_PATH, registerCompanyTools } from "./company-tools";
import { registerCreateOrderTool } from "./create-order-tool";
import { embedderFor } from "./embed";
import { registerOrderFormTool } from "./order-form-tool";
import { registerPlaybookTool } from "./playbook";
import { registerOrderTools } from "./order-tools";
import { registerPolicyTools } from "./policy-tools";
import { registerSalesTools } from "./sales-tools";
import { registerAdminTools, type CompanyMember } from "./tools";
import { skillsFor } from "./skills";
import { registerWidgets } from "./widgets";
import { registerDraftTools } from "./draft-tools";
import { limitWriteTools, userStateFor } from "./user-state-client";

// The Durable Object class must be exported from the Worker's main module (see cloudflare.config.ts exports).
export { UserState } from "./user-state";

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

  // runDb: given a tool's database work, the tenant router opens a connection to THIS company's
  // database (shared or dedicated, through Hyperdrive), runs the work as this company inside one
  // transaction (forTenant, so row-level security applies), and closes it. Tools never see which.
  const runDb = tenantRunner(tenant, env);
  // extensions: the Skills over MCP extension, serving the skills this caller may see (src/skills.ts).
  const server = new McpServer({ name: "learn-mcp-step-11", version: "0.11.0" }, { extensions: [skillsFor(tenant, runDb)] });
  // This user's own UserState object (org:<orgId>:user:<userId>), from the verified tenant only.
  const state = () => userStateFor(tenant);
  // Before any tool is registered: every write tool now checks the per-user rate limit first.
  limitWriteTools(server, state);
  registerWidgets(server); // the ui:// widget pages (MCP Apps), shown with tool results
  registerAdminTools(server, tenant, loadMembers);
  registerSalesTools(server, tenant, runDb);
  registerOrderTools(server, tenant, runDb); // list_orders, get_sales_summary
  registerOrderFormTool(server, tenant, runDb); // open_order_form (the order-entry widget)
  registerCreateOrderTool(server, tenant, runDb); // create_order
  registerDraftTools(server, tenant, runDb, state); // add_to_draft, view_draft, clear_draft, submit_draft
  registerPlaybookTool(server, tenant, runDb); // update_company_playbook (admins only; feeds the company-playbook skill)
  // search_sales_policy, find_products: search by meaning with bge-m3 (the test embedder in tests)
  registerPolicyTools(server, tenant, runDb, embedderFor(env as { AI?: Ai; EMBEDDER?: string }));
  // list_my_companies, get/update_company_settings, invite_member, remove_member
  registerCompanyTools(server, tenant, { authDb: env.AUTH_DB, cache: env.SETTINGS_CACHE, runDb, baseUrl: env.BETTER_AUTH_URL });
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
    if (request.method === "GET" && pathname === "/select-company") return selectCompanyPage();
    if (request.method === "GET" && pathname === INVITATION_PATH) return acceptInvitationPage();
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
