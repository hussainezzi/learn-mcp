import { env } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { seedCompany } from "../scripts/seed";
import { BUSINESS_QUESTIONS } from "../src/sales-queries";
import { callTool, rpc } from "./mcp-client";
import { signUp, type SignedIn } from "./oauth";

const { DATABASE_URL, OWNER_DATABASE_URL } = env as unknown as { DATABASE_URL: string; OWNER_DATABASE_URL: string };

async function seed(orgId: string): Promise<void> {
  const client = new Client({ connectionString: OWNER_DATABASE_URL });
  client.on("error", () => {});
  await client.connect();
  try {
    await seedCompany(client, orgId);
  } finally {
    await client.end();
  }
}

let owner: SignedIn; // a company with the sample sales copied in
let stranger: SignedIn; // a brand-new company with no sales

beforeAll(async () => {
  owner = await signUp("Owner");
  stranger = await signUp("Stranger");
  await seed(owner.orgId);
});

describe("the sales tools", () => {
  it("are listed, and only the tools that change something are not read-only", async () => {
    const { message } = await rpc("tools/list", {}, owner.token);
    const tools = message.result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[];
    expect(tools.map((t) => t.name).sort()).toEqual([
      "add_policy_document", "add_to_draft", "answer_business_question", "clear_draft", "compare_designs", "create_order", "describe_schema", "find_products", "get_company_settings", "get_sales_summary",
      "invite_member", "list_company_members", "list_my_companies", "list_orders", "open_order_form", "remove_member", "search_sales_policy", "submit_draft", "update_company_playbook", "update_company_settings", "view_draft",
    ]);
    const writes = ["add_policy_document", "add_to_draft", "clear_draft", "submit_draft", "create_order", "invite_member", "remove_member", "update_company_playbook", "update_company_settings"];
    for (const t of tools) expect(t.annotations?.readOnlyHint, t.name).toBe(!writes.includes(t.name));
  });

  it("describe_schema shows the sales tables, their keys and the company's row counts", async () => {
    const r = await callTool("describe_schema", {}, owner.token);
    const { structuredContent, isError } = r;
    expect(isError).toBeFalsy();
    const byName = Object.fromEntries(structuredContent.tables.map((t: { table: string }) => [t.table, t]));
    expect(Object.keys(byName).sort()).toEqual(["categories", "company_playbooks", "company_settings", "customers", "order_items", "orders", "policy_documents", "policy_passages", "products"]);
    expect(byName.order_items.primaryKey).toEqual(["org_id", "order_id", "product_id"]);
    expect(byName.orders.foreignKeys).toEqual([{ columns: ["org_id", "customer_id"], references: "customers" }]);
    expect(byName.orders.rows).toBe(166);
  });

  it("answers every named question for a company that has sales", async () => {
    for (const question of Object.keys(BUSINESS_QUESTIONS)) {
      const result = await callTool("answer_business_question", { question }, owner.token);
      expect(result.isError, question).toBeFalsy();
      expect(Array.isArray(result.structuredContent.rows), question).toBe(true);
    }
  });

  it("gets the numbers right: monthly revenue adds up to the year's total, and the date range filters", async () => {
    const months = (await callTool("answer_business_question", { question: "monthly_revenue" }, owner.token)).structuredContent.rows;
    expect(months).toHaveLength(12);
    const total = months.reduce((s: number, m: { revenue: number }) => s + m.revenue, 0);
    expect(Math.round(total)).toBe(6514905);
    const aov = (await callTool("answer_business_question", { question: "average_order_value" }, owner.token)).structuredContent.rows[0];
    expect(aov).toMatchObject({ orders: 166, revenue: 6514905 });

    const july = await callTool("answer_business_question", { question: "monthly_revenue", from: "2026-07-01", to: "2026-07-31" }, owner.token);
    expect(july.structuredContent.rows.map((r: { month: string }) => r.month)).toEqual(["2026-07"]);
  });

  it("shows the copy on purpose: cooking oil was sold at two prices", async () => {
    const { rows } = (await callTool("answer_business_question", { question: "price_changes" }, owner.token)).structuredContent;
    expect(rows).toContainEqual({ product: "Cooking Oil 3L", list_price: 2550, prices_charged: [2400, 2550] });
  });

  it("refuses a question that isn't on the list, and a backwards date range", async () => {
    const unknown = await callTool("answer_business_question", { question: "DROP TABLE sales.orders" }, owner.token);
    expect(unknown.isError || unknown.rpcError).toBeTruthy();
    const backwards = await callTool("answer_business_question", { question: "monthly_revenue", from: "2026-12-01", to: "2026-01-01" }, owner.token);
    expect(backwards.isError).toBe(true);
  });

  it("compare_designs explains why the spreadsheet gave Ali Traders two cities", async () => {
    const { structuredContent } = await callTool("compare_designs", { comparison: "customer_cities" }, owner.token);
    expect(structuredContent.anomalies.join(" ")).toMatch(/Ali Traders has "Islamabad" and "Lahore".*stores it once as "Islamabad"/);
    const revenue = await callTool("compare_designs", { comparison: "revenue_by_city" }, owner.token);
    expect(revenue.structuredContent.anomalies.join(" ")).toMatch(/cannot be added up|can't be added up/);
  });
});

describe("tenant isolation for sales data", () => {
  it("never shows one company's sales to another company", async () => {
    const counts = (await callTool("describe_schema", {}, stranger.token)).structuredContent.tables.map((t: { rows: number }) => t.rows);
    expect(counts.every((n: number) => n === 0)).toBe(true);
    for (const question of ["top_customers", "monthly_revenue", "top_products"]) {
      const { rows } = (await callTool("answer_business_question", { question }, stranger.token)).structuredContent;
      expect(rows, question).toEqual([]);
    }
    const { normalized } = (await callTool("compare_designs", { comparison: "customer_cities" }, stranger.token)).structuredContent;
    expect(normalized).toEqual([]);
  });

  it("takes no company or user ID from the model: no tool has such an argument", async () => {
    const { message } = await rpc("tools/list", {}, owner.token);
    for (const tool of message.result.tools as { inputSchema: { properties?: Record<string, unknown> } }[]) {
      const args = Object.keys(tool.inputSchema.properties ?? {});
      expect(args.filter((a) => /org|company|user|tenant|sql/i.test(a))).toEqual([]);
    }
  });
});
