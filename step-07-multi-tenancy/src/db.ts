import { Client, type QueryResultRow } from "pg";

/** Anything that can run a parameterized query: a pg Client in production and in tests. */
export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

/**
 * Opens one connection to Postgres for this request, runs `fn`, and always closes it.
 * A Worker can't keep connections between requests, so there is no pool here (Hyperdrive
 * pools them in step 6). The error listener matters: without it, a connection that drops
 * mid-request emits an unhandled 'error' event and crashes the request.
 */
export async function withDb<T>(connectionString: string, fn: (db: Queryable) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString });
  client.on("error", (err) => console.error("Postgres connection error:", err.message));
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch((err: Error) => console.error("Postgres close error:", err.message));
  }
}

/**
 * Runs `fn` inside one transaction on `db`: BEGIN, then fn, then COMMIT. If fn throws, ROLLBACK
 * undoes everything it wrote, so a half-finished write never stays in the database.
 */
export async function inTransaction<T>(db: Queryable, fn: (db: Queryable) => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  try {
    const result = await fn(db); // the work: every query in here belongs to the transaction
    await db.query("COMMIT");    // keep it all
    return result;
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {}); // undo it all (ignore a failure if the connection is gone)
    throw err;                                   // let the caller report the original error
  }
}

/**
 * Runs `fn` as one company, in one transaction (book lesson 19.9). Every tool's queries go through here:
 *   BEGIN
 *   SELECT set_config('app.tenant_id', <orgId>, true)   -- true: only until this transaction ends
 *   ...fn's queries, which row-level security limits to that company's rows...
 *   COMMIT (or ROLLBACK if fn throws)
 * The company must come from the verified token, never from a tool argument. Because the setting
 * ends with the transaction, a pooled connection (Hyperdrive) never carries it into another request.
 */
export async function forTenant<T>(db: Queryable, orgId: string, fn: (db: Queryable) => Promise<T>): Promise<T> {
  if (!orgId) throw new Error("forTenant needs a company ID"); // never run a tool query with no company
  return inTransaction(db, async (tx) => {
    await tx.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]); // a parameter, never pasted into SQL
    return fn(tx);
  });
}
