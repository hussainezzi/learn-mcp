// npm run eval:retrieval [-- --threshold 0.55]
//   Runs evals/retrieval.json with the REAL model (bge-m3 on Workers AI) against the step-10-dev branch,
//   as the server's own stockroom_app role, so row-level security applies exactly as in production.
//   The two companies are the practice ones that npm run embed loaded: dev-distributor and dev-retailer.
//   Prints each question's top hit, the two scores, and where the threshold could sit.
import { readFileSync } from "node:fs";
import { forTenant, withDb } from "../src/db";
import { EMBEDDING_MODEL } from "../src/embed";
import { nearestPassages, THRESHOLDS } from "../src/policy-search";
import { type EvalQuestion, scoreQuestions } from "../src/retrieval-eval";
import { devVar } from "./database-url";
import { restEmbedder } from "./workers-ai";

const COMPANIES: Record<string, string> = { distributor: "dev-distributor", retailer: "dev-retailer" };
const flag = process.argv.indexOf("--threshold");
const threshold = flag > 0 ? Number(process.argv[flag + 1]) : THRESHOLDS[EMBEDDING_MODEL];
const { questions } = JSON.parse(readFileSync("evals/retrieval.json", "utf8")) as { questions: EvalQuestion[] };
const embedder = restEmbedder();
const url = devVar("HYPERDRIVE_LOCAL_URL"); // the connector role on step-10-dev, never the owner (which skips RLS on Neon)

const score = await scoreQuestions(questions, threshold, (q) => {
  const orgId = COMPANIES[q.company];
  return nearestPassages((fn) => withDb(url, (db) => forTenant(db, orgId, fn)), orgId, embedder, q.question, 10);
});

console.log(`Model ${EMBEDDING_MODEL}, threshold ${threshold}\n`);
for (const r of score.results) {
  const top = r.hits[0];
  const want = r.question.expect === "abstain" ? "abstain" : `${r.question.expect.file}:${r.question.expect.line}`;
  const rank = r.question.expect === "abstain" ? "" : (() => {
    const e = r.question.expect;
    const i = r.hits.findIndex((h) => h.file === e.file && h.line === e.line);
    return i < 0 ? " (expected not in top 10)" : ` (expected at #${i + 1}, ${r.hits[i].similarity})`;
  })();
  console.log(`${r.passed ? "PASS" : "FAIL"}  [${r.question.company}] ${r.question.question}`);
  console.log(`      want ${want}; top ${top.file}:${top.line} at ${top.similarity}${rank}`);
}

// Where the threshold can sit: above every off-topic question's best score, below every expected rule's score.
const expectedScores = score.results.filter((r) => r.question.expect !== "abstain").map((r) => {
  const e = r.question.expect as { file: string; line: number };
  return r.hits.find((h) => h.file === e.file && h.line === e.line)?.similarity ?? 0;
});
const offTopicBest = score.results.filter((r) => r.question.expect === "abstain").map((r) => r.hits[0].similarity);
console.log(`\nFound in top 3: ${score.found} of ${score.answerable}`);
console.log(`Abstained correctly: ${score.abstained} of ${score.offTopic}`);
console.log(`Lowest score of an expected rule: ${Math.min(...expectedScores)}; highest off-topic score: ${Math.max(...offTopicBest)}`);
if (score.found < score.answerable || score.abstained < score.offTopic) process.exitCode = 1;
