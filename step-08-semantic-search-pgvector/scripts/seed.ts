import type { Client } from "pg";

/** The company the sample data is loaded into by migration 0004. */
export const DEMO_ORG = "demo";
const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Sets the company for the rest of the current transaction, as forTenant does (src/db.ts). */
const actAs = (client: Client, orgId: string) => client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);

/**
 * Reads the demo company's data as one JSON document, using names instead of ids, so it can be
 * written into another company whose rows get their own ids.
 */
const DEMO_SNAPSHOT_SQL = `
  SELECT json_build_object(
    'categories', (SELECT coalesce(json_agg(name), '[]') FROM sales.categories WHERE org_id = $1),
    'customers',  (SELECT coalesce(json_agg(json_build_object('name', name, 'email', email, 'city', city)), '[]')
                     FROM sales.customers WHERE org_id = $1),
    'products',   (SELECT coalesce(json_agg(json_build_object('name', p.name, 'category', c.name, 'list_price', p.list_price, 'description', p.description)), '[]')
                     FROM sales.products p
                     JOIN sales.categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
                    WHERE p.org_id = $1),
    'orders',     (SELECT coalesce(json_agg(json_build_object('ref', o.order_ref, 'date', o.order_date, 'email', cu.email) ORDER BY o.order_ref), '[]')
                     FROM sales.orders o
                     JOIN sales.customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
                    WHERE o.org_id = $1),
    'items',      (SELECT coalesce(json_agg(json_build_object('ref', o.order_ref, 'product', p.name, 'quantity', i.quantity, 'unit_price', i.unit_price)), '[]')
                     FROM sales.order_items i
                     JOIN sales.orders o   ON o.org_id = i.org_id AND o.order_id = i.order_id
                     JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
                    WHERE i.org_id = $1)
  ) AS data`;

/**
 * Copies the demo company's sales data into another company, matching rows by their natural keys
 * (category and product names, customer email, order reference), in one transaction. Running it
 * twice changes nothing. Returns how many orders the company has afterwards.
 *
 * Row-level security (migration 0006) is forced, so even the owner sees one company at a time:
 * the script reads the demo data as "demo", then switches the setting and writes as the target company.
 */
export async function seedCompany(client: Client, orgId: string): Promise<number> {
  if (!ORG_ID.test(orgId) || orgId === DEMO_ORG) throw new Error(`Not a company ID: ${JSON.stringify(orgId)}`);
  await client.query("BEGIN");
  try {
    // 1) Read the demo company's data, as the demo company.
    await actAs(client, DEMO_ORG);
    const { rows } = await client.query<{ data: unknown }>(DEMO_SNAPSHOT_SQL, [DEMO_ORG]);
    const snapshot = JSON.stringify(rows[0].data); // sent back to Postgres as $2 below

    // 2) Write it into the target company, as the target company. Each insert reads the snapshot's
    //    rows with json_to_recordset and looks up this company's own ids by name or email.
    await actAs(client, orgId);
    await client.query(
      `INSERT INTO sales.categories (org_id, name)
       SELECT $1, name FROM json_array_elements_text($2::json -> 'categories') AS name
       ON CONFLICT (org_id, name) DO NOTHING`, [orgId, snapshot]);
    await client.query(
      `INSERT INTO sales.customers (org_id, name, email, city)
       SELECT $1, x.name, x.email, x.city FROM json_to_recordset($2::json -> 'customers') AS x(name text, email text, city text)
       ON CONFLICT (org_id, email) DO NOTHING`, [orgId, snapshot]);
    await client.query(
      `INSERT INTO sales.products (org_id, name, category_id, list_price, description)
       SELECT $1, x.name, c.category_id, x.list_price, x.description
         FROM json_to_recordset($2::json -> 'products') AS x(name text, category text, list_price numeric, description text)
         JOIN sales.categories c ON c.org_id = $1 AND c.name = x.category
       -- a company seeded before descriptions existed gets them now; one it wrote itself is kept
       ON CONFLICT (org_id, name) DO UPDATE SET description = coalesce(sales.products.description, EXCLUDED.description)`, [orgId, snapshot]);
    await client.query(
      `INSERT INTO sales.orders (org_id, order_ref, order_date, customer_id)
       SELECT $1, x.ref, x.date, cu.customer_id
         FROM json_to_recordset($2::json -> 'orders') AS x(ref text, date date, email text)
         JOIN sales.customers cu ON cu.org_id = $1 AND cu.email = x.email
        ORDER BY x.ref
       ON CONFLICT (org_id, order_ref) DO NOTHING`, [orgId, snapshot]);
    await client.query(
      `INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
       SELECT $1, o.order_id, p.product_id, x.quantity, x.unit_price
         FROM json_to_recordset($2::json -> 'items') AS x(ref text, product text, quantity int, unit_price numeric)
         JOIN sales.orders o   ON o.org_id = $1 AND o.order_ref = x.ref
         JOIN sales.products p ON p.org_id = $1 AND p.name = x.product
       ON CONFLICT (org_id, order_id, product_id) DO NOTHING`, [orgId, snapshot]);

    const count = await client.query<{ n: string }>("SELECT count(*) AS n FROM sales.orders WHERE org_id = $1", [orgId]);
    await client.query("COMMIT");
    return Number(count.rows[0].n);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}
