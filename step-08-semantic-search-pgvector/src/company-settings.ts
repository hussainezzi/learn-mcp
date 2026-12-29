// Each company's settings: stored in Neon (sales.company_settings, forced row-level security) and
// cached in Workers KV under tenantKey(ctx, "settings") = "org:<orgId>:settings".
import { z } from "zod";
import type { DbRunner } from "./sales-tools";
import { type TenantContext, tenantKey } from "./tenant";

/** How long a cached copy may be served. An update clears it at once, so this only bounds drift. */
const CACHE_TTL_SECONDS = 300;

export const settingsShape = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/).describe("ISO 4217 currency code, e.g. PKR or USD"),
  fiscalYearStart: z.number().int().min(1).max(12).describe("The month the financial year starts, 1-12 (7 = July)"),
  salesThreshold: z.number().min(0).describe("An order at or above this amount counts as a large order"),
});
export type CompanySettings = z.infer<typeof settingsShape>;

/** What a company gets before it changes anything (the same as the table's column defaults). */
export const DEFAULT_SETTINGS: CompanySettings = { currency: "PKR", fiscalYearStart: 7, salesThreshold: 100000 };

const READ_SQL = `SELECT currency, fiscal_year_start, sales_threshold::float8 AS sales_threshold
                    FROM sales.company_settings WHERE org_id = $1`;

const UPSERT_SQL = `
  INSERT INTO sales.company_settings (org_id, currency, fiscal_year_start, sales_threshold, updated_at)
  VALUES ($1, $2, $3, $4, now())
  ON CONFLICT (org_id) DO UPDATE
    SET currency = EXCLUDED.currency, fiscal_year_start = EXCLUDED.fiscal_year_start,
        sales_threshold = EXCLUDED.sales_threshold, updated_at = now()
  RETURNING currency, fiscal_year_start, sales_threshold::float8 AS sales_threshold`;

type Row = { currency: string; fiscal_year_start: number; sales_threshold: number };
const fromRow = (r: Row): CompanySettings => ({ currency: r.currency, fiscalYearStart: r.fiscal_year_start, salesThreshold: r.sales_threshold });

/** The company's settings: from the KV cache if there, else from Neon (then cached). */
export async function readSettings(ctx: TenantContext, runDb: DbRunner, cache: KVNamespace): Promise<CompanySettings> {
  const key = tenantKey(ctx, "settings");
  const cached = settingsShape.safeParse(await cache.get(key, "json"));
  if (cached.success) return cached.data; // a missing or malformed entry falls through to the database

  const row = await runDb(async (db) => (await db.query<Row>(READ_SQL, [ctx.orgId])).rows[0]);
  const settings = row ? fromRow(row) : DEFAULT_SETTINGS;
  await cache.put(key, JSON.stringify(settings), { expirationTtl: CACHE_TTL_SECONDS });
  return settings;
}

/** Saves the given changes over the current settings, then clears the cache so no one reads the old copy. */
export async function writeSettings(
  ctx: TenantContext, runDb: DbRunner, cache: KVNamespace, changes: Partial<CompanySettings>,
): Promise<CompanySettings> {
  const current = await readSettings(ctx, runDb, cache);
  const next = { ...current, ...changes }; // a new object: the current settings stay as they were
  const row = await runDb(async (db) =>
    (await db.query<Row>(UPSERT_SQL, [ctx.orgId, next.currency, next.fiscalYearStart, next.salesThreshold])).rows[0]);
  await cache.delete(tenantKey(ctx, "settings"));
  return fromRow(row);
}
