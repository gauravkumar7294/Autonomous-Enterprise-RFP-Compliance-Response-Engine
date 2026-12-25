/**
 * Document pre-processing with MuPDF (WebAssembly build: no native addon, runs anywhere Node runs).
 *  - PDFs and images (PNG, JPEG, TIFF, ...) open the same way; every page becomes a PNG.
 *  - Pages are rendered at exactly the size Claude processes images at (no server-side resize),
 *    so pixel coordinates returned by the model map 1:1 onto the stored page image.
 *  - Born-digital PDFs also yield a text layer with word boxes, used to ground extracted values.
 *  - Pages with raster content (scans, photos, stamps) are flagged: only a vision model can
 *    see handwriting on them.
 */
import { createHash } from "node:crypto";
import * as mupdf from "mupdf";
import type { BoxSource } from "../schemas/extraction.js";

export interface LayoutWord {
  text: string;
  page: number;
  /** [x, y, w, h] normalised to 0..1 of the page */
  box: [number, number, number, number];
  source: BoxSource;
}

export interface ProcessedPage {
  page: number;
  png: Uint8Array;
  width: number;
  height: number;
  words: LayoutWord[];
  text: string;
  hasTextLayer: boolean;
  hasRaster: boolean;
}

export interface ProcessedDocument {
  sha256: string;
  pageCount: number;
  pages: ProcessedPage[];
}

// Claude's high-resolution vision tier (Claude 4.7 and later models).
export const VISION_MAX_EDGE = 2576;
export const VISION_MAX_TOKENS = 4784;
const TARGET_DPI = 200;
const MAX_PAGES = 30;

const SUPPORTED: Record<string, string> = {
  "application/pdf": "application/pdf",
  "image/png": "image/png",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/tiff": "image/tiff",
  "image/gif": "image/gif",
  "image/bmp": "image/bmp",
};

export function sniffContentType(bytes: Uint8Array, declared?: string, filename?: string): string | null {
  const head = Buffer.from(bytes.subarray(0, 8));
  if (head.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (head[0] === 0xff && head[1] === 0xd8) return "image/jpeg";
  if (head.subarray(0, 4).toString("latin1") === "II*\0" || head.subarray(0, 4).toString("latin1") === "MM\0*") return "image/tiff";
  if (declared && SUPPORTED[declared.toLowerCase()]) return SUPPORTED[declared.toLowerCase()]!;
  if (filename?.toLowerCase().endsWith(".pdf")) return "application/pdf";
  return null;
}

export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Python-style round(): halves go to the even neighbour, as the API does. */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** The size Claude resizes an image to (port of the documented algorithm). */
export function visionSize(width: number, height: number, maxEdge = VISION_MAX_EDGE, maxTokens = VISION_MAX_TOKENS): [number, number] {
  const fits = (w: number, h: number) =>
    Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge && Math.ceil(w / 28) * Math.ceil(h / 28) <= maxTokens;
  if (fits(width, height)) return [width, height];
  if (height > width) {
    const [h, w] = visionSize(height, width, maxEdge, maxTokens);
    return [w, h];
  }
  const aspect = width / height;
  let lo = 1;
  let hi = width;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid, Math.max(roundHalfEven(mid / aspect), 1))) lo = mid;
    else hi = mid;
  }
  return [lo, Math.max(roundHalfEven(lo / aspect), 1)];
}

export function visionFits(width: number, height: number): boolean {
  const [w, h] = visionSize(width, height);
  return w === width && h === height;
}

export function processDocument(bytes: Uint8Array, contentType: string): ProcessedDocument {
  const magic = SUPPORTED[contentType.toLowerCase()];
  if (!magic) throw new Error(`Unsupported content type: ${contentType}`);
  const doc = mupdf.Document.openDocument(bytes, magic);
  try {
    const pageCount = doc.countPages();
    if (pageCount === 0) throw new Error("Document has no pages");
    if (pageCount > MAX_PAGES) throw new Error(`Document has ${pageCount} pages (max ${MAX_PAGES})`);
    const pages: ProcessedPage[] = [];
    for (let i = 0; i < pageCount; i++) {
      const page = doc.loadPage(i);
      try {
        pages.push(processPage(page, i + 1));
      } finally {
        page.destroy();
      }
    }
    return { sha256: sha256(bytes), pageCount, pages };
  } finally {
    doc.destroy();
  }
}

function processPage(page: mupdf.Page, pageNo: number): ProcessedPage {
  const [x0, y0, x1, y1] = page.getBounds();
  const pw = x1 - x0;
  const ph = y1 - y0;

  // Render at ~200 DPI, shrunk to the largest size Claude accepts without resizing.
  const [tw] = visionSize(Math.round((pw * TARGET_DPI) / 72), Math.round((ph * TARGET_DPI) / 72));
  let scale = tw / pw;
  let pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
  for (let attempt = 0; attempt < 5 && !visionFits(pixmap.getWidth(), pixmap.getHeight()); attempt++) {
    pixmap.destroy();
    scale *= 0.99;
    pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
  }
  const png = pixmap.asPNG();
  const width = pixmap.getWidth();
  const height = pixmap.getHeight();
  pixmap.destroy();

  // Text layer -> words with boxes, and raster detection.
  const words: LayoutWord[] = [];
  let hasRaster = false;
  let current: { text: string; x0: number; y0: number; x1: number; y1: number } | null = null;
  const flush = () => {
    if (current && current.text.trim()) {
      words.push({
        text: current.text,
        page: pageNo,
        box: [
          clamp01((current.x0 - x0) / pw),
          clamp01((current.y0 - y0) / ph),
          clamp01((current.x1 - current.x0) / pw),
          clamp01((current.y1 - current.y0) / ph),
        ],
        source: "text_layer",
      });
    }
    current = null;
  };
  const stext = page.toStructuredText("preserve-whitespace,preserve-images");
  stext.walk({
    onImageBlock(bbox) {
      const [bx0, by0, bx1, by1] = bbox;
      // Ignore tiny images (logos, bullets): a scan or photo covers a real share of the page.
      if (((bx1 - bx0) * (by1 - by0)) / (pw * ph) > 0.02) hasRaster = true;
    },
    onChar(c, _origin, _font, _size, quad) {
      if (/\s/.test(c)) return flush();
      const xs = [quad[0], quad[2], quad[4], quad[6]];
      const ys = [quad[1], quad[3], quad[5], quad[7]];
      const cx0 = Math.min(...xs);
      const cy0 = Math.min(...ys);
      const cx1 = Math.max(...xs);
      const cy1 = Math.max(...ys);
      if (current && cx0 - current.x1 > (cy1 - cy0) * 0.6) flush(); // big horizontal gap = new word
      if (!current) current = { text: c, x0: cx0, y0: cy0, x1: cx1, y1: cy1 };
      else {
        current.text += c;
        current.x0 = Math.min(current.x0, cx0);
        current.y0 = Math.min(current.y0, cy0);
        current.x1 = Math.max(current.x1, cx1);
        current.y1 = Math.max(current.y1, cy1);
      }
    },
    endLine: flush,
  });
  flush();
  const text = stext.asText();
  stext.destroy();

  return { page: pageNo, png, width, height, words, text, hasTextLayer: words.length > 0, hasRaster };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
