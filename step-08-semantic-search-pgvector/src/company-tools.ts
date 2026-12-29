// The company tools: which companies you belong to, the company's settings, and its members.
// Every tool works on the company in the tenant context only; none takes a company or user ID.
// Admin-only tools check the role read from the database on THIS request (src/tenant.ts).
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { auth } from "./auth";
import { readSettings, settingsShape, writeSettings } from "./company-settings";
import { type DbRunner, dbFailure } from "./sales-tools";
import type { TenantContext } from "./tenant";
import { fail, ok } from "./tools";

/** Where an invitee accepts (src/pages.ts): this server's own signed-in page. */
export const INVITATION_PATH = "/invitations/accept";
const INVITATION_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CompanyToolDeps {
  authDb: D1Database;        // companies, members and invitations (Better Auth's D1)
  cache: KVNamespace;        // the settings cache
  runDb: DbRunner;           // this company's sales database, from the tenant router
  baseUrl: string;           // this server's public URL, for invitation links
}

/** The 403-style refusal every admin-only tool gives a member. */
export const forbidden = (what: string) =>
  fail(`Forbidden (403): only company admins can ${what}. You are signed in as a member. Ask an admin of your company.`);

export function registerCompanyTools(server: McpServer, ctx: TenantContext, deps: CompanyToolDeps): void {
  registerListMyCompanies(server, ctx, deps);
  registerSettingsTools(server, ctx, deps);
  registerMemberTools(server, ctx, deps);
}

function registerListMyCompanies(server: McpServer, ctx: TenantContext, { authDb }: CompanyToolDeps): void {
  server.registerTool(
    "list_my_companies",
    {
      title: "List my companies",
      description:
        "List every company the signed-in user belongs to, with their role in each, and which one this connection works in. " +
        "A connection works in ONE company for its whole life: to work in another, the user must disconnect and reconnect Stockroom and pick that company. No tool switches companies.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const { results } = await authDb
        .prepare(`SELECT o."id" AS id, o."name" AS name, m."role" AS role FROM "member" m JOIN "organization" o ON o."id" = m."organizationId"
                   WHERE m."userId" = ? ORDER BY m."createdAt"`)
        .bind(ctx.userId)
        .all<{ id: string; name: string; role: string }>();
      const companies = results.map((c) => ({ name: c.name, role: c.role, current: c.id === ctx.orgId }));
      const current = companies.find((c) => c.current)?.name ?? "your company";
      const hint = companies.length > 1 ? " To work in another one, reconnect Stockroom and choose it on the company page." : "";
      return ok(`This connection works in ${current}. You belong to ${companies.length} company(ies).${hint}`, { companies });
    },
  );
}

function registerSettingsTools(server: McpServer, ctx: TenantContext, { cache, runDb }: CompanyToolDeps): void {
  server.registerTool(
    "get_company_settings",
    {
      title: "Get company settings",
      description: "The signed-in company's settings: its currency, the month its financial year starts, and the amount at which an order counts as large.",
      inputSchema: z.object({}),
      outputSchema: settingsShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const settings = await readSettings(ctx, runDb, cache);
        return ok(`Currency ${settings.currency}, financial year starts in month ${settings.fiscalYearStart}, large orders from ${settings.salesThreshold}.`, settings);
      } catch (err) {
        return dbFailure(err);
      }
    },
  );

  server.registerTool(
    "update_company_settings",
    {
      title: "Change company settings (admins only)",
      description:
        "Change one or more of the company's settings. Only company admins may do this; members get a permission error. Give only the settings to change.",
      inputSchema: settingsShape.partial().refine((s) => Object.keys(s).length > 0, "Give at least one setting to change."),
      outputSchema: settingsShape,
      // Overwrites the old values (destructive), and repeating the same change changes nothing more (idempotent).
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (changes) => {
      if (ctx.role !== "admin") return forbidden("change the company's settings");
      try {
        const settings = await writeSettings(ctx, runDb, cache, changes);
        return ok("Settings saved.", settings);
      } catch (err) {
        return dbFailure(err);
      }
    },
  );
}

function registerMemberTools(server: McpServer, ctx: TenantContext, { authDb, baseUrl }: CompanyToolDeps): void {
  const email = z.email().transform((e) => e.toLowerCase()).describe("The person's email address");

  server.registerTool(
    "invite_member",
    {
      title: "Invite someone to the company (admins only)",
      description:
        "Invite a person, by email, to join the company. Returns a link to give them: they open it, sign in with that email, and accept. " +
        "The server sends no email, so the admin must pass the link on. Only company admins may invite.",
      inputSchema: z.object({ email, role: z.enum(["member", "admin"]).default("member").describe("Their role once they join") }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ email, role }) => {
      if (ctx.role !== "admin") return forbidden("invite people");
      const existing = await authDb
        .prepare(`SELECT 1 FROM "member" m JOIN "user" u ON u."id" = m."userId" WHERE m."organizationId" = ? AND lower(u."email") = ?`)
        .bind(ctx.orgId, email)
        .first();
      if (existing) return fail(`${email} is already a member of this company.`);

      // Through Better Auth's own database adapter, so the row is exactly what its accept endpoint expects.
      const adapter = (await auth.$context).adapter;
      const invitation = await adapter.create<Record<string, unknown>, { id: string }>({
        model: "invitation",
        data: {
          organizationId: ctx.orgId, email, role, status: "pending", inviterId: ctx.userId,
          expiresAt: new Date(Date.now() + INVITATION_DAYS * DAY_MS), createdAt: new Date(),
        },
      });
      const link = `${baseUrl}${INVITATION_PATH}?id=${encodeURIComponent(invitation.id)}`;
      return ok(`Invitation created for ${email} as ${role}. Give them this link (valid ${INVITATION_DAYS} days): ${link}`, { email, role, link });
    },
  );

  server.registerTool(
    "remove_member",
    {
      title: "Remove someone from the company (admins only)",
      description:
        "Remove a person, by email, from the company. They lose access on their very next request. The last admin can't be removed. Only company admins may remove people.",
      inputSchema: z.object({ email }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ email }) => {
      if (ctx.role !== "admin") return forbidden("remove people");
      const target = await authDb
        .prepare(`SELECT m."userId" AS userId, m."role" AS role FROM "member" m JOIN "user" u ON u."id" = m."userId"
                   WHERE m."organizationId" = ? AND lower(u."email") = ?`)
        .bind(ctx.orgId, email)
        .first<{ userId: string; role: string }>();
      if (!target) return fail(`No member of this company has the email ${email}.`); // same answer whether they exist elsewhere or not

      if (target.role.includes("admin")) {
        const admins = await authDb
          .prepare(`SELECT count(*) AS n FROM "member" WHERE "organizationId" = ? AND "role" LIKE '%admin%'`)
          .bind(ctx.orgId)
          .first<{ n: number }>();
        if ((admins?.n ?? 0) <= 1) return fail("That is the company's last admin. Make someone else an admin first.");
      }
      const adapter = (await auth.$context).adapter;
      await adapter.deleteMany({
        model: "member",
        where: [{ field: "organizationId", value: ctx.orgId }, { field: "userId", value: target.userId }],
      });
      return ok(`${email} has been removed from the company and loses access on their next request.`, { email, removed: true });
    },
  );
}
