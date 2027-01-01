import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantContext } from "./tenant";
import type { Queryable } from "./db";
import {
  BUSINESS_QUESTIONS,
  DESIGN_COMPARISONS,
  SCHEMA_COLUMNS_SQL,
  SCHEMA_KEYS_SQL,
  SCHEMA_ROW_COUNTS_SQL,
  type BusinessQuestionName,
  type DesignComparisonName,
} from "./sales-queries";
import { fail, ok } from "./tools";

/** Runs `fn` with a database connection for this request (withDb in production). */
export type DbRunner = <T>(fn: (db: Queryable) => Promise<T>) => Promise<T>;

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;
export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const questionNames = Object.keys(BUSINESS_QUESTIONS) as [BusinessQuestionName, ...BusinessQuestionName[]];
const comparisonNames = Object.keys(DESIGN_COMPARISONS) as [DesignComparisonName, ...DesignComparisonName[]];
export const isoDate = z.iso.date();
export const rows = z.array(z.record(z.string(), z.unknown()));

/**
 * What went wrong in the database, said so the model can tell the user. Only the Postgres error code
 * (for example 23505, a duplicate) goes to the log: a message or its detail can contain row values,
 * and rows must never end up in logs (book lesson 19.10).
 */
export function dbFailure(err: unknown) {
  const code = (err as { code?: unknown }).code;
  console.error("Sales query failed, Postgres code:", typeof code === "string" ? code : "none");
  return fail("The sales database could not answer just now. Try again in a moment; if it keeps failing, tell the user the database is unavailable.");
}

/**
 * Registers the read-only sales tools. `orgId` is the caller's company from the verified token, never
 * a tool argument; every query is fixed SQL with it as $1, so the model can't run SQL or see another company.
 */
export function registerSalesTools(server: McpServer, ctx: TenantContext, runDb: DbRunner): void {
  const { orgId } = ctx; // the caller's company, from the tenant context (never a tool argument)
  server.registerTool(
    "describe_schema",
    {
      title: "Describe the sales database",
      description:
        "Describe the sales database's design: its tables (categories, customers, products, orders, order_items), their columns and types, primary keys, foreign keys and unique rules, and how many rows the user's company has in each. Use this when the user asks how the data is organised, what a table holds, or how tables relate. Returns no sales figures: use answer_business_question for those.",
      inputSchema: z.object({}),
      outputSchema: z.object({ tables: z.array(z.object({
        table: z.string(), rows: z.number(),
        columns: z.array(z.object({ name: z.string(), type: z.string(), notNull: z.boolean() })),
        primaryKey: z.array(z.string()),
        unique: z.array(z.array(z.string())),
        foreignKeys: z.array(z.object({ columns: z.array(z.string()), references: z.string() })),
      })) }),
      annotations: { title: "Describe the sales database", ...READ_ONLY },
    },
    async () => {
      try {
        const { columns, keys, counts } = await runDb(async (db) => ({
          columns: (await db.query<{ table_name: string; column_name: string; data_type: string; not_null: boolean }>(SCHEMA_COLUMNS_SQL)).rows,
          keys: (await db.query<{ table_name: string; kind: "p" | "f" | "u"; columns: string[]; references_table: string | null }>(SCHEMA_KEYS_SQL)).rows,
          counts: (await db.query<{ table_name: string; rows: number }>(SCHEMA_ROW_COUNTS_SQL, [orgId])).rows,
        }));
        const tableNames = [...new Set(columns.map((c) => c.table_name))];
        const tables = tableNames.map((table) => {
          const own = keys.filter((k) => k.table_name === table);
          return {
            table,
            rows: counts.find((c) => c.table_name === table)?.rows ?? 0,
            columns: columns.filter((c) => c.table_name === table).map((c) => ({ name: c.column_name, type: c.data_type, notNull: c.not_null })),
            primaryKey: own.find((k) => k.kind === "p")?.columns ?? [],
            unique: own.filter((k) => k.kind === "u").map((k) => k.columns),
            foreignKeys: own.filter((k) => k.kind === "f").map((k) => ({ columns: k.columns, references: k.references_table ?? "" })),
          };
        });
        const text =
          `The sales database has ${tables.length} tables in third normal form: ${tables.map((t) => `${t.table} (${t.rows} rows)`).join(", ")}. ` +
          "Every key includes org_id, so each company's rows only ever point at its own rows. order_items.unit_price deliberately keeps the price on the day of sale.";
        return ok(text, { tables });
      } catch (err) {
        return dbFailure(err);
      }
    },
  );

  const questionList = questionNames.map((q) => `${q}: ${BUSINESS_QUESTIONS[q].summary}`).join("; ");
  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a sales question",
      description:
        `Answer a question about the user's company's sales from the database, such as revenue, best-selling products or best customers. Pick the named question that fits, optionally with a date range. The questions are: ${questionList}. ` +
        "Use this for a quick figure or ranking answered in words, e.g. 'what was revenue in March?', 'who is our best customer?'. " +
        "When the user asks to see a chart, a trend or a breakdown by month, product or customer, use get_sales_summary instead, which shows a chart. Amounts are in Pakistani rupees.",
      inputSchema: z.object({
        question: z.enum(questionNames).describe("Which question to answer"),
        from: isoDate.optional().describe("Only count orders on or after this date (YYYY-MM-DD)"),
        to: isoDate.optional().describe("Only count orders on or before this date (YYYY-MM-DD)"),
        limit: z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT).describe(`At most this many rows (1-${MAX_LIMIT})`),
      }),
      outputSchema: z.object({ question: z.string(), from: z.string().nullable(), to: z.string().nullable(), rows }),
      annotations: { title: "Answer a sales question", ...READ_ONLY },
    },
    async ({ question, from, to, limit }) => {
      if (from && to && from > to) return fail(`The range starts (${from}) after it ends (${to}). Swap the dates and try again.`);
      try {
        const result = await runDb((db) => db.query(BUSINESS_QUESTIONS[question].sql, [orgId, from ?? null, to ?? null, limit]));
        const range = from || to ? ` from ${from ?? "the start"} to ${to ?? "the latest order"}` : "";
        const text = result.rows.length === 0
          ? `No results for ${question}${range}. The company may have no sales in that period.`
          : `${question}${range}: ${result.rows.length} row(s).`;
        return ok(text, { question, from: from ?? null, to: to ?? null, rows: result.rows });
      } catch (err) {
        return dbFailure(err);
      }
    },
  );

  const comparisonList = comparisonNames.map((c) => `${c}: ${DESIGN_COMPARISONS[c].summary}`).join("; ");
  server.registerTool(
    "compare_designs",
    {
      title: "Compare the flat spreadsheet with the normalized tables",
      description:
        `Ask the same question of the original flat sales spreadsheet (as it was imported, one row per order line repeating every customer and product detail) and of the normalized tables, and report where they disagree. Use this when the user asks why the old spreadsheet gave wrong or conflicting answers (for example a customer with two cities) or why normalization matters. The comparisons are: ${comparisonList}.`,
      inputSchema: z.object({ comparison: z.enum(comparisonNames).describe("Which question to compare") }),
      outputSchema: z.object({
        comparison: z.string(),
        flat: rows,
        normalized: rows,
        anomalies: z.array(z.string()),
      }),
      annotations: { title: "Compare the flat spreadsheet with the normalized tables", ...READ_ONLY },
    },
    async ({ comparison }) => {
      const spec = DESIGN_COMPARISONS[comparison];
      try {
        const { flat, normalized } = await runDb(async (db) => ({
          flat: (await db.query(spec.flat)).rows,
          normalized: (await db.query(spec.normalized, [orgId])).rows,
        }));
        const anomalies = findAnomalies(comparison, flat, normalized);
        const text = anomalies.length === 0
          ? `${comparison}: the flat sheet and the normalized tables agree.`
          : `${comparison}: ${anomalies.length} anomal${anomalies.length === 1 ? "y" : "ies"} in the flat sheet that the normalized design removes. ${anomalies.slice(0, 3).join(" ")}`;
        return ok(text, { comparison, flat, normalized, anomalies });
      } catch (err) {
        return dbFailure(err);
      }
    },
  );
}

type Row = Record<string, unknown>;

/** Turns the two result sets into plain sentences about what the flat design got wrong. */
export function findAnomalies(comparison: DesignComparisonName, flat: Row[], normalized: Row[]): string[] {
  const spec = DESIGN_COMPARISONS[comparison];
  if (spec.values) {
    const field = spec.values;
    return flat
      .filter((r) => (r[field] as string[]).length > 1 || (r[field] as string[]).some((v) => v.includes(",")))
      .map((r) => {
        const now = normalized.find((n) => n[spec.key] === r[spec.key])?.[field] as string[] | undefined;
        return `${r[spec.key]} has ${(r[field] as string[]).map((v) => `"${v}"`).join(" and ")} across ${r.rows_repeating_it} rows of the flat sheet; the normalized design stores it once${now ? ` as "${now[0]}"` : ""}.`;
      });
  }
  const out: string[] = [];
  const unsummable = flat.reduce((n, r) => n + Number(r.rows_that_cannot_be_summed ?? 0), 0);
  if (unsummable > 0) out.push(`${unsummable} flat rows hold several products in one cell, so their revenue can't be added up at all.`);
  for (const r of flat) {
    const match = normalized.find((n) => n.city === r.city);
    if (!match) out.push(`The flat sheet still credits revenue (Rs ${r.revenue}) to ${r.city}, where no customer is now.`);
    else if (Number(match.revenue) !== Number(r.revenue)) out.push(`${r.city}: Rs ${r.revenue} in the flat sheet, Rs ${match.revenue} normalized.`);
  }
  return out;
}
