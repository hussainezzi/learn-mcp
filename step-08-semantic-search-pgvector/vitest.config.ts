import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";
import { readMigrations } from "./scripts/migrations";
import { TEST_DB } from "./test/test-db";

// Tests run against a local D1 with the real Better Auth migrations applied (test/setup.ts),
// and a real Postgres 17 in Docker that the run owns (test/global-setup.ts), never a mock.
const migrations = await readD1Migrations("./migrations");

export default defineConfig({
  plugins: [
    cloudflareTest({
      config: true, // reads cloudflare.config.ts
      // No remote bindings: tests and CI never reach Cloudflare, so they need no network and no login.
      // The AI binding is never called in tests, because EMBEDDER below picks the test embedder.
      remoteBindings: false,
      miniflare: {
        // The Worker's HYPERDRIVE binding, in tests: the Docker Postgres as the least-privilege
        // stockroom_app role, so the tools run with exactly the rights they have in production.
        hyperdrives: {
          HYPERDRIVE: TEST_DB.connectorUrl(), // the shared tier
          HYPERDRIVE_ENTERPRISE: TEST_DB.connectorUrl("dedicated"), // a dedicated company's own database
        },
        bindings: {
          TEST_MIGRATIONS: migrations,
          // The deterministic test embedder (src/embed.ts), instead of bge-m3 on Workers AI.
          EMBEDDER: "test",
          // Test-only values: the tests call the Worker at https://example.com.
          BETTER_AUTH_URL: "https://example.com",
          BETTER_AUTH_SECRET: "test-secret-only-for-vitest-0123456789abcdef",
          // The superuser on the same database, for test setup and checks (it skips row-level security).
          DATABASE_URL: TEST_DB.url("app"),
          // The owner (app_owner), as on Neon: what the seed and migration scripts connect as.
          OWNER_DATABASE_URL: TEST_DB.ownerUrl(),
          // The dedicated database, as its owner (seeding) and as the superuser (checks).
          DEDICATED_OWNER_DATABASE_URL: TEST_DB.ownerUrl("dedicated"),
          DEDICATED_DATABASE_URL: TEST_DB.url("dedicated"),
          RUNNER_DATABASE_URL: TEST_DB.url("runner"),
          // The real migration files, read here in Node, for the runner tests inside the Worker.
          PG_MIGRATIONS: readMigrations("./db/migrations").map((m) => ({ ...m })),
        },
      },
    }),
  ],
  // 30s per test: the matrix and cross-tenant tests make dozens of real MCP calls each.
  test: { globalSetup: ["./test/global-setup.ts"], setupFiles: ["./test/setup.ts"], testTimeout: 30_000 },
});
