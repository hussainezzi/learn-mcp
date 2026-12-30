// The policy search itself, with no Worker-only imports, so the server (src/policy-tools.ts) and the
// eval script (scripts/eval-retrieval.ts) run exactly the same query.
import type { DbRunner } from "./sales-tools";
import { type Embedder, EMBEDDING_MODEL, TEST_MODEL, toPgVector } from "./embed";

/**
 * The lowest similarity (1 - cosine distance) that still counts as "the policies cover this", per model.
 * Below it the search abstains. bge-m3's value is set from the question set (evals/retrieval.json).
 */
export const THRESHOLDS: Record<string, number> = { [EMBEDDING_MODEL]: 0.45, [TEST_MODEL]: 0.3 };
const POLICY_RESULTS = 3;

export interface PolicyHit { title: string; file: string; line: number; content: string; similarity: number }

/** The nearest passages for this company and this model, best first. */
export async function nearestPassages(runDb: DbRunner, orgId: string, embedder: Embedder, question: string, limit = POLICY_RESULTS): Promise<PolicyHit[]> {
  const [vector] = await embedder.embed([question]);
  return runDb(async (db) => (await db.query<PolicyHit>(
    `SELECT d.title, d.file, p.line, p.content,
            round((1 - (p.embedding <=> $2::vector))::numeric, 3)::float8 AS similarity
       FROM sales.policy_passages p
       JOIN sales.policy_documents d ON d.org_id = p.org_id AND d.document_id = p.document_id
      WHERE p.org_id = $1 AND p.embedding_model = $3       -- this company, and only vectors from the same model
      ORDER BY p.embedding <=> $2::vector                 -- nearest first (an index can serve this order)
      LIMIT $4`,
    [orgId, toPgVector(vector), embedder.model, limit])).rows);
}

