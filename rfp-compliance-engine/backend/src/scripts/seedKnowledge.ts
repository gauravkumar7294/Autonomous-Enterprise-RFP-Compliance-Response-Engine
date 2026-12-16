import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool, query } from "../core/database.js";
import { createDocumentRecord, indexDocument } from "../services/docIngestor.js";

/** Synchronously ingest samples/knowledge (no worker needed). Idempotent by title+version. */

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../samples/knowledge");

interface Entry {
  file: string;
  title: string;
  doc_type: string;
  domain: string;
  version: string;
  effective_at: string | null;
  expires_at: string | null;
}

async function main() {
  const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8")) as Entry[];
  for (const e of manifest) {
    const existing = await query("SELECT id FROM knowledge_documents WHERE title=$1 AND version=$2", [e.title, e.version]);
    if (existing.length) {
      console.log(`skip  ${e.title} (already ingested)`);
      continue;
    }
    const data = await readFile(path.join(dir, e.file));
    const id = await createDocumentRecord({
      filename: e.file,
      title: e.title,
      docType: e.doc_type,
      domain: e.domain,
      version: e.version,
      effectiveAt: e.effective_at,
      expiresAt: e.expires_at,
      storageKey: null,
    });
    const n = await indexDocument(id, data, e.file, e.domain);
    console.log(`index ${e.title}: ${n} chunks${e.expires_at && e.expires_at < new Date().toISOString() ? " (EXPIRED — excluded from retrieval)" : ""}`);
  }
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
