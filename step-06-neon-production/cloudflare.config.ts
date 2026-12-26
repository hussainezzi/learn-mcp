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
      // Temporary: the step-06 Neon branch, until the server moves to Hyperdrive (instruction 3).
      DATABASE_URL: bindings.secret(),
    },
  },
});
