/**
 * Deterministic local embedder (feature hashing of unigrams + bigrams into 1536 dims, L2-normalized).
 *
 * It keeps pgvector search real, offline and reproducible for demos, tests and evals. To use a hosted
 * embedding model, implement `Embedder` and keep EMBEDDING_DIM in step with the vector(1536) column.
 */
export const EMBEDDING_DIM = 1536;

export interface Embedder {
  embed(text: string): number[];
}

const STOP = new Set(
  "a an the and or of to in on for with is are was were be been it this that my our your i we you me us at by from as not no but can't cant".split(" "),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_\-. ]+/g, " ")
    .split(/[\s.]+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class HashingEmbedder implements Embedder {
  embed(text: string): number[] {
    const v = new Array<number>(EMBEDDING_DIM).fill(0);
    const toks = tokenize(text);
    const feats = [...toks, ...toks.slice(1).map((t, i) => `${toks[i]}_${t}`)];
    for (const f of feats) {
      const h = fnv1a(f);
      v[h % EMBEDDING_DIM]! += h & 0x80000000 ? -1 : 1;
    }
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / norm);
  }
}

export const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);
