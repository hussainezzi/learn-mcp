// open_order_form: opens the order-entry widget (widgets/order-form), filled with the user's company's
// customers and products so the user picks real names from lists instead of typing them.
// The tool only reads. Saving happens when the user presses Save in the widget, which calls
// create_order through the host (app.callServerTool), so every create_order check still applies.
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantContext } from "./tenant";
import { type DbRunner, READ_ONLY, dbFailure } from "./sales-tools";
import { ok } from "./tools";
import { WIDGETS } from "./widgets";

const MAX_CHOICES = 200; // per list: enough for a small company, and a payload far under the host's cap

// org_id = $1 on top of row-level security: the same belt-and-braces filter every query here uses.
const CUSTOMERS_SQL = `SELECT name, city FROM sales.customers WHERE org_id = $1 ORDER BY name LIMIT $2`;
const PRODUCTS_SQL = `SELECT name, list_price::float8 AS list_price FROM sales.products WHERE org_id = $1 ORDER BY name LIMIT $2`;

/**
 * Registers open_order_form.
 * @param server the MCP server to add the tool to
 * @param ctx    the tenant context for this request (only its company is read)
 * @param runDb  runs a function with a database connection for this call
 */
export function registerOrderFormTool(server: McpServer, ctx: TenantContext, runDb: DbRunner): void {
  const { orgId } = ctx;
  registerAppTool(
    server,
    "open_order_form",
    {
      title: "Open the order form",
      description:
        "Open an interactive order form for the user's company, where the user picks a customer and products from lists, sets quantities and saves the order themselves. " +
        "Use this when the user wants to ENTER, RECORD, PLACE or ADD an order but hasn't given every detail, e.g. 'I want to record an order', 'new order for a shop'. " +
        "To save an order whose customer, products and quantities the user has already given, use create_order.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        customers: z.array(z.object({ name: z.string(), city: z.string() })),
        products: z.array(z.object({ name: z.string(), list_price: z.number() })),
      }),
      annotations: { title: "Open the order form", ...READ_ONLY },
      _meta: { ui: { resourceUri: WIDGETS.orderForm.uri } },
    },
    async () => {
      try {
        const { customers, products } = await runDb(async (db) => ({
          customers: (await db.query<{ name: string; city: string }>(CUSTOMERS_SQL, [orgId, MAX_CHOICES])).rows,
          products: (await db.query<{ name: string; list_price: number }>(PRODUCTS_SQL, [orgId, MAX_CHOICES])).rows,
        }));
        const text = customers.length === 0 || products.length === 0
          ? "The order form is open, but this company has no customers or no products yet, so there is nothing to order."
          : `The order form is open with ${customers.length} customer(s) and ${products.length} product(s). The user fills it in and saves it.`;
        return ok(text, { customers, products });
      } catch (err) {
        return dbFailure(err);
      }
    },
  );
}
