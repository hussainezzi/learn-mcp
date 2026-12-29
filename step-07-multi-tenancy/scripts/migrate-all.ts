// npm run db:migrate:all: applies the same numbered migrations (db/migrations) to EVERY tenant
// database, shared and dedicated, so they never drift apart. Stops at the first failure, and
// reports each database's host only, never its password.
import { Client } from "pg";
import { devVar } from "./database-url";
import { migrate, readMigrations } from "./migrations";
import { TENANT_DATABASES } from "./tenant-databases";

const migrations = readMigrations("db/migrations");

for (const { label, ownerUrlVar } of TENANT_DATABASES) {
  const url = devVar(ownerUrlVar);
  const client = new Client({ connectionString: url });
  client.on("error", (err) => console.error("Postgres connection error:", err.message));
  try {
    await client.connect();
    const ran = await migrate(client, migrations);
    console.log(`${label} (${new URL(url).host}): ${ran.length === 0 ? "up to date" : `applied ${ran.join(", ")}`}`);
  } catch (err) {
    console.error(`${label}: ${(err as Error).message}`);
    process.exitCode = 1;
    break;
  } finally {
    await client.end();
  }
}
