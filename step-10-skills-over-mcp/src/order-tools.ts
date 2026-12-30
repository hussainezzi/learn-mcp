// The order tools: list_orders (one page at a time) and get_sales_summary (totals that fit in context).
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantContext } from "./tenant";
import { LIST_ORDERS_SQL } from "./order-queries";
import { BUSINESS_QUESTIONS } from "./sales-queries";
import { type DbRunner, READ_ONLY, dbFailure, isoDate, rows } from "./sales-tools";
import { fail, ok } from "./tools";
import { WIDGETS } from "./widgets";

const DEFAULT_PAGE = 20; // orders per page when the model doesn't say
const MAX_PAGE = 50;     // the most one page may hold, so a reply never floods the model's context

// ---------- the cursor ----------

/** What a cursor holds: the date and id of the last order on a page. */
const cursorShape = z.object({ d: isoDate, id: z.string().regex(/^\d+$/) });
type Cursor = z.infer<typeof cursorShape>; // { d: string; id: string }

/** Packs a cursor into an opaque string the model passes back unchanged: JSON, then base64url. */
export function encodeCursor(cursor: Cursor): string {
  return btoa(JSON.stringify(cursor)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Unpacks a cursor; returns null if the string isn't one this server made (bad base64, JSON or shape). */
export function decodeCursor(text: string): Cursor | null {
  try {
    const base64 = text.replaceAll("-", "+").replaceAll("_", "/");     // base64url back to base64
    const parsed = cursorShape.safeParse(JSON.parse(atob(base64)));    // decode, parse, check the shape
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // atob or JSON.parse threw: not a cursor
  }
}

// ---------- the summaries get_sales_summary can give ----------

/** Each groupBy choice maps to an existing business-question query (no new SQL for the same numbers). */
const SUMMARY_QUERIES = {
  month: BUSINESS_QUESTIONS.monthly_revenue,
  product: BUSINESS_QUESTIONS.top_products,
  customer: BUSINESS_QUESTIONS.top_customers,
} as const;
type GroupBy = keyof typeof SUMMARY_QUERIES; // "month" | "product" | "customer"
const groupByNames = Object.keys(SUMMARY_QUERIES) as [GroupBy, ...GroupBy[]]; // a non-empty tuple, for z.enum

/** The row shape list_orders returns for each order. */
interface OrderRow {
  order_id: string;
  order_ref: string;
  order_date: string;
  customer: string;
  lines: number;
  total: number;
}

/**
 * Registers list_orders and get_sales_summary.
 * @param server the MCP server to add the tools to
 * @param ctx    the tenant context for this request (company, user, role, tier)
 * @param runDb  runs a function with a database connection for this call (withDb in production)
 */
export function registerOrderTools(server: McpServer, ctx: TenantContext, runDb: DbRunner): void {
  const { orgId } = ctx; // the caller's company, from the tenant context (never a tool argument)
  // registerAppTool is registerTool plus the MCP Apps link: _meta.ui.resourceUri names the widget the
  // host renders with this tool's result. Hosts without MCP Apps ignore it and show the text answer.
  registerAppTool(
    server,
    "list_orders",
    {
      title: "List orders",
      description:
        "Show the user's company's individual orders as an interactive table (newest first, one page at a time, with a Next page button): each order's reference, date, customer, number of lines and total (Pakistani rupees). " +
        "Use this when the user wants to SEE, LIST, BROWSE or FIND orders, e.g. 'show me last week's orders', 'orders from Karachi Foods', 'which orders included saffron?'. " +
        "Filter by date range, customer name or product name. If the result has a nextCursor, pass it back as cursor to get the next page. " +
        "Not for totals, trends or comparisons (use get_sales_summary) or for entering an order (use open_order_form).",
      inputSchema: z.object({
        from: isoDate.optional().describe("Only orders on or after this date (YYYY-MM-DD)"),
        to: isoDate.optional().describe("Only orders on or before this date (YYYY-MM-DD)"),
        customer: z.string().trim().min(1).max(200).optional().describe("Only this customer's orders (exact name, any case)"),
        product: z.string().trim().min(1).max(200).optional().describe("Only orders that include this product (exact name, any case)"),
        limit: z.number().int().min(1).max(MAX_PAGE).default(DEFAULT_PAGE).describe(`Orders per page (1-${MAX_PAGE})`),
        cursor: z.string().max(200).optional().describe("The nextCursor from the previous page; leave out for the first page"),
      }),
      outputSchema: z.object({
        orders: rows,
        nextCursor: z.string().nullable(), // null: this was the last page
        pageRevenue: z.number(),           // the total of the orders on this page
      }),
      annotations: { title: "List orders", ...READ_ONLY },
      _meta: { ui: { resourceUri: WIDGETS.ordersTable.uri } }, // shown as the orders table widget
    },
    // The handler gets the validated input as one object; we destructure the fields we need.
    async ({ from, to, customer, product, limit, cursor }) => {
      if (from && to && from > to) return fail(`The range starts (${from}) after it ends (${to}). Swap the dates and try again.`);

      // A cursor the model invented or changed is refused with a fix it can act on.
      const after = cursor ? decodeCursor(cursor) : null;
      if (cursor && !after) return fail("That cursor isn't valid. Call list_orders again without a cursor to start from the first page.");

      try {
        // Parameters in the order the SQL numbers them ($1..$8). We ask for limit + 1 rows:
        // if the extra row comes back, there is another page.
        const params = [orgId, from ?? null, to ?? null, customer ?? null, product ?? null, after?.d ?? null, after?.id ?? null, limit + 1];
        const found = (await runDb((db) => db.query<OrderRow & Record<string, unknown>>(LIST_ORDERS_SQL, params))).rows;

        const page = found.slice(0, limit);   // the rows we return
        const hasMore = found.length > limit; // true when the extra row exists
        const last = page.at(-1);             // the last row on this page, or undefined if empty
        const nextCursor = hasMore && last ? encodeCursor({ d: last.order_date, id: last.order_id }) : null;
        const pageRevenue = Math.round(page.reduce((sum, o) => sum + o.total, 0) * 100) / 100; // to the paisa

        const text = page.length === 0
          ? "No orders match. Try a wider date range, or check the customer or product name."
          : `${page.length} order(s), Rs ${pageRevenue} in total on this page.${nextCursor ? " More orders: pass nextCursor to see the next page." : " This is the last page."}`;
        return ok(text, { orders: page, nextCursor, pageRevenue });
      } catch (err) {
        return dbFailure(err);
      }
    },
  );

  registerAppTool(
    server,
    "get_sales_summary",
    {
      title: "Sales summary",
      description:
        "Show the user's company's sales as a bar chart, grouped by month, product or customer, with the period's revenue, order count and average order (Pakistani rupees). " +
        "Use this when the user wants a CHART, TREND, BREAKDOWN or COMPARISON over time or across products or customers, e.g. 'how are sales trending?', 'sales by month this year', " +
        "'chart my top products', 'compare customers'. Not for a list of individual orders (use list_orders). " +
        "For a full monthly review (several summaries, the month's orders and a written summary), follow the monthly-sales-review skill when it is available.",
      inputSchema: z.object({
        groupBy: z.enum(groupByNames).describe("How to group the totals: month, product or customer"),
        from: isoDate.optional().describe("Only count orders on or after this date (YYYY-MM-DD)"),
        to: isoDate.optional().describe("Only count orders on or before this date (YYYY-MM-DD)"),
        limit: z.number().int().min(1).max(MAX_PAGE).default(12).describe(`At most this many groups (1-${MAX_PAGE})`),
      }),
      outputSchema: z.object({
        groupBy: z.string(),
        groups: rows,
        totals: z.object({ orders: z.number(), revenue: z.number(), average_order_value: z.number() }),
      }),
      annotations: { title: "Sales summary", ...READ_ONLY },
      _meta: { ui: { resourceUri: WIDGETS.salesChart.uri } }, // shown as the sales chart widget
    },
    async ({ groupBy, from, to, limit }) => {
      if (from && to && from > to) return fail(`The range starts (${from}) after it ends (${to}). Swap the dates and try again.`);
      try {
        const params = [orgId, from ?? null, to ?? null, limit]; // $1..$4, as every business question expects
        // Two queries on one connection: the groups, and the period's totals.
        const { groups, totals } = await runDb(async (db) => ({
          groups: (await db.query(SUMMARY_QUERIES[groupBy].sql, params)).rows,
          totals: (await db.query<{ orders: number; revenue: number; average_order_value: number }>(
            BUSINESS_QUESTIONS.average_order_value.sql, params)).rows[0],
        }));
        const text = totals.orders === 0
          ? "No sales in that period."
          : `${totals.orders} orders, Rs ${totals.revenue} revenue, Rs ${totals.average_order_value} average order; ${groups.length} ${groupBy} group(s).`;
        return ok(text, { groupBy, groups, totals });
      } catch (err) {
        return dbFailure(err);
      }
    },
  );
}
