// Runs once in Node before the tests: a throwaway Postgres 17 in Docker that this test run owns.
// The tests reach it at TEST_DB (see vitest.config.ts). It is removed when the run ends.
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { migrate, readMigrations } from "../scripts/migrations";
import { TEST_DB } from "./test-db";

const CONTAINER = "learn-mcp-step-10-test-db";
const READY_TIMEOUT_MS = 60_000;

function docker(...args: string[]): string {
  return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function waitForPostgres(url: string): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    const client = new Client({ connectionString: url });
    client.on("error", () => {});
    try {
      await client.connect();
      await client.query("SELECT 1");
      await client.end();
      return;
    } catch (err) {
      await client.end().catch(() => {});
      if (Date.now() > deadline) throw new Error(`Postgres in Docker did not start: ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

async function run(url: string, fn: (c: Client) => Promise<unknown>): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await fn(client);
  } finally {
    await client.end();
  }
}

export default async function setup(): Promise<() => void> {
  try {
    docker("info", "--format", "{{.ServerVersion}}");
  } catch {
    throw new Error("Docker is not running. Start Docker Desktop, then run npm test again.");
  }
  try {
    docker("rm", "-f", CONTAINER); // a leftover from a run that was killed
  } catch {
    /* none */
  }
  docker("run", "-d", "--rm", "--name", CONTAINER, "-p", `${TEST_DB.port}:5432`, "-e", `POSTGRES_PASSWORD=${TEST_DB.password}`, "pgvector/pgvector:pg17");

  await waitForPostgres(TEST_DB.url("postgres"));
  // app: migrated like a real branch. runner: empty, for the migration-runner tests.
  await run(TEST_DB.url("postgres"), async (c) => {
    // The owner is an ordinary role that may create roles, like neondb_owner on Neon. A superuser
    // owner would hide bugs: superusers skip row-level security and every privilege check.
    await c.query(`CREATE ROLE app_owner LOGIN CREATEROLE PASSWORD '${TEST_DB.ownerPassword}'`);
    await c.query("CREATE DATABASE app OWNER app_owner");
    await c.query("CREATE DATABASE runner");
    // dedicated: a second tenant database, like the enterprise company's own Neon project.
    await c.query("CREATE DATABASE dedicated OWNER app_owner");
  });
  // pgvector: on Neon the owner may switch it on (migration 0008 does); here only the superuser can,
  // so it is switched on first and the migration's CREATE EXTENSION IF NOT EXISTS finds it there.
  for (const db of ["app", "dedicated", "runner"] as const) {
    await run(TEST_DB.url(db), (c) => c.query("CREATE EXTENSION IF NOT EXISTS vector"));
  }
  await run(TEST_DB.ownerUrl(), async (c) => {
    await migrate(c, readMigrations("db/migrations")); // creates the stockroom_app role too (0005)
    // Give the connector role a test password, as scripts/set-connector-password.ts does on Neon.
    await c.query(`ALTER ROLE stockroom_app PASSWORD '${TEST_DB.connectorPassword}'`);
  });
  // The same numbered migrations on the dedicated database, as npm run db:migrate:all does on Neon.
  await run(TEST_DB.ownerUrl("dedicated"), (c) => migrate(c, readMigrations("db/migrations")));

  return () => {
    try {
      docker("rm", "-f", CONTAINER);
    } catch {
      /* already gone */
    }
  };
}
