/**
 * Bounding-box grounding: every extracted value gets a precise box on the original page so the
 * audit UI can highlight it.
 *
 * Priority: a matching word in the PDF text layer or OCR output (exact) > the vision model's own
 * pixel box (approximate). The model's box is used as the hint that picks between several matching
 * words (a quantity like "50" often appears more than once on a page). Handwritten values never
 * match the printed layer, so they keep the model's box.
 */
import type { BoxSource, GroundedBox } from "../schemas/extraction.js";
import { parseAmount } from "./money.js";
import type { LayoutWord } from "./pdfProcessor.js";

export interface PageGeometry {
  page: number;
  width: number; // pixels of the image sent to the model
  height: number;
  words: LayoutWord[];
}

type Norm = [number, number, number, number];

const normText = (s: string) => s.toUpperCase().replace(/[^A-Z0-9.]/g, "").replace(/\.$/, "");
const MAX_SEQUENCE = 8;

/** Pixel box from the model -> normalised box, or null if it is malformed / off the page. */
export function pixelToNormalised(box: number[] | null | undefined, geom: PageGeometry): Norm | null {
  if (!box || box.length !== 4 || box.some((v) => !Number.isFinite(v))) return null;
  let [x, y, w, h] = box as [number, number, number, number];
  if (w <= 0 || h <= 0) return null;
  x = Math.max(0, Math.min(x, geom.width));
  y = Math.max(0, Math.min(y, geom.height));
  w = Math.min(w, geom.width - x);
  h = Math.min(h, geom.height - y);
  if (w <= 0 || h <= 0) return null;
  return [x / geom.width, y / geom.height, w / geom.width, h / geom.height];
}

const union = (boxes: Norm[]): Norm => {
  const x0 = Math.min(...boxes.map((b) => b[0]));
  const y0 = Math.min(...boxes.map((b) => b[1]));
  const x1 = Math.max(...boxes.map((b) => b[0] + b[2]));
  const y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
  return [x0, y0, x1 - x0, y1 - y0];
};
const center = (b: Norm) => [b[0] + b[2] / 2, b[1] + b[3] / 2] as const;
const distance = (a: Norm, b: Norm) => {
  const [ax, ay] = center(a);
  const [bx, by] = center(b);
  return Math.hypot(ax - bx, ay - by);
};

/** Candidate boxes on a page whose words spell the value (numbers compare numerically). */
export function findValue(value: string | number, words: LayoutWord[]): Norm[] {
  const out: Norm[] = [];
  if (typeof value === "number") {
    for (const w of words) {
      const parsed = parseAmount(w.text.replace(/[:;,]$/, ""));
      if (parsed && Math.abs(parsed.toNumber() - value) < 0.005) out.push(w.box);
    }
    return out;
  }
  const target = normText(value);
  if (!target) return out;
  for (let i = 0; i < words.length; i++) {
    let joined = "";
    for (let j = i; j < Math.min(words.length, i + MAX_SEQUENCE); j++) {
      joined += normText(words[j]!.text);
      if (joined === target) {
        out.push(union(words.slice(i, j + 1).map((w) => w.box)));
        break;
      }
      if (!target.startsWith(joined)) break;
    }
  }
  return out;
}

interface FieldLike {
  value?: unknown;
  page: number | null;
  box: number[] | null;
  confidence?: number;
}
const isFieldLike = (v: unknown): v is FieldLike =>
  typeof v === "object" && v !== null && "page" in v && "box" in v && !Array.isArray(v);

export interface GroundingResult<T> {
  extraction: T; // copy with every box normalised (or null)
  boxes: Record<string, GroundedBox>;
}

/**
 * Walks the extraction, grounds every field that has {page, box}, and returns a copy whose boxes
 * are normalised page coordinates, plus a flat map of field path -> grounded box.
 */
export function groundExtraction<T>(extraction: T, pages: PageGeometry[]): GroundingResult<T> {
  const copy = structuredClone(extraction);
  const boxes: Record<string, GroundedBox> = {};
  const byPage = new Map(pages.map((p) => [p.page, p]));

  const visit = (node: unknown, path: string) => {
    if (Array.isArray(node)) {
      node.forEach((child, i) => visit(child, `${path}[${i}]`));
      return;
    }
    if (typeof node !== "object" || node === null) return;
    if (isFieldLike(node)) {
      const grounded = groundField(node, byPage, pages);
      node.box = grounded?.box ?? null;
      if (grounded) {
        node.page = grounded.page;
        boxes[path] = grounded;
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "box" || key === "page") continue;
      if (typeof child === "object" && child !== null) visit(child, path ? `${path}.${key}` : key);
    }
  };
  visit(copy, "");
  return { extraction: copy, boxes };
}

function groundField(field: FieldLike, byPage: Map<number, PageGeometry>, pages: PageGeometry[]): GroundedBox | null {
  const hintPage = field.page !== null ? byPage.get(field.page) : undefined;
  const hint = hintPage ? pixelToNormalised(field.box, hintPage) : null;
  const value = field.value;

  if ((typeof value === "string" && value.trim()) || typeof value === "number") {
    const searchPages = hintPage ? [hintPage, ...pages.filter((p) => p !== hintPage)] : pages;
    for (const geom of searchPages) {
      const candidates = findValue(value, geom.words);
      if (!candidates.length) continue;
      const best = hint && geom === hintPage
        ? candidates.reduce((a, b) => (distance(a, hint) <= distance(b, hint) ? a : b))
        : candidates[0]!;
      // A text-layer hit far from where the model looked is probably a different occurrence
      // (e.g. the printed "50" next to a handwritten "48"): trust the model's box then.
      if (hint && geom === hintPage && distance(best, hint) > 0.2) break;
      const source: BoxSource = geom.words[0]?.source ?? "text_layer";
      return { page: geom.page, box: best, source };
    }
  }
  if (hint && hintPage) return { page: hintPage.page, box: hint, source: "vlm" };
  return null;
}
