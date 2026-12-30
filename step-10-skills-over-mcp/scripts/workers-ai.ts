// bge-m3 through the Workers AI REST API, for scripts that run on your machine (embed, eval:retrieval).
// The token and account ID come from .dev.vars.embed (git-ignored), never CLOUDFLARE_API_TOKEN, which cf
// would also pick up for deploys.
import { existsSync, readFileSync } from "node:fs";
import { checkVectors, EMBEDDING_MODEL, type Embedder } from "../src/embed";

const BATCH = 50; // texts per Workers AI request

/** A value from the environment, or from the git-ignored .dev.vars.embed file. */
function embedVar(name: string): string {
  if (process.env[name]) return process.env[name] as string;
  const text = existsSync(".dev.vars.embed") ? readFileSync(".dev.vars.embed", "utf8") : "";
  const value = text.match(new RegExp(`^${name}\\s*=\\s*(.+)$`, "m"))?.[1].trim().replace(/^["']|["']$/g, "");
  if (!value) throw new Error(`${name} is not set. Put it in .dev.vars.embed (see .dev.vars.example).`);
  return value;
}

/** bge-m3 through the Workers AI REST API, in batches. */
export function restEmbedder(): Embedder {
  const url = `https://api.cloudflare.com/client/v4/accounts/${embedVar("WORKERS_AI_ACCOUNT_ID")}/ai/run/${EMBEDDING_MODEL}`;
  const token = embedVar("WORKERS_AI_API_TOKEN");
  return {
    model: EMBEDDING_MODEL,
    async embed(texts) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const batch = texts.slice(i, i + BATCH);
        const res = await fetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ text: batch }),
        });
        if (!res.ok) throw new Error(`Workers AI refused the request: HTTP ${res.status}. Check the token's Workers AI permission.`);
        const body = (await res.json()) as { result?: { data?: unknown } };
        out.push(...checkVectors(body.result?.data, batch.length));
      }
      return out;
    },
  };
}

