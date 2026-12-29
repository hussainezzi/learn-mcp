/**
 * Used only by `npx auth generate` to write the D1 migration. It mirrors the plugins in
 * src/auth.ts (which can't load outside a Worker), with a throwaway in-memory SQLite database
 * so the CLI knows the dialect. Keep its plugin list in step with src/auth.ts.
 */
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";

export const auth = betterAuth({
  database: new DatabaseSync(":memory:"),
  baseURL: "http://localhost:8787",
  basePath: "/api/auth",
  emailAndPassword: { enabled: true },
  plugins: [
    organization({ creatorRole: "admin" }),
    jwt(),
    mcp({ resource: "http://localhost:8787/mcp", loginPage: "/login", consentPage: "/consent" }),
    cimd({ fetchClientMetadataResource: fetch, metadataProfile: "mcp-2026-07-28" }),
  ],
});
