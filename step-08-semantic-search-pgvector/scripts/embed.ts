// npm run embed -- <orgId> <policy folder> [database]
//   Splits every policies/<folder>/*.md into one passage per rule, embeds the passages and the company's
//   product descriptions with bge-m3, and loads them for that company, one document per transaction.
//   [database] is the company's Hyperdrive binding: HYPERDRIVE (shared tier, the default),
//   HYPERDRIVE_ENTERPRISE (its own database), or "dev" for the step-08-dev branch.
//
// It runs on your machine, so it reaches Workers AI over its REST API with an API token, read from
// .dev.vars.embed (git-ignored) as WORKERS_AI_API_TOKEN and WORKERS_AI_ACCOUNT_ID. Not CLOUDFLARE_API_TOKEN:
// cf would pick that name up and use it for deploys too. EMBEDDER=test uses the offline test embedder.
import { readdirSync, readFileSync } from "node:fs";
import { Client } from "pg";
import { testEmbedder } from "../src/embed";
import { splitPolicy } from "../src/policy-split";
import { embedProducts, replaceDocument } from "../src/policy-store";
import { devVar } from "./database-url";
import { TENANT_DATABASES } from "./tenant-databases";
import { restEmbedder } from "./workers-ai";

/** The owner's connection string for the chosen database (migration-script rights, from .dev.vars). */
function ownerUrl(database: string): string {
  if (database === "dev") return devVar("DATABASE_URL");
  const entry = TENANT_DATABASES.find((d) => d.binding === database);
  if (!entry) throw new Error(`Unknown database "${database}". Use ${TENANT_DATABASES.map((d) => d.binding).join(", ")} or dev.`);
  return devVar(entry.ownerUrlVar);
}

const [orgId, folder, database = "HYPERDRIVE"] = process.argv.slice(2);
if (!orgId || !folder) {
  console.error("Usage: npm run embed -- <orgId> <policy folder: distributor | retailer> [HYPERDRIVE | HYPERDRIVE_ENTERPRISE | dev]");
  process.exit(1);
}

const embedder = process.env.EMBEDDER === "test" ? testEmbedder : restEmbedder();
const files = readdirSync(`policies/${folder}`).filter((f) => f.endsWith(".md")).sort();
const client = new Client({ connectionString: ownerUrl(database) });
client.on("error", (err) => console.error("Postgres connection error:", err.message));

/** One transaction as the company: row-level security (forced, even for the owner) sees only its rows. */
async function asCompany<T>(fn: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    const result = await fn();
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  }
}

try {
  await client.connect();
  for (const file of files) {
    const doc = splitPolicy(readFileSync(`policies/${folder}/${file}`, "utf8"));
    const { version, passages } = await asCompany(() => replaceDocument(client, orgId, file, doc, embedder));
    console.log(`${file}: ${passages} passages, version ${version}`);
  }
  const products = await asCompany(() => embedProducts(client, orgId, embedder));
  console.log(`Product descriptions embedded: ${products} (model ${embedder.model})`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
