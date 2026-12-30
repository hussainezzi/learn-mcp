// Writing policy passages and product embeddings for ONE company. Every function here expects to run
// inside that company's transaction (forTenant in src/db.ts, or the embed script's own BEGIN +
// set_config), so row-level security limits every read and write to that company's rows.
import type { Queryable } from "./db";
import { type Embedder, toPgVector } from "./embed";
import type { PolicyDocument } from "./policy-split";

/**
 * Replaces the company's document `file` with `doc`: embeds every passage, deletes the old version
 * (its passages go with it, ON DELETE CASCADE), and inserts the new one with version + 1.
 * Run it inside one transaction, so a failure leaves the old version in place.
 */
export async function replaceDocument(
  db: Queryable, orgId: string, file: string, doc: PolicyDocument, embedder: Embedder,
): Promise<{ version: number; passages: number }> {
  const vectors = await embedder.embed(doc.passages.map((p) => p.content)); // before any write: a failure here changes nothing
  const old = await db.query<{ version: number }>(
    "DELETE FROM sales.policy_documents WHERE org_id = $1 AND file = $2 RETURNING version", [orgId, file]);
  const version = (old.rows[0]?.version ?? 0) + 1;
  const { rows } = await db.query<{ document_id: string }>(
    `INSERT INTO sales.policy_documents (org_id, title, file, version, embedding_model)
     VALUES ($1, $2, $3, $4, $5) RETURNING document_id`, [orgId, doc.title, file, version, embedder.model]);
  for (const [i, p] of doc.passages.entries()) {
    await db.query(
      `INSERT INTO sales.policy_passages (org_id, document_id, line, content, embedding, embedding_model)
       VALUES ($1, $2, $3, $4, $5::vector, $6)`,
      [orgId, rows[0].document_id, p.line, p.content, toPgVector(vectors[i]), embedder.model]);
  }
  return { version, passages: doc.passages.length };
}

/** Embeds every product description the company has, so find_products can search them. Returns how many. */
export async function embedProducts(db: Queryable, orgId: string, embedder: Embedder): Promise<number> {
  const { rows } = await db.query<{ product_id: string; description: string }>(
    "SELECT product_id, description FROM sales.products WHERE org_id = $1 AND description IS NOT NULL ORDER BY product_id", [orgId]);
  const vectors = await embedder.embed(rows.map((r) => r.description));
  for (const [i, r] of rows.entries()) {
    await db.query("UPDATE sales.products SET description_embedding = $3::vector WHERE org_id = $1 AND product_id = $2",
      [orgId, r.product_id, toPgVector(vectors[i])]);
  }
  return rows.length;
}
