import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { readMigrations } from "./scripts/migrations";
import { TEST_DB } from "./test/test-db";

// Tests run against a local D1 with the real Better Auth migrations applied (test/setup.ts),
// and a real Postgres 17 in Docker that the run owns (test/global-setup.ts), never a mock.
const migrations = await readD1Migrations("./migrations");

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: migrations,
          // Test-only values: the tests call the Worker at https://example.com.
          BETTER_AUTH_URL: "https://example.com",
          BETTER_AUTH_SECRET: "test-secret-only-for-vitest-0123456789abcdef",
          DATABASE_URL: TEST_DB.url("app"),
          RUNNER_DATABASE_URL: TEST_DB.url("runner"),
          // The real migration files, read here in Node, for the runner tests inside the Worker.
          PG_MIGRATIONS: readMigrations("./db/migrations").map((m) => ({ ...m })),
        },
      },
    }),
  ],
  test: { globalSetup: ["./test/global-setup.ts"], setupFiles: ["./test/setup.ts"] },
});
