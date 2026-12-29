import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-07",
    compatibilityDate: "2026-12-29",
    // `import * as entrypoint` lets defineConfig infer the Worker's types; cf only reads its path.
    entrypoint,
    observability: {
      enabled: true,
    },
    env: {
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-07.hussainezzi03-5ba.workers.dev"),
      AUTH_DB: bindings.d1({
        name: "learn-mcp-step-07-auth",
        id: "9297bfa8-ebcc-4327-b44e-d20f7e43090c",
      }),
      // Workers KV: a short-lived cache of each company's settings, under org:<orgId>:settings.
      SETTINGS_CACHE: bindings.kv({ id: "40fec090727e4e9fbcb658ac2d4d998c" }),
      // Secrets: values come from .dev.vars locally and from Cloudflare secrets in production.
      BETTER_AUTH_SECRET: bindings.secret(),
      // Postgres through Hyperdrive: a pool of connections to the step-07 Neon branch, as the
      // least-privilege stockroom_app role, with query caching off (created with cf hyperdrive create).
      HYPERDRIVE: bindings.hyperdrive({
        id: "a5626c09457943d0881c6d8a10567deb", // the Hyperdrive config's ID (not a secret)
        // Local `cf dev` connects straight to the step-07-dev branch instead. The string holds a
        // password, so it comes from the environment (HYPERDRIVE_LOCAL_URL), never from this file.
        dev: { connectionString: process.env.HYPERDRIVE_LOCAL_URL },
      }),
      // The enterprise company's OWN database (a separate Neon project), through its own Hyperdrive
      // config with caching off. The tenants table (D1) names this binding for that company only.
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
        id: "050ffda32a7943ff85c88e5c11a93dfb", // its own Hyperdrive config (not a secret)
        dev: { connectionString: process.env.HYPERDRIVE_ENTERPRISE_LOCAL_URL },
      }),
    },
  },
});
