import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run against a local D1 with the real Better Auth migrations applied (test/setup.ts).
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
        },
      },
    }),
  ],
  test: { setupFiles: ["./test/setup.ts"] },
});
