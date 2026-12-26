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
