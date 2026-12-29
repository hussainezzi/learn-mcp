# Step 8: search by meaning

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
