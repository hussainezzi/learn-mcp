// Scoring the retrieval question set (book lesson 19.16): did the expected rule come back in the top
// three, and did the search abstain when it should? Shared by npm run eval:retrieval (real model)
// and the CI test (test embedder), so both count exactly the same way.
import type { PolicyHit } from "./policy-search";

export type Expectation = { file: string; line: number } | "abstain";
export interface EvalQuestion { company: string; question: string; expect: Expectation }

export interface QuestionResult {
  question: EvalQuestion;
  hits: PolicyHit[];      // the nearest passages, before the threshold
  passed: boolean;
}

export interface EvalScore {
  found: number;          // answerable questions whose expected rule was in the top three (above the threshold)
  answerable: number;
  abstained: number;      // off-topic questions where the search correctly returned nothing
  offTopic: number;
  results: QuestionResult[];
}

/** Scores every question. `search` returns the nearest passages for that question's company. */
export async function scoreQuestions(
  questions: EvalQuestion[], threshold: number, search: (q: EvalQuestion) => Promise<PolicyHit[]>,
): Promise<EvalScore> {
  const results: QuestionResult[] = [];
  for (const q of questions) {
    const hits = await search(q);
    const kept = hits.filter((h) => h.similarity >= threshold).slice(0, 3);
    const expected = q.expect;
    const passed = expected === "abstain"
      ? kept.length === 0
      : kept.some((h) => h.file === expected.file && h.line === expected.line);
    results.push({ question: q, hits, passed });
  }
  const answerable = results.filter((r) => r.question.expect !== "abstain");
  const offTopic = results.filter((r) => r.question.expect === "abstain");
  return {
    found: answerable.filter((r) => r.passed).length,
    answerable: answerable.length,
    abstained: offTopic.filter((r) => r.passed).length,
    offTopic: offTopic.length,
    results,
  };
}
