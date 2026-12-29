// The tenant router: the ONE place that turns a tenant context into a database connection.
// Tools receive only the DbRunner it returns, so no tool knows (or can choose) which database or
// tier it is using.
import { forTenant, withDb } from "./db";
import type { DbRunner } from "./sales-tools";
import type { TenantContext } from "./tenant";

/** Only Hyperdrive bindings may be named in the tenants table: HYPERDRIVE, or HYPERDRIVE_<NAME>. */
const BINDING_NAME = /^HYPERDRIVE(_[A-Z0-9]+)?$/;

/**
 * Returns the DbRunner for this request's company.
 * - Shared tier: the shared Hyperdrive config (HYPERDRIVE) to the shared Neon database.
 * - Dedicated tier: the company's own Hyperdrive config (e.g. HYPERDRIVE_ENTERPRISE) to its own Neon database.
 * Either way, every query runs inside forTenant: one transaction with the company set, so the same
 * row-level security guards a dedicated database too (it has the same migrations).
 * Throws if the binding is missing, so a misconfigured company fails closed instead of falling
 * back to the shared database.
 */
export function tenantRunner(ctx: TenantContext, env: object): DbRunner {
  if (!BINDING_NAME.test(ctx.databaseBinding)) throw new Error(`Not a database binding: ${ctx.databaseBinding}`);
  const hyperdrive = (env as Record<string, unknown>)[ctx.databaseBinding] as Hyperdrive | undefined;
  if (!hyperdrive?.connectionString) {
    throw new Error(`The database for this company (${ctx.databaseBinding}) is not configured on this server`);
  }
  return (fn) => withDb(hyperdrive.connectionString, (db) => forTenant(db, ctx.orgId, fn));
}
