import type { Client } from "pg";

/** The company the sample data is loaded into by migration 0004. */
export const DEMO_ORG = "demo";
const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Copies the demo company's sales data into another company, matching rows by their natural keys
 * (category and product names, customer email, order reference), in one transaction. Running it
 * twice changes nothing. Returns how many orders the company has afterwards.
 */
export async function seedCompany(client: Client, orgId: string): Promise<number> {
  if (!ORG_ID.test(orgId) || orgId === DEMO_ORG) throw new Error(`Not a company ID: ${JSON.stringify(orgId)}`);
  await client.query("BEGIN");
  try {
    await client.query(
      `INSERT INTO sales.categories (org_id, name)
       SELECT $1, name FROM sales.categories WHERE org_id = $2
       ON CONFLICT (org_id, name) DO NOTHING`, [orgId, DEMO_ORG]);
    await client.query(
      `INSERT INTO sales.customers (org_id, name, email, city)
       SELECT $1, name, email, city FROM sales.customers WHERE org_id = $2
       ON CONFLICT (org_id, email) DO NOTHING`, [orgId, DEMO_ORG]);
    await client.query(
      `INSERT INTO sales.products (org_id, name, category_id, list_price)
       SELECT $1, p.name, tc.category_id, p.list_price
         FROM sales.products p
         JOIN sales.categories dc ON dc.org_id = p.org_id AND dc.category_id = p.category_id
         JOIN sales.categories tc ON tc.org_id = $1 AND tc.name = dc.name
        WHERE p.org_id = $2
       ON CONFLICT (org_id, name) DO NOTHING`, [orgId, DEMO_ORG]);
    await client.query(
      `INSERT INTO sales.orders (org_id, order_ref, order_date, customer_id)
       SELECT $1, o.order_ref, o.order_date, tc.customer_id
         FROM sales.orders o
         JOIN sales.customers dc ON dc.org_id = o.org_id AND dc.customer_id = o.customer_id
         JOIN sales.customers tc ON tc.org_id = $1 AND tc.email = dc.email
        WHERE o.org_id = $2
        ORDER BY o.order_ref
       ON CONFLICT (org_id, order_ref) DO NOTHING`, [orgId, DEMO_ORG]);
    await client.query(
      `INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
       SELECT $1, t_o.order_id, t_p.product_id, i.quantity, i.unit_price
         FROM sales.order_items i
         JOIN sales.orders   d_o ON d_o.org_id = i.org_id AND d_o.order_id = i.order_id
         JOIN sales.products d_p ON d_p.org_id = i.org_id AND d_p.product_id = i.product_id
         JOIN sales.orders   t_o ON t_o.org_id = $1 AND t_o.order_ref = d_o.order_ref
         JOIN sales.products t_p ON t_p.org_id = $1 AND t_p.name = d_p.name
        WHERE i.org_id = $2
       ON CONFLICT (org_id, order_id, product_id) DO NOTHING`, [orgId, DEMO_ORG]);
    const { rows } = await client.query<{ n: string }>("SELECT count(*) AS n FROM sales.orders WHERE org_id = $1", [orgId]);
    await client.query("COMMIT");
    return Number(rows[0].n);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}
