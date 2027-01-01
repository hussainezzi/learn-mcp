// create_order: records a new order and its lines for the user's company, all or nothing.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantContext } from "./tenant";
import { FIND_CUSTOMER_SQL, FIND_PRODUCTS_SQL, INSERT_ORDER_ITEMS_SQL, INSERT_ORDER_SQL } from "./order-queries";
import { type DbRunner, dbFailure, isoDate } from "./sales-tools";
import { fail, ok } from "./tools";

const MAX_LINES = 50;        // products in one order
const MAX_QUANTITY = 10_000; // units of one product in one order

/**
 * A problem with the request that the user can fix (an unknown customer or product). Thrown inside
 * the transaction so nothing is saved, then turned into a recoverable tool error.
 */
class FixableRequestError extends Error {}

/** Today's date in UTC as YYYY-MM-DD, the default order date. */
const todayUtc = () => new Date().toISOString().slice(0, 10);

/** A random order reference like SO-7F3A9C2E: unique per company, and doesn't reveal how many orders exist. */
const newOrderRef = () => `SO-${crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;

const itemShape = z.object({
  product: z.string().trim().min(1).max(200).describe("The product's exact name (any case)"),
  quantity: z.number().int().min(1).max(MAX_QUANTITY).describe(`Units ordered (1-${MAX_QUANTITY})`),
});

/**
 * Registers create_order.
 * @param server the MCP server to add the tool to
 * @param ctx    the tenant context for this request (company, user, role, tier)
 * @param runDb  runs a function with a database connection for this call
 */
export function registerCreateOrderTool(server: McpServer, ctx: TenantContext, runDb: DbRunner): void {
  const { orgId } = ctx; // the caller's company, from the tenant context (never a tool argument)
  server.registerTool(
    "create_order",
    {
      title: "Create an order",
      description:
        "Record a new order for the user's company: one existing customer, and one or more existing products with quantities. " +
        "Each line is charged at the product's current list price, which is saved on the line. The order and all its lines are saved together, or not at all. " +
        "Use this only when the user has given the customer, every product and every quantity; confirm the order with the user before calling it. " +
        "If any detail is missing or the user just says they want to enter an order, use open_order_form instead, which lets them pick from lists.",
      inputSchema: z.object({
        customer: z.string().trim().min(1).max(200).describe("The customer's exact name (any case)"),
        orderDate: isoDate.optional().describe("The order date (YYYY-MM-DD); today if left out. Not in the future."),
        items: z.array(itemShape).min(1).max(MAX_LINES)
          // Each product once per order: the table's key is (order, product), and two lines would be confusing.
          .refine((items) => new Set(items.map((i) => i.product.toLowerCase())).size === items.length, {
            message: "Each product may appear only once; add the quantities together instead.",
          })
          .describe(`The order lines (1-${MAX_LINES})`),
      }),
      outputSchema: z.object({
        order_ref: z.string(),
        order_date: z.string(),
        customer: z.string(),
        lines: z.array(z.object({ product: z.string(), quantity: z.number(), unit_price: z.number(), line_total: z.number() })),
        total: z.number(),
      }),
      // It adds data (not read-only), never changes or deletes existing rows (not destructive), and
      // calling it twice makes two orders (not idempotent). It touches only our own database.
      annotations: { title: "Create an order", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ customer, orderDate, items }) => {
      const result = await createOrder(runDb, orgId, { customer, orderDate, items });
      if ("error" in result) return fail(result.error);
      const created = result.order;
      return ok(`Created order ${created.order_ref} for ${created.customer}: ${created.lines.length} line(s), Rs ${created.total}.`, created);
    },
  );
}

/** The order create_order and submit_draft save: header, lines and total. */
export interface CreatedOrder {
  [key: string]: unknown; // structured content must be a plain object
  order_ref: string;
  order_date: string;
  customer: string;
  lines: { product: string; quantity: number; unit_price: number; line_total: number }[];
  total: number;
}

/** What create_order and submit_draft pass in: names as the user typed them. */
export interface OrderRequest {
  customer: string;
  orderDate?: string;
  items: { product: string; quantity: number }[];
}

/**
 * Saves one order and its lines for the company, all or nothing. Shared by create_order and
 * submit_draft, so both apply exactly the same checks. Returns the order, or an error message
 * the user can act on (nothing was saved).
 */
export async function createOrder(runDb: DbRunner, orgId: string, { customer, orderDate, items }: OrderRequest): Promise<{ order: CreatedOrder } | { error: string }> {
  const date = orderDate ?? todayUtc();
  if (date > todayUtc()) return { error: `The order date ${date} is in the future. Use today's date or an earlier one.` };

  try {
    // runDb already wraps this in one transaction as this company (forTenant), so the order and its
    // lines are saved together: if anything below throws, every write is rolled back.
    const created = await runDb(async (tx) => {
        // 1) The customer, in this company only. The same message whether the name doesn't exist
        //    or belongs to another company, so it reveals nothing about other companies.
        const found = (await tx.query<{ customer_id: string; name: string }>(FIND_CUSTOMER_SQL, [orgId, customer])).rows[0];
        if (!found) throw new FixableRequestError(`No customer named "${customer}" in your company. Check the name with list_orders.`);

        // 2) The products, in this company only; every requested name must be found.
        const wanted = items.map((i) => i.product.toLowerCase());
        const products = (await tx.query<{ product_id: string; name: string; list_price: number }>(FIND_PRODUCTS_SQL, [orgId, wanted])).rows;
        const byName = new Map(products.map((p) => [p.name.toLowerCase(), p])); // lower-case name -> product
        const missing = items.filter((i) => !byName.has(i.product.toLowerCase())).map((i) => `"${i.product}"`);
        if (missing.length > 0) throw new FixableRequestError(`No product named ${missing.join(", ")} in your company. Check the names with get_sales_summary (groupBy product).`);

        // 3) The order header, then 4) all its lines, each priced at today's list price.
        const ref = newOrderRef();
        const { order_id } = (await tx.query<{ order_id: string }>(INSERT_ORDER_SQL, [orgId, ref, date, found.customer_id])).rows[0];
        const ids = items.map((i) => byName.get(i.product.toLowerCase())!.product_id);
        const quantities = items.map((i) => i.quantity);
        const saved = (await tx.query<{ product_id: string; quantity: number; unit_price: number }>(INSERT_ORDER_ITEMS_SQL, [orgId, order_id, ids, quantities])).rows;

        const nameById = new Map(products.map((p) => [p.product_id, p.name]));
        const lines = saved.map((l) => ({
          product: nameById.get(l.product_id) ?? l.product_id,
          quantity: l.quantity,
          unit_price: l.unit_price,
          line_total: Math.round(l.unit_price * l.quantity * 100) / 100,
        }));
        const total = Math.round(lines.reduce((s, l) => s + l.line_total, 0) * 100) / 100;
        return { order_ref: ref, order_date: date, customer: found.name, lines, total };
    });
    return { order: created };
  } catch (err) {
    if (err instanceof FixableRequestError) return { error: err.message }; // nothing was saved; the user can fix it
    return { error: dbFailure(err).content[0].text }; // logs the Postgres code, returns a safe message
  }
}
