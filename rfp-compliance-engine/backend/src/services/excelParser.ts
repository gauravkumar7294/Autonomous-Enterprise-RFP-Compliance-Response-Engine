import ExcelJS from "exceljs";
import { makeRef } from "./cellRef.js";

/**
 * Structural parsing of multi-tab RFP / security-questionnaire workbooks.
 *
 * Real questionnaires are messy: banner rows above the header, merged section
 * titles, hidden helper tabs, pre-filled answers. We detect a header row per
 * sheet, map question / answer / comment columns, and emit exact cell
 * coordinates for every candidate row. Classification (question vs header vs
 * instruction) happens afterwards in questionTriage.ts.
 */

export interface CandidateRow {
  sheetName: string;
  rowNumber: number;
  questionCell: string;
  answerCell: string;
  commentCell: string | null;
  questionText: string;
  /** Text in the same row to the left of the question (e.g. "AC-01", section). */
  contextText: string;
}

export interface SheetMapping {
  sheetName: string;
  headerRow: number;
  questionCol: number;
  answerCol: number;
  commentCol: number | null;
  strategy: "header" | "heuristic";
}

export interface ParseResult {
  sheets: SheetMapping[];
  rows: CandidateRow[];
  skippedSheets: { sheetName: string; reason: string }[];
}

const QUESTION_HDR = /\b(question|requirement|control( description)?|description|query|criteria|item)\b/i;
const ANSWER_HDR = /\b(answer|response|vendor response|supplier response|yes\s*\/\s*no|compliance|reply)\b/i;
const COMMENT_HDR = /\b(comments?|notes?|evidence|reference|explanation|justification|details)\b/i;
const HEADER_SCAN_ROWS = 30;

export function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v == null) return "";
  if (typeof v === "object" && "formula" in v) {
    const r = (v as ExcelJS.CellFormulaValue).result;
    return r == null ? "" : String(r).trim();
  }
  return (cell.text ?? "").toString().replace(/\s+/g, " ").trim();
}

function detectByHeader(ws: ExcelJS.Worksheet): SheetMapping | null {
  const maxRow = Math.min(ws.rowCount, HEADER_SCAN_ROWS);
  for (let r = 1; r <= maxRow; r++) {
    const row = ws.getRow(r);
    let q: number | null = null;
    let a: number | null = null;
    let c: number | null = null;
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      const t = cellText(cell);
      if (!t || t.length > 60) return; // header labels are short
      if (a === null && ANSWER_HDR.test(t)) a = col;
      else if (q === null && QUESTION_HDR.test(t)) q = col;
      else if (c === null && COMMENT_HDR.test(t)) c = col;
    });
    if (q !== null && a !== null && q !== a) {
      return { sheetName: ws.name, headerRow: r, questionCol: q, answerCol: a, commentCol: c, strategy: "header" };
    }
  }
  return null;
}

/**
 * Fallback: the question column is the one with the longest average text;
 * the answer column is the nearest mostly-empty column to its right.
 */
function detectByHeuristic(ws: ExcelJS.Worksheet): SheetMapping | null {
  const stats = new Map<number, { total: number; filled: number }>();
  const maxRow = Math.min(ws.rowCount, 300);
  const colCount = Math.max(ws.columnCount, 1);
  for (let r = 1; r <= maxRow; r++) {
    const row = ws.getRow(r);
    for (let col = 1; col <= colCount; col++) {
      const t = cellText(row.getCell(col));
      const s = stats.get(col) ?? { total: 0, filled: 0 };
      if (t) {
        s.total += t.length;
        s.filled += 1;
      }
      stats.set(col, s);
    }
  }
  let questionCol = -1;
  let best = 0;
  for (const [col, s] of stats) {
    const avg = s.filled ? s.total / s.filled : 0;
    if (s.filled >= 3 && avg > best) {
      best = avg;
      questionCol = col;
    }
  }
  if (questionCol < 0 || best < 20) return null;
  const qFilled = stats.get(questionCol)?.filled ?? 0;
  let answerCol = questionCol + 1;
  for (let col = questionCol + 1; col <= colCount + 1; col++) {
    const filled = stats.get(col)?.filled ?? 0;
    if (filled < qFilled * 0.5) {
      answerCol = col;
      break;
    }
  }
  return { sheetName: ws.name, headerRow: 0, questionCol, answerCol, commentCol: null, strategy: "heuristic" };
}

export async function parseWorkbook(buffer: Buffer): Promise<ParseResult> {
  const wb = new ExcelJS.Workbook();
  // exceljs' Buffer typing predates Node's generic Buffer<T>.
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);

  const result: ParseResult = { sheets: [], rows: [], skippedSheets: [] };

  for (const ws of wb.worksheets) {
    if (ws.state !== "visible") {
      result.skippedSheets.push({ sheetName: ws.name, reason: `sheet is ${ws.state}` });
      continue;
    }
    const mapping = detectByHeader(ws) ?? detectByHeuristic(ws);
    if (!mapping) {
      result.skippedSheets.push({ sheetName: ws.name, reason: "no question/answer columns detected" });
      continue;
    }
    result.sheets.push(mapping);

    for (let r = mapping.headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const qCell = row.getCell(mapping.questionCol);
      // Merged cells: only read the master cell, otherwise section titles repeat.
      if (qCell.isMerged && qCell.master.address !== qCell.address) continue;
      const questionText = cellText(qCell);
      if (questionText.length < 8) continue;

      const existingAnswer = cellText(row.getCell(mapping.answerCol));
      if (existingAnswer) continue; // already answered by the client/previous cycle

      const contextParts: string[] = [];
      for (let col = 1; col < mapping.questionCol; col++) {
        const t = cellText(row.getCell(col));
        if (t) contextParts.push(t);
      }

      result.rows.push({
        sheetName: ws.name,
        rowNumber: r,
        questionCell: makeRef(mapping.questionCol, r),
        answerCell: makeRef(mapping.answerCol, r),
        commentCell: mapping.commentCol ? makeRef(mapping.commentCol, r) : null,
        questionText,
        contextText: contextParts.join(" | "),
      });
    }
  }
  return result;
}
