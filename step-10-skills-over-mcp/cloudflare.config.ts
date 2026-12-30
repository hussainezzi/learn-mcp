import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-10",
    compatibilityDate: "2026-12-30",
    // `import * as entrypoint` lets defineConfig infer the Worker's types; cf only reads its path.
    entrypoint,
    observability: {
      enabled: true,
    },
    env: {
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-10.hussainezzi03-5ba.workers.dev"),
      AUTH_DB: bindings.d1({
        name: "learn-mcp-step-10-auth",
        id: "013e4313-8ae4-4836-9b8d-5c2c6f900f47",
      }),
      // Workers KV: a short-lived cache of each company's settings, under org:<orgId>:settings.
      SETTINGS_CACHE: bindings.kv({ id: "fc0ef206e49148cc84888dee2fb28caf" }),
      // Workers AI: runs the bge-m3 embedding model (src/embed.ts) for search by meaning.
      AI: bindings.ai(),
      // Secrets: values come from .dev.vars locally and from Cloudflare secrets in production.
      BETTER_AUTH_SECRET: bindings.secret(),
      // Postgres through Hyperdrive: a pool of connections to the step-10 Neon branch, as the
      // least-privilege stockroom_app role, with query caching off (created with cf hyperdrive create).
      HYPERDRIVE: bindings.hyperdrive({
        id: "febc333fdb114af2b56e5e435ab79432", // the Hyperdrive config's ID (not a secret)
        // Local `cf dev` connects straight to the step-10-dev branch instead. The string holds a
        // password, so it comes from the environment (HYPERDRIVE_LOCAL_URL), never from this file.
        dev: { connectionString: process.env.HYPERDRIVE_LOCAL_URL },
      }),
      // The enterprise company's OWN database (a separate Neon project), through its own Hyperdrive
      // config with caching off. The tenants table (D1) names this binding for that company only.
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
        id: "ea745b8eb97348d9a617dff1f7ef7842", // its own Hyperdrive config (not a secret)
        dev: { connectionString: process.env.HYPERDRIVE_ENTERPRISE_LOCAL_URL },
      }),
    },
  },
});
