import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-08",
    compatibilityDate: "2026-12-29",
    // `import * as entrypoint` lets defineConfig infer the Worker's types; cf only reads its path.
    entrypoint,
    observability: {
      enabled: true,
    },
    env: {
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-08.hussainezzi03-5ba.workers.dev"),
      AUTH_DB: bindings.d1({
        name: "learn-mcp-step-08-auth",
        id: "c592ff65-80d2-4758-99de-911a71fa0c88",
      }),
      // Workers KV: a short-lived cache of each company's settings, under org:<orgId>:settings.
      SETTINGS_CACHE: bindings.kv({ id: "90558273ab44481cafd37f3065446af0" }),
      // Workers AI: runs the bge-m3 embedding model (src/embed.ts) for search by meaning.
      AI: bindings.ai(),
      // Secrets: values come from .dev.vars locally and from Cloudflare secrets in production.
      BETTER_AUTH_SECRET: bindings.secret(),
      // Postgres through Hyperdrive: a pool of connections to the step-08 Neon branch, as the
      // least-privilege stockroom_app role, with query caching off (created with cf hyperdrive create).
      HYPERDRIVE: bindings.hyperdrive({
        id: "5ce5dd5408254bfb87650c08a3fc25fa", // the Hyperdrive config's ID (not a secret)
        // Local `cf dev` connects straight to the step-08-dev branch instead. The string holds a
        // password, so it comes from the environment (HYPERDRIVE_LOCAL_URL), never from this file.
        dev: { connectionString: process.env.HYPERDRIVE_LOCAL_URL },
      }),
      // The enterprise company's OWN database (a separate Neon project), through its own Hyperdrive
      // config with caching off. The tenants table (D1) names this binding for that company only.
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
        id: "3ae39291938c4c34a3cdeabf2b94a6b5", // its own Hyperdrive config (not a secret)
        dev: { connectionString: process.env.HYPERDRIVE_ENTERPRISE_LOCAL_URL },
      }),
    },
  },
});
