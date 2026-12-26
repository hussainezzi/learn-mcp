import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-06",
    compatibilityDate: "2026-12-26",
    // `import * as entrypoint` lets defineConfig infer the Worker's types; cf only reads its path.
    entrypoint,
    observability: {
      enabled: true,
    },
    env: {
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-06.hussainezzi03-5ba.workers.dev"),
      AUTH_DB: bindings.d1({
        name: "learn-mcp-step-06-auth",
        id: "0a63714f-d1e6-47f2-bd89-33ce55643663",
      }),
      // Secrets: values come from .dev.vars locally and from Cloudflare secrets in production.
      BETTER_AUTH_SECRET: bindings.secret(),
      // Postgres through Hyperdrive: a pool of connections to the step-06 Neon branch, as the
      // least-privilege stockroom_app role, with query caching off (created with cf hyperdrive create).
      HYPERDRIVE: bindings.hyperdrive({
        id: "7c467eef4ef4485390717dac11e4ec82", // the Hyperdrive config's ID (not a secret)
        // Local `cf dev` connects straight to the step-06-dev branch instead. The string holds a
        // password, so it comes from the environment (HYPERDRIVE_LOCAL_URL), never from this file.
        dev: { connectionString: process.env.HYPERDRIVE_LOCAL_URL },
      }),
    },
  },
});
