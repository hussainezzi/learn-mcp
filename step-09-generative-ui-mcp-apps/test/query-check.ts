// A check of the queries themselves (book lesson 19.12): every business table a query reads must be
// limited to one company by the query's own text. Row-level security hides a missing filter, so the
// data matrix can't see it; this check reads the SQL and can.
import { DESIGN_COMPARISONS, BUSINESS_QUESTIONS, SCHEMA_ROW_COUNTS_SQL } from "../src/sales-queries";
import * as orderQueries from "../src/order-queries";

/** Words that can follow a table name but are not an alias. */
const NOT_AN_ALIAS = new Set(["WHERE", "GROUP", "ORDER", "JOIN", "LIMIT", "UNION", "ON", "LEFT", "INNER", "CROSS", "HAVING"]);

/**
 * Returns the sales tables a query reads without limiting them to one company. A table counts as
 * limited when its org_id is compared with $1 (the caller's company) or with another table's org_id
 * (which is itself limited): `cu.org_id = $1`, `ON i.org_id = o.org_id`, or a bare `org_id = $1`.
 */
export function unscopedTables(sql: string): string[] {
  const problems: string[] = [];
  // Every place a sales table is read: after FROM or JOIN, with an optional alias (AS is optional too).
  const reads = sql.matchAll(/\b(FROM|JOIN)\s+sales\.(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi);
  for (const [, , table, maybeAlias] of reads) {
    const alias = maybeAlias && !NOT_AN_ALIAS.has(maybeAlias.toUpperCase()) ? maybeAlias : null;
    const scoped = alias
      ? new RegExp(`\\b${alias}\\.org_id\\s*=\\s*(\\$1|\\w+\\.org_id)`).test(sql)    // a.org_id = $1 / = b.org_id
      : /(?<![.\w])org_id\s*=\s*(\$1|\w+\.org_id)/.test(sql);                      // bare org_id = $1
    if (!scoped) problems.push(alias ? `${table} (as ${alias})` : table);
  }
  return problems;
}

/** Every SQL statement the tools run against the sales tables, by a readable name. */
export function toolQueries(): Record<string, string> {
  const all: Record<string, string> = { SCHEMA_ROW_COUNTS_SQL };
  for (const [name, q] of Object.entries(BUSINESS_QUESTIONS)) all[`question ${name}`] = q.sql;
  for (const [name, c] of Object.entries(DESIGN_COMPARISONS)) all[`comparison ${name}`] = c.normalized;
  for (const [name, value] of Object.entries(orderQueries)) if (typeof value === "string") all[name] = value;
  return all;
}
