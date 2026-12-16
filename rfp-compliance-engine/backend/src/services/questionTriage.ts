import { aiEnabled } from "../core/config.js";
import { structured } from "../core/ai/provider.js";
import { RowTriage } from "../schemas/agentOutputs.js";
import type { CandidateRow } from "./excelParser.js";

/**
 * Cheap model classifies each candidate row: real question, section header,
 * or instruction. Non-questions are dropped before the expensive drafting graph.
 */

export interface TriagedRow extends CandidateRow {
  category: "Security" | "Legal" | "Architecture" | "Privacy" | "General";
  answerFormat: "YES_NO" | "YES_NO_EXPLAIN" | "FREE_TEXT";
}

const BATCH = 40;

/** Deterministic fallback used without an API key (and in tests). */
export function heuristicTriage(row: CandidateRow): TriagedRow | null {
  const t = row.questionText;
  const looksLikeQuestion =
    /\?\s*$/.test(t) ||
    /^(do|does|is|are|has|have|can|will|describe|explain|provide|list|please|how|what|which|who|when|where)\b/i.test(t);
  if (!looksLikeQuestion) return null;
  const lower = t.toLowerCase();
  const category: TriagedRow["category"] =
    /gdpr|personal data|privacy|dpa|data subject|ccpa/.test(lower) ? "Privacy"
    : /contract|liabilit|indemn|insurance|legal|terminat|law|subprocessor agreement/.test(lower) ? "Legal"
    : /architect|infrastructure|hosting|cloud|aws|azure|gcp|network|availability|backup|disaster/.test(lower) ? "Architecture"
    : /encrypt|access|mfa|password|vulnerab|pentest|penetration|soc ?2|iso|incident|log|security|firewall/.test(lower) ? "Security"
    : "General";
  const answerFormat: TriagedRow["answerFormat"] = /^(do|does|is|are|has|have|can|will)\b/i.test(t)
    ? "YES_NO_EXPLAIN"
    : "FREE_TEXT";
  return { ...row, category, answerFormat };
}

export async function triageRows(rows: CandidateRow[]): Promise<TriagedRow[]> {
  if (!aiEnabled()) return rows.map(heuristicTriage).filter((r): r is TriagedRow => r !== null);

  const out: TriagedRow[] = [];
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const listing = batch
      .map((r, idx) => `[${idx}] (${r.sheetName}!${r.questionCell}) ${r.contextText ? `{${r.contextText}} ` : ""}${r.questionText}`)
      .join("\n");

    const res = await structured({
      tier: "fast",
      feature: "triage",
      system:
            "You triage rows from an enterprise security questionnaire / RFP spreadsheet. For each row decide if it is a QUESTION " +
            "the vendor must answer, a SECTION_HEADER, an INSTRUCTION to the respondent, or OTHER. Also assign a category and the " +
            "expected answer format: YES_NO (bare yes/no), YES_NO_EXPLAIN (yes/no plus justification), or FREE_TEXT. " +
            "Return row_ref exactly as the bracketed index, e.g. '3'.",
      user: listing,
      schema: RowTriage,
      schemaName: "row_triage",
    });

    const parsed = res.data;
    if (!parsed) {
      // Model refused / failed: don't drop rows silently, fall back.
      out.push(...batch.map(heuristicTriage).filter((r): r is TriagedRow => r !== null));
      continue;
    }
    for (const t of parsed.rows) {
      const row = batch[Number(t.row_ref)];
      if (!row || t.kind !== "QUESTION") continue;
      out.push({ ...row, category: t.category, answerFormat: t.answer_format });
    }
  }
  return out;
}
