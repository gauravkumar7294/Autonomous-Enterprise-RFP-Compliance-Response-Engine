/**
 * Seeds the knowledge base (SOPs + known issues, embedded into pgvector) and resets the mock SaaS
 * to the demo world. Idempotent.  npm run seed   (or: make seed-mock-saas)
 */
import { config } from "../core/config.js";
import { pool, toVector } from "../core/database.js";
import { migrate } from "../db/migrate.js";
import { KNOWN_ISSUES, SOP_DOCS } from "../knowledge/corpus.js";
import { HashingEmbedder } from "../knowledge/embedder.js";

async function main() {
  const ran = await migrate();
  if (ran.length) console.log(`applied migrations: ${ran.join(", ")}`);
  const e = new HashingEmbedder();
  for (const d of SOP_DOCS) {
    await pool.query(
      `INSERT INTO sop_knowledge_base (id, title, category, content, embedding) VALUES ($1,$2,$3,$4,$5::vector)
       ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, category = EXCLUDED.category, content = EXCLUDED.content, embedding = EXCLUDED.embedding`,
      [d.id, d.title, d.category, d.content, toVector(e.embed(`${d.title}\n${d.content}`))],
    );
  }
  for (const d of KNOWN_ISSUES) {
    await pool.query(
      `INSERT INTO known_issues (id, kind, title, status, url, content, workaround, embedding) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::vector)
       ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title, status = EXCLUDED.status, url = EXCLUDED.url,
         content = EXCLUDED.content, workaround = EXCLUDED.workaround, embedding = EXCLUDED.embedding`,
      [d.id, d.kind, d.title, d.status, d.url, d.content, d.workaround, toVector(e.embed(`${d.id} ${d.title}\n${d.content}\n${d.workaround ?? ""}`))],
    );
  }
  console.log(`knowledge base: ${SOP_DOCS.length} SOPs, ${KNOWN_ISSUES.length} known issues`);

  if (config.MOCK_SAAS_ENABLED) {
    const base = config.API_PUBLIC_URL;
    try {
      const res = await fetch(`${base}/mock/_reset`, { method: "POST" });
      console.log(res.ok ? `mock SaaS reset at ${base}` : `mock SaaS reset failed: HTTP ${res.status}`);
    } catch {
      console.log(`mock SaaS not reachable at ${base} (it seeds itself when the API starts)`);
    }
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
