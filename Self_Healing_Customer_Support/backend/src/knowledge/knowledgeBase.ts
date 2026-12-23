/**
 * Hybrid retrieval over SOPs and known issues: pgvector cosine similarity blended with Postgres
 * full-text rank. The in-memory implementation mirrors the scoring for tests and evals.
 */
import { query, toVector } from "../core/database.js";
import { KNOWN_ISSUES, SOP_DOCS, type KnownIssueDoc, type SopDoc } from "./corpus.js";
import { cosine, HashingEmbedder, tokenize, type Embedder } from "./embedder.js";

export type SopHit = SopDoc & { score: number };
export type KnownIssueHit = KnownIssueDoc & { score: number };

export interface KnowledgeBase {
  searchSops(q: string, k?: number): Promise<SopHit[]>;
  searchKnownIssues(q: string, k?: number): Promise<KnownIssueHit[]>;
}

const VECTOR_WEIGHT = 0.6;
const KEYWORD_WEIGHT = 0.4;

function keywordScore(qTokens: string[], doc: string): number {
  if (!qTokens.length) return 0;
  const d = new Set(tokenize(doc));
  const hits = qTokens.filter((t) => d.has(t)).length;
  return hits / Math.sqrt(qTokens.length * Math.max(1, Math.log2(d.size + 1)));
}

export class MemoryKnowledgeBase implements KnowledgeBase {
  private sops: (SopDoc & { v: number[] })[];
  private issues: (KnownIssueDoc & { v: number[] })[];

  constructor(
    private embedder: Embedder = new HashingEmbedder(),
    sops: SopDoc[] = SOP_DOCS,
    issues: KnownIssueDoc[] = KNOWN_ISSUES,
  ) {
    this.sops = sops.map((d) => ({ ...d, v: embedder.embed(`${d.title}\n${d.content}`) }));
    this.issues = issues.map((d) => ({ ...d, v: embedder.embed(`${d.id} ${d.title}\n${d.content}\n${d.workaround ?? ""}`) }));
  }

  private rank<T extends { v: number[] }>(docs: T[], q: string, text: (d: T) => string, k: number) {
    const qv = this.embedder.embed(q);
    const qt = tokenize(q);
    return docs
      .map((d) => ({ d, score: VECTOR_WEIGHT * cosine(qv, d.v) + KEYWORD_WEIGHT * keywordScore(qt, text(d)) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k)
      .map(({ d, score }) => {
        const { v: _v, ...rest } = d;
        return { ...rest, score: Math.round(score * 1000) / 1000 };
      });
  }

  async searchSops(q: string, k = 3): Promise<SopHit[]> {
    return this.rank(this.sops, q, (d) => `${d.title} ${d.content}`, k) as unknown as SopHit[];
  }
  async searchKnownIssues(q: string, k = 5): Promise<KnownIssueHit[]> {
    return this.rank(this.issues, q, (d) => `${d.id} ${d.title} ${d.content}`, k) as unknown as KnownIssueHit[];
  }
}

/** OR-query for to_tsquery from free text (recall over precision; the vector half adds semantics). */
const orQuery = (q: string) =>
  tokenize(q)
    .map((t) => t.replace(/[^a-z0-9_]/g, ""))
    .filter(Boolean)
    .join(" | ");

export class PgKnowledgeBase implements KnowledgeBase {
  constructor(private embedder: Embedder = new HashingEmbedder()) {}

  async searchSops(q: string, k = 3): Promise<SopHit[]> {
    const rows = await query<SopDoc & { score: number }>(
      `SELECT id, title, category, content,
              ${VECTOR_WEIGHT} * (1 - (embedding <=> $1::vector))
            + ${KEYWORD_WEIGHT} * COALESCE(ts_rank_cd(tsv, to_tsquery('english', NULLIF($2, ''))), 0) AS score
         FROM sop_knowledge_base
        ORDER BY score DESC
        LIMIT $3`,
      [toVector(this.embedder.embed(q)), orQuery(q), k],
    );
    return rows.map((r) => ({ ...r, score: Math.round(Number(r.score) * 1000) / 1000 }));
  }

  async searchKnownIssues(q: string, k = 5): Promise<KnownIssueHit[]> {
    const rows = await query<KnownIssueDoc & { score: number }>(
      `SELECT id, kind, title, status, url, content, workaround,
              ${VECTOR_WEIGHT} * (1 - (embedding <=> $1::vector))
            + ${KEYWORD_WEIGHT} * COALESCE(ts_rank_cd(tsv, to_tsquery('english', NULLIF($2, ''))), 0) AS score
         FROM known_issues
        ORDER BY score DESC
        LIMIT $3`,
      [toVector(this.embedder.embed(q)), orQuery(q), k],
    );
    return rows.map((r) => ({ ...r, score: Math.round(Number(r.score) * 1000) / 1000 }));
  }
}
