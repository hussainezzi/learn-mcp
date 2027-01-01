// npm run db:connector-password: gives the stockroom_app role (migration 0005) its password.
//
// Connects as the owner with DATABASE_URL (from the environment, or .dev.vars) and sets the password
// to CONNECTOR_PASSWORD (also from .dev.vars). The password is sent to Postgres as a query parameter
// and is never printed or logged. Run it once per branch:
//   npm run db:connector-password                                              (dev: DATABASE_URL)
//   $env:DATABASE_URL = "<step-11 owner URL>"; npm run db:connector-password   (production)
import { Client } from "pg";
import { databaseUrl, devVar } from "./database-url";

const ownerUrl = databaseUrl();                // connect as the owner, who is allowed to alter roles
const password = devVar("CONNECTOR_PASSWORD"); // the new password, read from .dev.vars

const client = new Client({ connectionString: ownerUrl }); // one connection, closed in finally
client.on("error", (err) => console.error("Postgres connection error:", err.message));

try {
  await client.connect();
  // ALTER ROLE ... PASSWORD can't take a $1 placeholder, so we let the server build the statement:
  // format('... %L', $1) returns the text with $1 turned into a safely escaped SQL string literal.
  const { rows } = await client.query<{ sql: string }>(
    "SELECT format('ALTER ROLE stockroom_app PASSWORD %L', $1::text) AS sql", // %L = quoted literal
    [password], // the value travels as a parameter, not pasted into our SQL text
  );
  await client.query(rows[0].sql); // run the built statement; its text holds the password, so no logging
  console.log(`Set the stockroom_app password on ${new URL(ownerUrl).host}.`); // the host only
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1; // makes npm report the failure
} finally {
  await client.end();
}
