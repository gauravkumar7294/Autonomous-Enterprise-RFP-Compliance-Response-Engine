import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { pool, query, toVector } from "../core/database.js";
import { retrieve } from "./retriever.js";

/**
 * Integration test against a real pgvector Postgres (docker compose up postgres; npm run migrate).
 * Run with: RUN_DB_TESTS=1 npm test -w backend
 * Uses a deterministic hashed bag-of-words embedding so no OpenAI key is needed.
 */

const DIMS = 1536;
function fakeEmbed(text: string): number[] {
  const v = new Array<number>(DIMS).fill(0);
  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    const h = createHash("md5").update(w).digest();
    v[h.readUInt16BE(0) % DIMS]! += 1;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

const TAG = `it-${Date.now()}`;
const docs: { title: string; expires: string | null; effective: string | null; chunks: [string, string][] }[] = [
  {
    title: `${TAG} Current Security Policy`,
    effective: "2025-01-01",
    expires: "2099-01-01",
    chunks: [
      ["Encryption", "All customer data is encrypted at rest using AES-256 with keys managed in AWS KMS. TLS 1.2 or higher in transit."],
      ["Logging", "Security logs are centralized in a SIEM and retained for one year."],
    ],
  },
  {
    title: `${TAG} Legacy Encryption Standard 2023`,
    effective: "2023-01-01",
    expires: "2023-12-31",
    chunks: [["Encryption", "Customer data at rest is encrypted using AES-128. TLS 1.0 is permitted for legacy integrations."]],
  },
  {
    title: `${TAG} Future Policy`,
    effective: "2099-01-01",
    expires: null,
    chunks: [["Encryption", "Customer data at rest will be encrypted with post-quantum algorithms."]],
  },
];

const run = process.env.RUN_DB_TESTS ? describe : describe.skip;

run("hybrid retriever (pgvector + tsvector + RRF)", () => {
  beforeAll(async () => {
    for (const d of docs) {
      const [row] = await query<{ id: string }>(
        `INSERT INTO knowledge_documents (filename, title, doc_type, domain, effective_at, expires_at, status)
         VALUES ($1,$1,'POLICY','Security',$2,$3,'INDEXED') RETURNING id`,
        [d.title, d.effective, d.expires],
      );
      let i = 0;
      for (const [section, content] of d.chunks) {
        await query(
          `INSERT INTO document_chunks (doc_id, chunk_index, content, section_title, domain, embedding)
           VALUES ($1,$2,$3,$4,'Security',$5::vector)`,
          [row!.id, i++, content, section, toVector(fakeEmbed(`${section} ${content}`))],
        );
      }
    }
  });

  afterAll(async () => {
    await query("DELETE FROM knowledge_documents WHERE title LIKE $1", [`${TAG}%`]);
    await pool.end();
  });

  const q = "Is customer data encrypted at rest? Which algorithm?";
  const mine = <T extends { documentTitle: string }>(rows: T[]) => rows.filter((r) => r.documentTitle.startsWith(TAG));

  for (const mode of ["hybrid", "vector", "keyword"] as const) {
    it(`${mode}: excludes expired and not-yet-effective documents`, async () => {
      const rows = mine(await retrieve(q, { mode, topK: 10, queryEmbedding: fakeEmbed(q) }));
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.documentTitle.includes("Current Security Policy"))).toBe(true);
      expect(rows[0]!.sectionTitle).toBe("Encryption");
      expect(rows[0]!.content).toContain("AES-256");
    });
  }

  it("asOf replay: in mid-2023 the legacy standard was valid and the current one was not yet effective", async () => {
    const rows = mine(await retrieve(q, { topK: 10, asOf: "2023-06-01", queryEmbedding: fakeEmbed(q) }));
    expect(rows.map((r) => r.documentTitle)).toEqual([`${TAG} Legacy Encryption Standard 2023`]);
  });

  it("hybrid fuses both signals (RRF score exceeds a single-list max)", async () => {
    const rows = mine(await retrieve(q, { topK: 10, queryEmbedding: fakeEmbed(q) }));
    expect(rows[0]!.score).toBeGreaterThan(1 / 61);
  });
});
