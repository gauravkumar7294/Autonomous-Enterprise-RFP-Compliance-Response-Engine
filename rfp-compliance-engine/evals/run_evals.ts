/**
 * Retrieval + answer-quality evals.
 *
 *   npm run eval           retrieval only: Recall@K, MRR, stale-policy leakage per strategy
 *   npm run eval -- --e2e  also runs the full LangGraph agent: correctness, faithfulness,
 *                          SME-routing precision/recall, auto-approve rate
 *
 * Prereqs: knowledge base seeded (`npm run seed`) and OPENAI_API_KEY set.
 * Writes evals/reports/<timestamp>.json and prints a markdown summary for the README/resume.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { draftAnswer } from "../backend/src/agents/graph.js";
import { config } from "../backend/src/core/config.js";
import { pool } from "../backend/src/core/database.js";
import { embedOne } from "../backend/src/core/llm.js";
import { rerank, retrieve, type RetrievalMode, type RetrievedChunk } from "../backend/src/services/retriever.js";

interface GoldenItem {
  id: string;
  question: string;
  expected_docs: string[];
  answer_keywords: string[];
  forbidden_keywords: string[];
  expect_sme: boolean;
}

interface Strategy {
  name: string;
  mode: RetrievalMode;
  rerank: boolean;
  ignoreValidity?: boolean;
}

const STRATEGIES: Strategy[] = [
  { name: "vector (no expiry filter)", mode: "vector", rerank: false, ignoreValidity: true },
  { name: "vector", mode: "vector", rerank: false },
  { name: "keyword (BM25)", mode: "keyword", rerank: false },
  { name: "hybrid (RRF)", mode: "hybrid", rerank: false },
  ...(config.COHERE_API_KEY ? [{ name: "hybrid + rerank", mode: "hybrid" as const, rerank: true }] : []),
];
const KS = [1, 4];

const here = path.dirname(fileURLToPath(import.meta.url));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const has = (text: string, kw: string) => text.toLowerCase().includes(kw.toLowerCase());

async function main() {
  const e2e = process.argv.includes("--e2e");
  const golden = (JSON.parse(await readFile(path.join(here, "golden_dataset.json"), "utf8")) as { items: GoldenItem[] }).items;
  const answerable = golden.filter((g) => g.expected_docs.length > 0);

  const [{ titles }] = (await pool.query<{ titles: string[] }>(
    "SELECT array_agg(title) AS titles FROM knowledge_documents WHERE expires_at IS NOT NULL AND expires_at <= CURRENT_DATE",
  )).rows as [{ titles: string[] | null }];
  const expiredTitles = new Set(titles ?? []);

  // Embed each question once, reuse across strategies.
  const embeddings = new Map<string, number[]>();
  for (const g of golden) embeddings.set(g.id, await embedOne(g.question));

  // ---------- Retrieval ----------
  const retrieval: Record<string, Record<string, number>> = {};
  for (const s of STRATEGIES) {
    const hits: Record<number, number> = Object.fromEntries(KS.map((k) => [k, 0]));
    let rrSum = 0;
    let staleLeaks = 0;
    for (const g of answerable) {
      let rows: RetrievedChunk[] = await retrieve(g.question, {
        mode: s.mode,
        topK: config.RETRIEVE_TOP_K,
        queryEmbedding: embeddings.get(g.id),
        ignoreValidity: s.ignoreValidity,
      });
      if (s.rerank) rows = await rerank(g.question, rows, Math.max(...KS));
      const titlesRanked = rows.map((r) => r.documentTitle);
      const firstHit = titlesRanked.findIndex((t) => g.expected_docs.includes(t));
      for (const k of KS) if (firstHit >= 0 && firstHit < k) hits[k]!++;
      if (firstHit >= 0) rrSum += 1 / (firstHit + 1);
      if (titlesRanked.slice(0, 4).some((t) => expiredTitles.has(t))) staleLeaks++;
    }
    retrieval[s.name] = {
      ...Object.fromEntries(KS.map((k) => [`recall@${k}`, hits[k]! / answerable.length])),
      mrr: rrSum / answerable.length,
      stale_leak_rate: staleLeaks / answerable.length,
    };
  }

  // ---------- End-to-end ----------
  let endToEnd: Record<string, number> | null = null;
  const perItem: Record<string, unknown>[] = [];
  if (e2e) {
    let correct = 0, faithful = 0, stale = 0, smeTP = 0, smeFP = 0, smeFN = 0, auto = 0, autoCorrect = 0, citedRight = 0;
    for (const g of golden) {
      const r = await draftAnswer({ question: g.question });
      const isSme = r.reviewStatus === "PENDING_SME";
      const kwOk = g.answer_keywords.every((k) => has(r.answer, k));
      const staleHit = g.forbidden_keywords.some((k) => has(r.answer, k));
      const grounded = !r.guardrailNotes.startsWith("Guardrail:");
      const citesExpected = g.expected_docs.length === 0 || r.citations.some((c) => g.expected_docs.includes(c.document));

      if (g.answer_keywords.length && kwOk && !staleHit) correct++;
      if (grounded) faithful++;
      if (staleHit) stale++;
      if (citesExpected) citedRight++;
      if (isSme && g.expect_sme) smeTP++;
      if (isSme && !g.expect_sme) smeFP++;
      if (!isSme && g.expect_sme) smeFN++;
      if (!isSme) {
        auto++;
        if (kwOk && !staleHit && !g.expect_sme) autoCorrect++;
      }
      perItem.push({ id: g.id, status: r.reviewStatus, confidence: r.confidence, keywords_ok: kwOk, stale: staleHit, grounded, answer: r.answer, citations: r.citations.map((c) => c.document) });
      process.stdout.write(".");
    }
    process.stdout.write("\n");
    const withKeywords = golden.filter((g) => g.answer_keywords.length).length;
    endToEnd = {
      answer_accuracy: correct / withKeywords,
      citation_accuracy: citedRight / golden.length,
      faithfulness: faithful / golden.length,
      stale_fact_rate: stale / golden.length,
      sme_routing_precision: smeTP / Math.max(1, smeTP + smeFP),
      sme_routing_recall: smeTP / Math.max(1, smeTP + smeFN),
      auto_approve_rate: auto / golden.length,
      auto_approve_precision: autoCorrect / Math.max(1, auto),
    };
  }

  // ---------- Report ----------
  const report = {
    ran_at: new Date().toISOString(),
    models: { chat: config.OPENAI_CHAT_MODEL, embedding: config.OPENAI_EMBEDDING_MODEL, rerank: config.COHERE_API_KEY ? config.COHERE_RERANK_MODEL : null },
    golden_size: golden.length,
    retrieval,
    end_to_end: endToEnd,
    items: perItem,
  };
  await mkdir(path.join(here, "reports"), { recursive: true });
  const file = path.join(here, "reports", `${report.ran_at.replace(/[:.]/g, "-")}.json`);
  await writeFile(file, JSON.stringify(report, null, 2));

  const cols = [...KS.map((k) => `recall@${k}`), "mrr", "stale_leak_rate"];
  console.log(`\n## Retrieval (${answerable.length} answerable questions)\n`);
  console.log(`| strategy | ${cols.join(" | ")} |\n|---|${cols.map(() => "---").join("|")}|`);
  for (const [name, m] of Object.entries(retrieval)) {
    console.log(`| ${name} | ${cols.map((c) => (c === "mrr" ? m[c]!.toFixed(3) : pct(m[c]!))).join(" | ")} |`);
  }
  if (endToEnd) {
    console.log(`\n## End-to-end agent (${golden.length} questions)\n\n| metric | value |\n|---|---|`);
    for (const [k, v] of Object.entries(endToEnd)) console.log(`| ${k} | ${pct(v)} |`);
  }
  console.log(`\nreport: ${path.relative(process.cwd(), file)}`);
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
