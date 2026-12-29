import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "pg";

/** A numbered SQL file: 0000_name.sql, 0001_name.sql, ... applied once, in name order. */
export interface Migration {
  filename: string;
  sql: string;
  checksum: string;
}

const FILE_PATTERN = /^\d{4}_[a-z0-9_]+\.sql$/;

export function readMigrations(dir: string): Migration[] {
  return readdirSync(dir)
    .filter((f) => FILE_PATTERN.test(f))
    .sort()
    .map((filename) => {
      const sql = readFileSync(join(dir, filename), "utf8");
      return { filename, sql, checksum: createHash("sha256").update(sql).digest("hex") };
    });
}

/**
 * Applies every migration that hasn't run yet, each in its own transaction, and records it in
 * public.schema_migrations with a checksum. If a file that already ran was edited since, it stops:
 * change a table with a new numbered migration, never by editing an old one.
 * Returns the filenames it applied.
 */
export async function migrate(client: Client, migrations: Migration[]): Promise<string[]> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      filename   text PRIMARY KEY,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
  const { rows } = await client.query<{ filename: string; checksum: string }>(
    "SELECT filename, checksum FROM public.schema_migrations",
  );
  const applied = new Map(rows.map((r) => [r.filename, r.checksum]));

  for (const m of migrations) {
    const old = applied.get(m.filename);
    if (old !== undefined && old !== m.checksum) {
      throw new Error(`${m.filename} was edited after it was applied. Add a new numbered migration instead.`);
    }
  }

  const ran: string[] = [];
  for (const m of migrations.filter((m) => !applied.has(m.filename))) {
    await client.query("BEGIN");
    try {
      await client.query(m.sql);
      await client.query("INSERT INTO public.schema_migrations (filename, checksum) VALUES ($1, $2)", [m.filename, m.checksum]);
      await client.query("COMMIT");
      ran.push(m.filename);
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(`${m.filename} failed and was rolled back: ${(err as Error).message}`);
    }
  }
  return ran;
}
