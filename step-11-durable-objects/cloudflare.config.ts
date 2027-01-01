import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-11",
    compatibilityDate: "2026-12-31",
    // `import * as entrypoint` lets defineConfig infer the Worker's types; cf only reads its path.
    entrypoint,
    exports: {
      default: exports.worker(),
      // One UserState object per signed-in user, with SQLite-backed storage (src/user-state.ts).
      // The Worker reaches it through ctx.exports / exports.UserState, so no separate binding is needed.
      UserState: exports.durableObject({ storage: "sqlite" }),
    },
    observability: {
      enabled: true,
    },
    env: {
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-11.hussainezzi03-5ba.workers.dev"),
      AUTH_DB: bindings.d1({
        name: "learn-mcp-step-11-auth",
        id: "88d0364e-fe8d-4da9-8b9a-9a0a42e38b0b",
      }),
      // Workers KV: a short-lived cache of each company's settings, under org:<orgId>:settings.
      SETTINGS_CACHE: bindings.kv({ id: "6e37ed7a19b1456d87d4891bbf5c03ff" }),
      // Workers AI: runs the bge-m3 embedding model (src/embed.ts) for search by meaning.
      AI: bindings.ai(),
      // Secrets: values come from .dev.vars locally and from Cloudflare secrets in production.
      BETTER_AUTH_SECRET: bindings.secret(),
      // Postgres through Hyperdrive: a pool of connections to the step-11 Neon branch, as the
      // least-privilege stockroom_app role, with query caching off (created with cf hyperdrive create).
      HYPERDRIVE: bindings.hyperdrive({
        id: "0f512b3da01742bcb20876b4053ab9e9", // the Hyperdrive config's ID (not a secret)
        // Local `cf dev` connects straight to the step-11-dev branch instead. The string holds a
        // password, so it comes from the environment (HYPERDRIVE_LOCAL_URL), never from this file.
        dev: { connectionString: process.env.HYPERDRIVE_LOCAL_URL },
      }),
      // The enterprise company's OWN database (a separate Neon project), through its own Hyperdrive
      // config with caching off. The tenants table (D1) names this binding for that company only.
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
        id: "2d2b3f6a8d3e4e48a45e17b78b143e96", // its own Hyperdrive config (not a secret)
        dev: { connectionString: process.env.HYPERDRIVE_ENTERPRISE_LOCAL_URL },
      }),
    },
  },
});
