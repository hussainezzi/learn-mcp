-- 0010: HNSW indexes for search by meaning (pgvector).
-- At today's size (about 16 rules per company) Postgres reads every row the company can see and
-- sorts them by distance: exact and well under a millisecond (npm run explain:search shows it).
-- An HNSW index is a graph of "nearby" vectors that finds the nearest ones without reading every row.
-- It starts to pay off at many thousands of rows per search; below that the planner ignores it.
-- vector_cosine_ops matches the <=> (cosine distance) operator the search uses.
-- Results from an HNSW index are approximate: it can, rarely, miss a true nearest row.
CREATE INDEX IF NOT EXISTS policy_passages_embedding_hnsw
  ON sales.policy_passages USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS products_description_embedding_hnsw
  ON sales.products USING hnsw (description_embedding vector_cosine_ops);
