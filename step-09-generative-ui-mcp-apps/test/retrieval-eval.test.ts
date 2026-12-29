// The retrieval question set in CI (book lesson 19.16), with the deterministic test embedder: no network,
// no Cloudflare login. It fails if either score drops below the baseline in evals/baseline.json, so a
// change to splitting, the query or the threshold that makes retrieval worse fails the build.
// The real model's scores come from npm run eval:retrieval (see NOTES.md).
import { describe, expect, it } from "vitest";
import { forTenant, withDb } from "../src/db";
import { testEmbedder } from "../src/embed";
import { nearestPassages, THRESHOLDS } from "../src/policy-search";
import { splitPolicy } from "../src/policy-split";
import { replaceDocument } from "../src/policy-store";
import { type EvalQuestion, scoreQuestions } from "../src/retrieval-eval";
import baseline from "../evals/baseline.json";
import evalSet from "../evals/retrieval.json";
import { DB } from "./tenancy/fixtures";

// Every policy file, as text, by "<company>/<file>" (Vite reads them at build time).
const files = import.meta.glob("../policies/*/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("the retrieval question set (test embedder)", () => {
  it("does not score below the recorded baseline", async () => {
    const run = Date.now();
    const orgFor = (company: string) => `eval-${company}-${run}`;
    for (const [path, text] of Object.entries(files)) {
      const [, company, file] = /policies\/([^/]+)\/([^/]+)$/.exec(path)!;
      const orgId = orgFor(company);
      await withDb(DB.DATABASE_URL, (db) => forTenant(db, orgId, (tx) => replaceDocument(tx, orgId, file, splitPolicy(text), testEmbedder)));
    }

    const score = await scoreQuestions(evalSet.questions as EvalQuestion[], THRESHOLDS[testEmbedder.model], (q) => {
      const orgId = orgFor(q.company);
      return nearestPassages((fn) => withDb(DB.DATABASE_URL, (db) => forTenant(db, orgId, fn)), orgId, testEmbedder, q.question);
    });

    console.info(`Retrieval (test embedder): found in top 3 ${score.found}/${score.answerable}, abstained ${score.abstained}/${score.offTopic}`);
    expect(score.answerable).toBe(10);
    expect(score.offTopic).toBe(2);
    expect(score.found).toBeGreaterThanOrEqual(baseline.testEmbedder.found);
    expect(score.abstained).toBeGreaterThanOrEqual(baseline.testEmbedder.abstained);
  });
});
