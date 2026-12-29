// npm run explain:search
//   Shows how Postgres runs the policy search on step-09-dev, as the server's own stockroom_app role
//   (so row-level security applies, exactly as in production). It runs EXPLAIN ANALYZE three times:
//   1. the real search, as the planner chooses;
//   2. the real search with full-table reads switched off;
//   3. the same kind of search on a throwaway table of 5,000 random vectors with an HNSW index, to show
//      what changes at a bigger size. The table is TEMP: it vanishes when the connection closes.
//   The question vector is one of the company's own stored passages, so no Workers AI call is needed.
import { forTenant, withDb, type Queryable } from "../src/db";
import { EMBEDDING_MODEL } from "../src/embed";
import { devVar } from "./database-url";

const ORG_ID = "dev-distributor";
const url = devVar("HYPERDRIVE_LOCAL_URL"); // the connector role, never the owner

// The same query as nearestPassages in src/policy-search.ts (without the join to document titles).
const SEARCH = `
  EXPLAIN (ANALYZE, COSTS OFF, SUMMARY ON)
  SELECT p.line, p.embedding <=> $3::vector AS distance
    FROM sales.policy_passages p
   WHERE p.org_id = $1 AND p.embedding_model = $2
   ORDER BY p.embedding <=> $3::vector
   LIMIT 3`;

const BIG_ROWS = 5000;
const BIG_TABLE = `
  CREATE TEMP TABLE big_passages ON COMMIT DROP AS
  SELECT i AS line, (SELECT array_agg(random() - 0.5)::vector(1024) FROM generate_series(1, 1024) WHERE i > 0) AS embedding
    FROM generate_series(1, ${BIG_ROWS}) AS i`;
const BIG_SEARCH = `
  EXPLAIN (ANALYZE, COSTS OFF, SUMMARY ON)
  SELECT line FROM big_passages ORDER BY embedding <=> $1::vector LIMIT 3`;

/** Prints a plan, with the 1,024-number vector shortened so the plan stays readable. */
async function show(tx: Queryable, sql: string, params: unknown[]): Promise<void> {
  const rows = (await tx.query<{ "QUERY PLAN": string }>(sql, params)).rows;
  for (const r of rows) console.log("   " + r["QUERY PLAN"].replace(/'\[[^']*\]'/, "'[…1024 numbers…]'"));
}

await withDb(url, (db) => forTenant(db, ORG_ID, async (tx) => {
  const count = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM sales.policy_passages");
  console.log(`Passages this company can see: ${count.rows[0].n}\n`);

  // The "question": one stored passage's vector, passed in as a parameter like the real search does.
  const vector = (await tx.query<{ v: string }>("SELECT embedding::text AS v FROM sales.policy_passages LIMIT 1")).rows[0].v;

  console.log("1. The real search, as the planner chooses:");
  await show(tx, SEARCH, [ORG_ID, EMBEDDING_MODEL, vector]);

  await tx.query("SET LOCAL enable_seqscan = off"); // for this transaction only
  console.log("\n2. The real search, full-table reads switched off:");
  await show(tx, SEARCH, [ORG_ID, EMBEDDING_MODEL, vector]);

  await tx.query("SET LOCAL enable_seqscan = on");
  await tx.query(BIG_TABLE);
  await tx.query("ANALYZE big_passages");
  console.log(`\n3a. ${BIG_ROWS} random vectors, no vector index:`);
  await show(tx, BIG_SEARCH, [vector]);
  const started = Date.now();
  await tx.query("CREATE INDEX ON big_passages USING hnsw (embedding vector_cosine_ops)");
  console.log(`\n3b. The same, with an HNSW index (built in ${Date.now() - started} ms):`);
  await show(tx, BIG_SEARCH, [vector]);
}));
