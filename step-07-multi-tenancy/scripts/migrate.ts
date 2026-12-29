// npm run db:migrate: applies db/migrations/*.sql to DATABASE_URL (from the environment, or .dev.vars).
import { Client } from "pg";
import { databaseUrl } from "./database-url";
import { migrate, readMigrations } from "./migrations";

const url = databaseUrl();
const client = new Client({ connectionString: url });
client.on("error", (err) => console.error("Postgres connection error:", err.message));

try {
  await client.connect();
  console.log(`Migrating ${new URL(url).host} ...`); // the host only, never the password
  const ran = await migrate(client, readMigrations("db/migrations"));
  console.log(ran.length === 0 ? "Nothing to apply: the database is up to date." : `Applied: ${ran.join(", ")}`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
