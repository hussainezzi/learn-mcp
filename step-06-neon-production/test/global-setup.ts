// Runs once in Node before the tests: a throwaway Postgres 17 in Docker that this test run owns.
// The tests reach it at TEST_DB (see vitest.config.ts). It is removed when the run ends.
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { migrate, readMigrations } from "../scripts/migrations";
import { TEST_DB } from "./test-db";

const CONTAINER = "learn-mcp-step-06-test-db";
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
  docker("run", "-d", "--rm", "--name", CONTAINER, "-p", `${TEST_DB.port}:5432`, "-e", `POSTGRES_PASSWORD=${TEST_DB.password}`, "postgres:17");

  await waitForPostgres(TEST_DB.url("postgres"));
  // app: migrated like a real branch. runner: empty, for the migration-runner tests.
  await run(TEST_DB.url("postgres"), async (c) => {
    await c.query("CREATE DATABASE app");
    await c.query("CREATE DATABASE runner");
  });
  await run(TEST_DB.url("app"), (c) => migrate(c, readMigrations("db/migrations")));

  return () => {
    try {
      docker("rm", "-f", CONTAINER);
    } catch {
      /* already gone */
    }
  };
}
