/**
 * Document pipeline shared by the Temporal activities and the eval harness:
 * preprocess (render + text layer + optional OCR) -> triage -> extract (VLM or heuristic) -> ground.
 */
import { config, vlmEnabled } from "../core/config.js";
import type { BolExtraction, DocType, GroundedBox, InvoiceExtraction, StoredExtraction } from "../schemas/extraction.js";
import { classifyByFilename, classifyByKeywords, type TriageResult } from "./classifier.js";
import { groundExtraction, type PageGeometry } from "./grounding.js";
import { heuristicBol, heuristicInvoice } from "./heuristicExtractor.js";
import { ocrPageWords } from "./layoutProvider.js";
import { processDocument, type ProcessedDocument } from "./pdfProcessor.js";
import { classifyWithVlm, extractBol, extractInvoice } from "./vlmExtractor.js";

export type ExtractorChoice = "vlm" | "heuristic";

export const chooseExtractor = (): ExtractorChoice =>
  config.EXTRACTOR === "heuristic" ? "heuristic" : config.EXTRACTOR === "vlm" || vlmEnabled() ? "vlm" : "heuristic";

export async function preprocess(bytes: Uint8Array, contentType: string): Promise<ProcessedDocument> {
  const doc = processDocument(bytes, contentType);
  // Scanned pages have no text layer: get word boxes from OCR when it is configured.
  for (const page of doc.pages) {
    if (!page.hasTextLayer) {
      const words = await ocrPageWords(page.png, page.page);
      if (words.length) page.words = words;
    }
  }
  return doc;
}

export async function triage(doc: ProcessedDocument, filename: string, extractor = chooseExtractor()): Promise<TriageResult> {
  const text = doc.pages.map((p) => p.text).join("\n");
  const byKeywords = classifyByKeywords(text);
  if (byKeywords.docType !== "UNKNOWN" && byKeywords.confidence >= 0.6) return byKeywords;
  if (extractor === "vlm") {
    const first = doc.pages[0]!;
    const { data } = await classifyWithVlm(first);
    if (data.doc_type !== "UNKNOWN") {
      return { docType: data.doc_type, confidence: data.confidence, poNumber: data.po_number, method: "vlm" };
    }
  }
  if (byKeywords.docType !== "UNKNOWN") return byKeywords;
  return classifyByFilename(filename);
}

export interface ExtractionOutcome {
  stored: StoredExtraction;
  boxes: Record<string, GroundedBox>;
  extractor: string;
  confidence: number;
  handwritingDetected: boolean;
  /** true when a vision model looked at every page (or no page has raster content). */
  handwritingReviewed: boolean;
}

export async function extract(
  doc: ProcessedDocument,
  docType: Extract<DocType, "INVOICE" | "BOL">,
  extractor = chooseExtractor(),
): Promise<ExtractionOutcome> {
  const geometry: PageGeometry[] = doc.pages.map((p) => ({ page: p.page, width: p.width, height: p.height, words: p.words }));
  let raw: InvoiceExtraction | BolExtraction;
  let extractorName: string;
  if (extractor === "vlm") {
    const result = docType === "INVOICE" ? await extractInvoice(doc.pages) : await extractBol(doc.pages);
    raw = result.data;
    extractorName = `vlm:${result.model}`;
  } else {
    raw = docType === "INVOICE" ? heuristicInvoice(doc.pages) : heuristicBol(doc.pages);
    extractorName = "heuristic";
  }
  const { extraction, boxes } = groundExtraction(raw, geometry);
  const stored = (docType === "INVOICE"
    ? { doc_type: "INVOICE", data: extraction as InvoiceExtraction }
    : { doc_type: "BOL", data: extraction as BolExtraction }) satisfies StoredExtraction;
  return {
    stored,
    boxes,
    extractor: extractorName,
    confidence: Math.max(0, Math.min(1, raw.overall_confidence)),
    handwritingDetected: raw.handwriting.some((h) => h.kind !== "SIGNATURE" && h.kind !== "INITIALS"),
    handwritingReviewed: extractor === "vlm" || doc.pages.every((p) => !p.hasRaster),
  };
}
