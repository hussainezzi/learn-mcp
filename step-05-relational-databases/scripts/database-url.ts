import { existsSync, readFileSync } from "node:fs";

/** DATABASE_URL from the environment, or from the git-ignored .dev.vars. */
export function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (existsSync(".dev.vars")) {
    const match = readFileSync(".dev.vars", "utf8").match(/^DATABASE_URL\s*=\s*(.+)$/m);
    if (match) return match[1].trim().replace(/^["']|["']$/g, "");
  }
  throw new Error("DATABASE_URL is not set. Put it in .dev.vars or the environment.");
}
