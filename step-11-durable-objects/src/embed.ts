// Embeddings: turning text into 1,024 numbers that capture what it means (book lessons 19.13 and 19.14).
// Questions and passages MUST be embedded by the same model: each model has its own "map" of meaning,
// so numbers from two different models can't be compared, even when the lists are the same length.

/** The model every passage, product description and question is embedded with. */
export const EMBEDDING_MODEL = "@cf/baai/bge-m3";
/** How many numbers bge-m3 returns per text; the vector(1024) columns in migration 0008 must match. */
export const DIMENSIONS = 1024;
/** The model name stored with test-embedder rows, so they are never compared with real ones. */
export const TEST_MODEL = "test-embedder";

/** Turns a list of texts into one vector each, in the same order. */
export interface Embedder {
  model: string;
  embed(texts: string[]): Promise<number[][]>;
}

/** Fails loudly unless there is one vector per text and every vector has exactly 1,024 real numbers. */
export function checkVectors(vectors: unknown, count: number): number[][] {
  if (!Array.isArray(vectors) || vectors.length !== count) {
    throw new Error(`Embedding failed: expected ${count} vectors, got ${Array.isArray(vectors) ? vectors.length : "none"}.`);
  }
  vectors.forEach((v, i) => {
    if (!Array.isArray(v) || v.length !== DIMENSIONS || !v.every((n) => typeof n === "number" && Number.isFinite(n))) {
      throw new Error(`Embedding failed: vector ${i + 1} does not have exactly ${DIMENSIONS} numbers.`);
    }
  });
  return vectors as number[][];
}

/** The real model, through the Worker's AI binding (Workers AI). */
export function workersAiEmbedder(ai: Ai): Embedder {
  return {
    model: EMBEDDING_MODEL,
    async embed(texts) {
      if (texts.length === 0) return [];
      const result = (await ai.run(EMBEDDING_MODEL, { text: texts })) as { data?: unknown };
      return checkVectors(result.data, texts.length);
    },
  };
}

// Common words that carry no meaning of their own, left out by the test embedder.
const STOP_WORDS = new Set(
  "a an and are as at be by can do does for from has have how i if in is it its may of on or our that the their this to we what when which who will with you your".split(" "),
);

/** Lower-cases, splits into words, drops common words and a trailing plural "s" ("returns" -> "return"). */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9%]+/)
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}

/** A small, stable hash of a word (FNV-1a), so the same word always lands in the same place. */
function hash(word: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * A deterministic stand-in for tests and CI: no network and no Cloudflare login. Each word adds 1 to
 * one of the 1,024 places, then the vector is scaled to length 1. Texts that share words come out
 * close; it knows nothing about meaning, so "refund" and "money back" are not close here.
 */
export const testEmbedder: Embedder = {
  model: TEST_MODEL,
  async embed(texts) {
    const vectors = texts.map((text) => {
      const v = new Array<number>(DIMENSIONS).fill(0);
      for (const w of words(text)) v[hash(w) % DIMENSIONS] += 1;
      const length = Math.hypot(...v) || 1;
      return v.map((n) => n / length);
    });
    return checkVectors(vectors, texts.length);
  },
};

/** The embedder for this Worker: the test one when EMBEDDER is "test" (tests and CI), otherwise bge-m3. */
export function embedderFor(env: { AI?: Ai; EMBEDDER?: string }): Embedder {
  if (env.EMBEDDER === "test") return testEmbedder;
  if (!env.AI) throw new Error("The AI binding is not configured on this server.");
  return workersAiEmbedder(env.AI);
}

/** A vector in pgvector's text form, '[0.1,0.2,...]', to pass as a query parameter with ::vector. */
export function toPgVector(vector: number[]): string {
  return `[${vector.join(",")}]`;
}
