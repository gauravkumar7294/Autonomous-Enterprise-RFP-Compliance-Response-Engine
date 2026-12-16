import path from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { config } from "../core/config.js";
import { query, toVector, withTransaction } from "../core/database.js";
import { embed } from "../core/llm.js";
import { audit } from "../db/audit.js";
import { chunkPages, type PageText } from "./chunker.js";

/**
 * Stage 1: knowledge-base ingestion.
 * Parse -> chunk (with section/page metadata) -> embed -> store (vector + tsvector).
 */

const LLAMA_BASE = "https://api.cloud.llamaindex.ai/api/parsing";

async function parseWithLlamaParse(file: Buffer, filename: string): Promise<PageText[]> {
  const headers = { Authorization: `Bearer ${config.LLAMA_CLOUD_API_KEY}` };
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(file)]), filename);
  const up = await fetch(`${LLAMA_BASE}/upload`, { method: "POST", headers, body: form });
  if (!up.ok) throw new Error(`LlamaParse upload failed: ${up.status} ${await up.text()}`);
  const { id } = (await up.json()) as { id: string };

  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    const st = await fetch(`${LLAMA_BASE}/job/${id}`, { headers });
    const { status } = (await st.json()) as { status: string };
    if (status === "SUCCESS") break;
    if (status === "ERROR" || status === "CANCELED") throw new Error(`LlamaParse job ${status}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  const res = await fetch(`${LLAMA_BASE}/job/${id}/result/json`, { headers });
  if (!res.ok) throw new Error(`LlamaParse result failed: ${res.status}`);
  const body = (await res.json()) as { pages?: { page: number; md?: string; text?: string }[] };
  return (body.pages ?? []).map((p) => ({ page: p.page, markdown: p.md ?? p.text ?? "" }));
}

async function parseLocally(file: Buffer, filename: string): Promise<PageText[]> {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".pdf") {
    const pdf = await getDocumentProxy(new Uint8Array(file));
    const { text } = await extractText(pdf, { mergePages: false });
    return text.map((t, i) => ({ page: i + 1, markdown: t }));
  }
  if ([".md", ".markdown", ".txt"].includes(ext)) {
    return [{ page: null, markdown: file.toString("utf8") }];
  }
  throw new Error(`Unsupported file type ${ext}. Configure LLAMA_CLOUD_API_KEY for DOCX/PPTX/scanned PDFs.`);
}

export async function parseDocument(file: Buffer, filename: string): Promise<PageText[]> {
  const ext = path.extname(filename).toLowerCase();
  const isPlain = [".md", ".markdown", ".txt"].includes(ext);
  if (config.LLAMA_CLOUD_API_KEY && !isPlain) return parseWithLlamaParse(file, filename);
  return parseLocally(file, filename);
}

export interface IngestMeta {
  title: string;
  docType: string;
  domain: string;
  version: string;
  effectiveAt: string | null;
  expiresAt: string | null;
  storageKey: string | null;
  filename: string;
}

export async function createDocumentRecord(meta: IngestMeta): Promise<string> {
  const [row] = await query<{ id: string }>(
    `INSERT INTO knowledge_documents (filename, title, doc_type, domain, version, effective_at, expires_at, storage_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [meta.filename, meta.title, meta.docType, meta.domain, meta.version, meta.effectiveAt, meta.expiresAt, meta.storageKey],
  );
  return row!.id;
}

export async function indexDocument(docId: string, file: Buffer, filename: string, domain: string): Promise<number> {
  try {
    const pages = await parseDocument(file, filename);
    const chunks = chunkPages(pages);
    if (chunks.length === 0) throw new Error("No extractable text");

    // Prefix the section title so the embedding captures context ("Encryption > ...").
    const vectors = await embed(chunks.map((c) => (c.sectionTitle ? `${c.sectionTitle}\n${c.content}` : c.content)));

    await withTransaction(async (db) => {
      await db.query("DELETE FROM document_chunks WHERE doc_id = $1", [docId]);
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i]!;
        await db.query(
          `INSERT INTO document_chunks (doc_id, chunk_index, content, section_title, page_number, domain, embedding)
           VALUES ($1,$2,$3,$4,$5,$6,$7::vector)`,
          [docId, i, c.content, c.sectionTitle, c.pageNumber, domain, toVector(vectors[i]!)],
        );
      }
      await db.query("UPDATE knowledge_documents SET status='INDEXED', error=NULL WHERE id=$1", [docId]);
    });
    await audit("knowledge_document", docId, "INDEXED", { chunks: chunks.length });
    return chunks.length;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await query("UPDATE knowledge_documents SET status='FAILED', error=$2 WHERE id=$1", [docId, msg]);
    throw err;
  }
}
