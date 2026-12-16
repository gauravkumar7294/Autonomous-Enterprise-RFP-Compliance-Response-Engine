import { config } from "../core/config.js";
import { query, toVector } from "../core/database.js";
import { embedOne } from "../core/llm.js";

/**
 * Hybrid retrieval: pgvector cosine ANN + Postgres full-text (BM25-style
 * ts_rank_cd), fused with Reciprocal Rank Fusion in a single SQL round-trip.
 * Expired / superseded policies are filtered out BEFORE ranking, so the
 * agent can never cite a 2023 policy that has expired.
 */

export interface RetrievedChunk {
  chunkId: string;
  docId: string;
  documentTitle: string;
  docType: string;
  version: string;
  sectionTitle: string | null;
  pageNumber: number | null;
  content: string;
  score: number;
  rerankScore?: number;
}

export type RetrievalMode = "hybrid" | "vector" | "keyword";

export interface RetrieveOptions {
  topK?: number;
  mode?: RetrievalMode;
  /** ISO date; defaults to today. Lets evals and audits replay "as of" a date. */
  asOf?: string;
  domains?: string[];
  /** Precomputed query embedding (evals cache these; tests stub them). */
  queryEmbedding?: number[];
  /** Evals only: disable the effective/expiry filter to measure stale-policy leakage. */
  ignoreValidity?: boolean;
}

const RRF_K = 60;

export async function retrieve(question: string, opts: RetrieveOptions = {}): Promise<RetrievedChunk[]> {
  const topK = opts.topK ?? config.RETRIEVE_TOP_K;
  const mode = opts.mode ?? "hybrid";
  const asOf = opts.asOf ?? new Date().toISOString().slice(0, 10);
  const candidates = topK * 3;
  const useVec = mode !== "keyword";
  const useKw = mode !== "vector";

  const embedding = useVec ? toVector(opts.queryEmbedding ?? (await embedOne(question))) : null;

  // $1 vector, $2 text, $3 asOf, $4 candidates, $5 topK, $6 domains, $7 ignoreValidity
  const filter = `
    d.status = 'INDEXED'
    AND ($7::boolean OR d.expires_at IS NULL OR d.expires_at > $3::date)
    AND ($7::boolean OR d.effective_at IS NULL OR d.effective_at <= $3::date)
    AND ($6::text[] IS NULL OR c.domain = ANY($6::text[]))`;

  const sql = `
    WITH vec AS (
      ${useVec ? `
      SELECT c.id, row_number() OVER (ORDER BY c.embedding <=> $1::vector) AS rk
      FROM document_chunks c JOIN knowledge_documents d ON d.id = c.doc_id
      WHERE ${filter}
      ORDER BY c.embedding <=> $1::vector
      LIMIT $4` : `SELECT NULL::uuid AS id, NULL::bigint AS rk WHERE $1::text IS NULL AND false`}
    ),
    kw AS (
      ${useKw ? `
      SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(c.search_vector, q) DESC) AS rk
      FROM document_chunks c JOIN knowledge_documents d ON d.id = c.doc_id,
           -- OR the question's lexemes together; AND-ing a full question matches almost nothing.
           LATERAL (SELECT NULLIF(replace(plainto_tsquery('english', $2)::text, '&', '|'), '')::tsquery AS q) tq
      WHERE q IS NOT NULL AND c.search_vector @@ q AND ${filter}
      ORDER BY ts_rank_cd(c.search_vector, q) DESC
      LIMIT $4` : `SELECT NULL::uuid AS id, NULL::bigint AS rk WHERE $2::text IS NULL AND false`}
    ),
    fused AS (
      SELECT id,
             COALESCE(1.0 / (${RRF_K} + vec.rk), 0) + COALESCE(1.0 / (${RRF_K} + kw.rk), 0) AS score
      FROM vec FULL OUTER JOIN kw USING (id)
    )
    SELECT c.id AS "chunkId", d.id AS "docId", d.title AS "documentTitle", d.doc_type AS "docType",
           d.version, c.section_title AS "sectionTitle", c.page_number AS "pageNumber",
           c.content, f.score::float8 AS score
    FROM fused f
    JOIN document_chunks c ON c.id = f.id
    JOIN knowledge_documents d ON d.id = c.doc_id
    ORDER BY f.score DESC
    LIMIT $5`;

  return query<RetrievedChunk>(sql, [embedding, question, asOf, candidates, topK, opts.domains ?? null, opts.ignoreValidity ?? false]);
}

/**
 * Cross-encoder rerank (Cohere). Without a key we keep fused order, which
 * is still a strong baseline — the eval suite quantifies the difference.
 */
export async function rerank(question: string, chunks: RetrievedChunk[], topN = config.RERANK_TOP_N): Promise<RetrievedChunk[]> {
  if (chunks.length === 0) return [];
  if (!config.COHERE_API_KEY) return chunks.slice(0, topN);

  const res = await fetch("https://api.cohere.com/v2/rerank", {
    method: "POST",
    headers: { Authorization: `Bearer ${config.COHERE_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.COHERE_RERANK_MODEL,
      query: question,
      documents: chunks.map((c) => `${c.documentTitle} — ${c.sectionTitle ?? ""}\n${c.content}`),
      top_n: topN,
    }),
  });
  if (!res.ok) {
    console.warn(`Cohere rerank failed (${res.status}); using fused order`);
    return chunks.slice(0, topN);
  }
  const body = (await res.json()) as { results: { index: number; relevance_score: number }[] };
  return body.results.flatMap((r): RetrievedChunk[] => {
    const c = chunks[r.index];
    return c ? [{ ...c, rerankScore: r.relevance_score }] : [];
  });
}
