import { existsSync, readFileSync } from "node:fs";

/**
 * Reads one setting by name: from the environment if it's set there, otherwise from the
 * git-ignored .dev.vars file (lines like NAME=value). Throws a clear error if it's in neither.
 */
export function devVar(name: string): string {
  const fromEnv = process.env[name]; // e.g. process.env.DATABASE_URL
  if (fromEnv) return fromEnv;
  if (existsSync(".dev.vars")) {
    const text = readFileSync(".dev.vars", "utf8"); // the whole file as one string
    // ^NAME\s*=\s*(.+)$ with the m flag: a line that starts with NAME=, capturing the rest of the line.
    const match = text.match(new RegExp(`^${name}\\s*=\\s*(.+)$`, "m"));
    // match[1] is the captured value; trim spaces and strip one pair of surrounding quotes.
    if (match) return match[1].trim().replace(/^["']|["']$/g, "");
  }
  throw new Error(`${name} is not set. Put it in .dev.vars or the environment.`);
}

/** The owner's connection string that the migration and seed scripts use (DATABASE_URL). */
export function databaseUrl(): string {
  return devVar("DATABASE_URL");
}
