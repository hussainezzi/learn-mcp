import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";

// Create Better Auth's tables in the test database before any test runs.
const { AUTH_DB, TEST_MIGRATIONS } = env as unknown as { AUTH_DB: D1Database; TEST_MIGRATIONS: D1Migration[] };
await applyD1Migrations(AUTH_DB, TEST_MIGRATIONS);
