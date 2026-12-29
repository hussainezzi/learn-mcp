Live URL: https://learn-mcp-step-08.hussainezzi03-5ba.workers.dev/mcp

# Step 8: search by meaning

## Tested on the deployed server

Two people, in two companies, asked the same kinds of questions on 30 December 2026:

| Account | Company | Client | Database | Policies |
|---|---|---|---|---|
| hussainezzi03@gmail.com | Hussain's company | Claude | shared tier (row-level security) | distributor |
| aiwithezzi@gmail.com | AI with Ezzi's company | ChatGPT | its own dedicated database | retailer |

| Test | Claude (Hussain's company) | ChatGPT (AI with Ezzi's company) |
|---|---|---|
| A policy question in the user's own words | "13% off a big order?" Needs the sales manager's approval (discounts, line 6): [01](01-claude-policy.png) | "How much extra off with a loyalty card?" 3% (discounts, line 9): [05](05-chatgpt-policy.png) |
| A question the policies don't answer | Maternity leave: not covered, nothing made up: [02](02-claude-not-covered.png) | Maternity leave: not covered, nothing made up: [06](06-chatgpt-not-covered.png) |
| Product search by meaning | "Rice that won't go sticky for a big wedding" found Sella Rice 10kg: [03](03-claude-product.png) | Sella Rice 10kg: [07](07-chatgpt-product.png) |
| The same question, each company's own rule | "Brand new shop 12% off?" At most **5%** (line 8): [04](04-claude-same-question.png) | At most **2%** (line 8): [08](08-chatgpt-same-question.png) |

- The first time, both clients answered the rice question from general knowledge without calling `find_products`. Asking "which of **our** products" made Claude call it; ChatGPT needed the connector picked and the tool named. A tool description can't force a client to call it.

## Measuring retrieval

The question set is [evals/retrieval.json](evals/retrieval.json): 12 questions, 6 per company (5 the policies answer, worded the way a shopkeeper would ask, and 1 off-topic).

**Real model (bge-m3), `npm run eval:retrieval`, 29 December 2026:**
- Found in the top three: **9 of 10**.
- Abstained correctly: **2 of 2**.

| Threshold | Found in top 3 | Abstained |
|---|---|---|
| 0.40 | 9 of 10 | 2 of 2 |
| 0.45 (chosen) | 9 of 10 | 2 of 2 |
| 0.55 | 9 of 10 | 2 of 2 |
| 0.60 | 6 of 10 | 2 of 2 |

- **Why 0.45:** the off-topic questions scored at most 0.36, and every rule found in the top three scored at least 0.58. 0.45 sits in the middle of that gap.
- **The one miss:** "Can a shopper use their loyalty card on top of the Eid sale price?" should find retailer discounts.md line 10, "never combined with a seasonal promotion". It came 9th. The model didn't link "Eid sale" with "seasonal promotion". I kept the miss rather than rewording the question to pass.

**In CI** ([.github/workflows/step-08.yml](../.github/workflows/step-08.yml)), the same set runs with the offline test embedder, which scores 4 of 10 found and 2 of 2 abstained. It matches shared words only, not meaning. The build fails if either number drops below [evals/baseline.json](evals/baseline.json).

**Search by words beside search by meaning**, for 3 product-code questions ("the 950g pack", "the 800g one", "the 10kg bag of rice"): both methods ranked the right product first all 3 times. Hybrid search would add nothing here, so it was not added.

## Indexes and cost

**Does a search use a vector index at this size?** No. `npm run explain:search` runs EXPLAIN ANALYZE on the real search as the server's own role, on step-08-dev, 30 December 2026:

| Case | What Postgres did | Time |
|---|---|---|
| Real search, 16 rules for the company | Read the company's rows and sorted them by distance (`Seq Scan`, then `top-N heapsort`) | 0.10 ms |
| Same, full-table reads switched off | Used the company key (`policy_passages_pkey`), still not the vector index | 0.10 ms |
| 5,000 random vectors, no vector index | Read all 5,000 and sorted them | 17 ms |
| 5,000 random vectors, HNSW index | `Index Scan using … Order By: embedding <=> …`, read only 3 | 5 ms (index took 5 s to build) |

- Migration [0010_hnsw_index.sql](db/migrations/0010_hnsw_index.sql) adds an HNSW index on passages and on product descriptions, on all three databases.
- **When it starts to matter:** every search is for one company, so what counts is the number of rows one company has, not the total. Reading every row is exact and stays under a few milliseconds up to a few thousand rows. HNSW pays off from roughly 10,000 rows per company. Its results are approximate (it can, rarely, miss a true nearest row), and it is slower to write to.
- With many companies sharing one table, the company filter runs after the index. pgvector 0.8 (we have 0.8.7) can keep searching until it finds enough rows (`hnsw.iterative_scan`), so turn that on when one company's rows are a small part of a big table.

**Cost per thousand passages** (measured: a stored passage averages 4,247 bytes, of which 4,100 are the 1,024 numbers and about 74 the text):
- **Storage:** about 4.2 MB per thousand passages, plus about the same again for the HNSW index, so roughly 8 MB. Neon's free 0.5 GB holds about 60,000 passages.
- **Workers AI (bge-m3, $0.012 per million tokens, 1,075 neurons per million tokens):** a rule is about 20 tokens, so a thousand passages are about 20,000 tokens: **about $0.0002**, or 22 neurons. Each question costs about the same as one passage.
- The free 10,000 neurons a day cover about 9 million tokens: roughly 450,000 passages, or about 600,000 questions, a day.

## Reflection

- **Learned:** the server can now search policies by meaning, not exact words, and always says which rule and line the answer came from. When the policies don't cover something, it says so instead of guessing.
- **Hard:** getting the apps to use the product search: at first they answered the rice question from their own knowledge.
- **Next:** showing results as visual cards and tables inside Claude and ChatGPT, in step 9.
