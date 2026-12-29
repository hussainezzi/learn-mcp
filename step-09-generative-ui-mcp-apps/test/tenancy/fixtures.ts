// The companies the cross-tenant suite acts as and attacks, with rows only the victims have.
import { env } from "cloudflare:workers";
import { Client } from "pg";
import { seedCompany } from "../../scripts/seed";
import { signUp, type SignedIn } from "../oauth";

export const DB = env as unknown as {
  OWNER_DATABASE_URL: string;            // shared database, as its owner
  DEDICATED_OWNER_DATABASE_URL: string;  // dedicated database, as its owner
  DATABASE_URL: string;                  // shared database, as the superuser (skips RLS)
  DEDICATED_DATABASE_URL: string;        // dedicated database, as the superuser
  SETTINGS_CACHE: KVNamespace;
};

export interface Companies {
  a: SignedIn; // the attacker: shared tier
  b: SignedIn; // a victim on the DEDICATED tier (its own database)
  c: SignedIn; // a victim on the shared tier (same database as A)
}

/** Text that appears only in B's or C's own rows: if A ever sees it, data leaked. */
export const MARK = { b: "B-ONLY", c: "C-ONLY" } as const;

async function asOwner(url: string, fn: (c: Client) => Promise<unknown>): Promise<void> {
  const client = new Client({ connectionString: url });
  client.on("error", () => {});
  await client.connect();
  try {
    await fn(client);
  } finally {
    await client.end();
  }
}

/** Seeds a company, then adds a marked category, product, customer, order and order line. */
async function seedMarked(url: string, orgId: string, mark: string): Promise<void> {
  await asOwner(url, async (c) => {
    await seedCompany(c, orgId);
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    await c.query(`INSERT INTO sales.categories (org_id, name) VALUES ($1, $2)`, [orgId, `${mark} Category`]);
    await c.query(`INSERT INTO sales.products (org_id, name, category_id, list_price)
                   SELECT $1, $2, category_id, 999 FROM sales.categories WHERE org_id = $1 AND name = $3`, [orgId, `${mark} Product`, `${mark} Category`]);
    await c.query(`INSERT INTO sales.customers (org_id, name, email, city) VALUES ($1, $2, $3, $4)`,
      [orgId, `${mark} Customer`, `${mark.toLowerCase()}@example.com`, `${mark} City`]);
    await c.query(`INSERT INTO sales.orders (org_id, order_ref, order_date, customer_id)
                   SELECT $1, $2, '2026-12-28', customer_id FROM sales.customers WHERE org_id = $1 AND name = $3`, [orgId, `${mark}-1`, `${mark} Customer`]);
    await c.query(`INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
                   SELECT $1, o.order_id, p.product_id, 1, 999 FROM sales.orders o, sales.products p
                    WHERE o.org_id = $1 AND o.order_ref = $2 AND p.org_id = $1 AND p.name = $3`, [orgId, `${mark}-1`, `${mark} Product`]);
    await c.query("COMMIT");
  });
}

/** A (shared), B (dedicated, its own database) and C (shared), each with sales; B and C with marked rows. */
export async function setUpCompanies(): Promise<Companies> {
  const [a, b, c] = [await signUp("TenancyA"), await signUp("TenancyB"), await signUp("TenancyC")];
  await env.AUTH_DB.prepare(`INSERT INTO "tenants" ("org_id", "tier", "database_binding") VALUES (?, 'dedicated', 'HYPERDRIVE_ENTERPRISE')`).bind(b.orgId).run();
  await asOwner(DB.OWNER_DATABASE_URL, (cl) => seedCompany(cl, a.orgId));
  await seedMarked(DB.DEDICATED_OWNER_DATABASE_URL, b.orgId, MARK.b);
  await seedMarked(DB.OWNER_DATABASE_URL, c.orgId, MARK.c);
  return { a, b, c };
}

/** Fails the test if the text holds any victim's marker (or one of their IDs). */
export function leaksIn(text: string, victims: Companies, extra: string[] = []): string[] {
  return [MARK.b, MARK.c, victims.b.orgId, victims.c.orgId, victims.b.email, victims.c.email, ...extra].filter((s) => text.includes(s));
}
