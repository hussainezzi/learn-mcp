import { env } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { fetchClientMetadataResource } from "./cimd-fetch";

/** The MCP endpoint is the protected resource: every access token is audience-bound to this URL. */
export const MCP_RESOURCE = `${env.BETTER_AUTH_URL}/mcp`;
/** Where Better Auth's own routes live (sign-in, OAuth endpoints, JWKS). */
export const AUTH_BASE_PATH = "/api/auth";

const MIN_PASSWORD = 10;

/** The companies a user belongs to, oldest membership first. */
async function membershipsOf(userId: string): Promise<string[]> {
  const { results } = await env.AUTH_DB.prepare(`SELECT "organizationId" FROM "member" WHERE "userId" = ? ORDER BY "createdAt"`)
    .bind(userId)
    .all<{ organizationId: string }>();
  return results.map((r) => r.organizationId);
}

/**
 * The company a user's session is working in: the active one (chosen on the company picker) if the
 * user is still a member of it, else their first membership.
 */
async function companyFor(userId: string, activeOrganizationId?: string | null): Promise<string | undefined> {
  if (activeOrganizationId && (await membershipsOf(userId)).includes(activeOrganizationId)) return activeOrganizationId;
  const row = await env.AUTH_DB.prepare(
    `SELECT "organizationId" FROM "member" WHERE "userId" = ? ORDER BY "createdAt" LIMIT 1`,
  )
    .bind(userId)
    .first<{ organizationId: string }>();
  return row?.organizationId;
}

export const auth = betterAuth({
  // The D1 binding is detected automatically. D1 holds auth data only; notes stay in KV.
  database: env.AUTH_DB,
  baseURL: env.BETTER_AUTH_URL,
  basePath: AUTH_BASE_PATH,
  // Signs sessions and the OAuth query; set with `cf secrets put BETTER_AUTH_SECRET`.
  secret: env.BETTER_AUTH_SECRET,
  // Only this Worker's own pages may post sign-in forms.
  trustedOrigins: [env.BETTER_AUTH_URL],
  emailAndPassword: { enabled: true, minPasswordLength: MIN_PASSWORD },

  databaseHooks: {
    user: {
      create: {
        // Every user belongs to a company: the first sign-up gets a personal one, as its admin.
        after: async (user) => {
          await auth.api.createOrganization({
            body: { name: `${user.name}'s company`, slug: `personal-${user.id.toLowerCase()}`, userId: user.id },
          });
        },
      },
    },
    session: {
      create: {
        // Start each session in the user's company, so the token can carry it.
        before: async (session) => ({
          data: { ...session, activeOrganizationId: await companyFor(session.userId) },
        }),
      },
    },
  },

  plugins: [
    // Companies (tenants), members and roles. The creator of a company is its admin.
    // An invitation may be accepted only by a signed-in user whose VERIFIED email matches it
    // (TENANCY.md: the server sends no email, so an operator verifies addresses for now).
    organization({ creatorRole: "admin", requireEmailVerificationOnInvitation: true }),
    // Signs access tokens as JWTs and publishes the public keys at /api/auth/jwks.
    jwt(),
    // The OAuth 2.1 authorization server for MCP. Tokens are bound to MCP_RESOURCE.
    mcp({
      resource: MCP_RESOURCE,
      loginPage: "/login",
      consentPage: "/consent",
      // Old clients may still register with Dynamic Client Registration (the spec's fallback);
      // Claude and ChatGPT use Client ID Metadata Documents through cimd() below.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      // The company is chosen at sign-in and recorded with the consent. A user in more than one
      // company is sent to the company picker first. Coming back from it (isContinuation), the
      // picker must have set an active company the user really belongs to; otherwise, show it again.
      // On a first visit we ALWAYS show it to a multi-company user, so reconnecting is how they switch.
      postLogin: {
        page: "/select-company",
        shouldRedirect: async ({ user, session, isContinuation }) => {
          const companies = await membershipsOf(user.id);
          if (companies.length <= 1) return false;
          if (!isContinuation) return true;
          const active = (session as { activeOrganizationId?: string | null }).activeOrganizationId;
          return !active || !companies.includes(active);
        },
        consentReferenceId: ({ user, session }) =>
          companyFor(user.id, (session as { activeOrganizationId?: string | null }).activeOrganizationId),
      },
      // ...then written into every access token as org_id, so tools never take it as input.
      customAccessTokenClaims: ({ referenceId }) => (referenceId ? { org_id: referenceId } : {}),
    }),
    // Client ID Metadata Documents: the client_id is a URL to the app's own description.
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
  ],
});
