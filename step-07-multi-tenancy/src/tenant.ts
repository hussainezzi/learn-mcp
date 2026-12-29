// The tenant context: who is calling and for which company, resolved once per request and passed
// to every tool, resource and prompt handler. No handler ever takes a company or user ID as input.

export type Role = "admin" | "member";

/** Where a company's sales data lives: the shared database (row-level security) or its own. */
export type Tier = "shared" | "dedicated";

/** Who is calling, for which company, with what rights, resolved from the verified token and the database. */
export interface TenantContext {
  orgId: string;
  userId: string;
  role: Role;
  tier: Tier;
  /** The Hyperdrive binding that reaches this company's database: HYPERDRIVE for the shared tier. */
  databaseBinding: string;
}

/**
 * Turns verified access-token claims into a TenantContext, or null if the call must be refused.
 * - The company comes from `org_id` and the user from `sub`, both inside the signed token. A token
 *   speaks for one company for its whole life; to work in another, the user reconnects and picks it.
 * - Membership and role are read from the member table on EVERY request, so a removed member loses
 *   access on their next call, and a demoted admin loses admin rights on their next call, even though
 *   their token is still valid.
 * - The tier is read from the tenants table; a company with no row there is on the shared tier.
 */
export async function resolveTenant(db: D1Database, claims: Record<string, unknown>): Promise<TenantContext | null> {
  const userId = typeof claims.sub === "string" ? claims.sub : null;
  const orgId = typeof claims.org_id === "string" ? claims.org_id : null;
  if (!userId || !orgId) return null;

  const row = await db
    .prepare(`SELECT "role" FROM "member" WHERE "organizationId" = ? AND "userId" = ?`)
    .bind(orgId, userId)
    .first<{ role: string }>();
  if (!row) return null; // not (or no longer) a member of the company in the token

  // A member may hold several roles ("admin,member"); admin wins.
  const role: Role = row.role.split(",").map((r) => r.trim()).includes("admin") ? "admin" : "member";
  return { orgId, userId, role, ...(await placementOf(db, orgId)) };
}

/** The shared tier's Hyperdrive binding. */
export const SHARED_BINDING = "HYPERDRIVE";

/** Where the company's data lives, from the tenants table (migration 0002). No row: the shared tier. */
async function placementOf(db: D1Database, orgId: string): Promise<{ tier: Tier; databaseBinding: string }> {
  const row = await db
    .prepare(`SELECT "tier", "database_binding" FROM "tenants" WHERE "org_id" = ?`)
    .bind(orgId)
    .first<{ tier: Tier; database_binding: string | null }>();
  if (row?.tier === "dedicated" && row.database_binding) return { tier: "dedicated", databaseBinding: row.database_binding };
  return { tier: "shared", databaseBinding: SHARED_BINDING };
}

// ---- Tenant-scoped names, for the storage and background work later steps add ----

/** Characters allowed in one part of a key: anything else could forge a separator. */
const SAFE_PART = /^[A-Za-z0-9_.-]+$/;

/**
 * A Workers KV key that starts with the company: tenantKey(ctx, "settings") is "org:<orgId>:settings".
 * Two companies can never share an entry, and a part containing ":" is refused, so one company
 * can't craft a key that lands inside another company's prefix.
 */
export function tenantKey(ctx: Pick<TenantContext, "orgId">, ...parts: string[]): string {
  if (parts.length === 0) throw new Error("tenantKey needs at least one part after the company");
  for (const part of [ctx.orgId, ...parts]) {
    if (!SAFE_PART.test(part)) throw new Error(`Unsafe key part: ${JSON.stringify(part)}`);
  }
  return ["org", ctx.orgId, ...parts].join(":");
}

/** A Durable Object name for the company (and optionally a sub-object), so each company gets its own instance. */
export function tenantObjectName(ctx: Pick<TenantContext, "orgId">, ...parts: string[]): string {
  return parts.length === 0 ? `org:${ctx.orgId}` : tenantKey(ctx, ...parts);
}

/**
 * Carried with every queue message, Workflow run, task and event, so background work knows which
 * company and person it is for. The handler re-checks membership before acting on it.
 */
export interface TenantEnvelope {
  orgId: string;
  userId: string;
  requestId: string;
}

/** Wraps a payload in the caller's envelope, with a fresh request ID for tracing. */
export function envelope<T>(ctx: Pick<TenantContext, "orgId" | "userId">, payload: T): TenantEnvelope & { payload: T } {
  return { orgId: ctx.orgId, userId: ctx.userId, requestId: crypto.randomUUID(), payload };
}
