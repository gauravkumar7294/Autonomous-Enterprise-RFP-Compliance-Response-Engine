import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { colToNum, splitRef } from "./cellRef.js";

/**
 * Surgical template injection.
 *
 * Round-tripping a client workbook through a spreadsheet library (exceljs,
 * openpyxl, ...) silently drops things it doesn't model: charts, pivot
 * caches, some data validations, macros, custom XML. Instead we open the
 * .xlsx zip and patch ONLY the <c> elements for the target cells, keeping
 * their style index (`s`) so client formatting, dropdowns, and every other
 * cell/formula/part stays byte-identical.
 */

export interface CellWrite {
  sheetName: string;
  cell: string; // A1 ref
  value: string;
}

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

type XmlDoc = ReturnType<DOMParser["parseFromString"]>;
type XmlEl = NonNullable<ReturnType<XmlDoc["createElementNS"]>>;

const parse = (xml: string) => new DOMParser().parseFromString(xml, "text/xml");
const serialize = (doc: XmlDoc) => new XMLSerializer().serializeToString(doc);

function childElements(el: XmlEl, localName: string): XmlEl[] {
  const out: XmlEl[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (n as XmlEl).localName === localName) out.push(n as XmlEl);
  }
  return out;
}

async function sheetPathsByName(zip: JSZip): Promise<Map<string, string>> {
  const wbXml = await zip.file("xl/workbook.xml")?.async("string");
  const relsXml = await zip.file("xl/_rels/workbook.xml.rels")?.async("string");
  if (!wbXml || !relsXml) throw new Error("Not a valid .xlsx workbook");

  const targets = new Map<string, string>();
  const rels = parse(relsXml).getElementsByTagNameNS(PKG_REL_NS, "Relationship");
  for (let i = 0; i < rels.length; i++) {
    const r = rels.item(i)!;
    const target = r.getAttribute("Target") ?? "";
    const normalized = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    targets.set(r.getAttribute("Id") ?? "", normalized);
  }

  const out = new Map<string, string>();
  const sheets = parse(wbXml).getElementsByTagNameNS(MAIN_NS, "sheet");
  for (let i = 0; i < sheets.length; i++) {
    const s = sheets.item(i)!;
    const rid = s.getAttributeNS(REL_NS, "id") ?? "";
    const p = targets.get(rid);
    if (p) out.set(s.getAttribute("name") ?? "", p);
  }
  return out;
}

/** Returns true if a formula was removed (calcChain must then be dropped). */
function writeCell(doc: XmlDoc, ref: string, value: string): boolean {
  const ns = doc.documentElement?.namespaceURI ?? MAIN_NS;
  const prefix = doc.documentElement?.prefix;
  const qn = (n: string) => (prefix ? `${prefix}:${n}` : n);
  const sheetData = doc.getElementsByTagNameNS(ns, "sheetData").item(0);
  if (!sheetData) throw new Error("sheetData missing");

  const { row: rowNum } = splitRef(ref);
  const colNum = colToNum(splitRef(ref).col);

  // Find or insert <row r=N> in ascending order.
  let rowEl: XmlEl | null = null;
  for (const r of childElements(sheetData, "row")) {
    const n = Number(r.getAttribute("r"));
    if (n === rowNum) {
      rowEl = r;
      break;
    }
    if (n > rowNum) {
      rowEl = doc.createElementNS(ns, qn("row"));
      rowEl.setAttribute("r", String(rowNum));
      sheetData.insertBefore(rowEl, r);
      break;
    }
  }
  if (!rowEl) {
    rowEl = doc.createElementNS(ns, qn("row"));
    rowEl.setAttribute("r", String(rowNum));
    sheetData.appendChild(rowEl);
  }
  // A stale `spans` hint can make Excel "repair" the file; it is optional.
  rowEl.removeAttribute("spans");

  // Find or insert <c r=REF> in column order.
  let cEl: XmlEl | null = null;
  for (const c of childElements(rowEl, "c")) {
    const cr = c.getAttribute("r");
    const n = cr ? colToNum(splitRef(cr).col) : 0;
    if (n === colNum) {
      cEl = c;
      break;
    }
    if (n > colNum) {
      cEl = doc.createElementNS(ns, qn("c"));
      cEl.setAttribute("r", ref);
      rowEl.insertBefore(cEl, c);
      break;
    }
  }
  if (!cEl) {
    cEl = doc.createElementNS(ns, qn("c"));
    cEl.setAttribute("r", ref);
    rowEl.appendChild(cEl);
  }

  let removedFormula = false;
  while (cEl.firstChild) {
    const child = cEl.firstChild as XmlEl;
    if (child.nodeType === 1 && child.localName === "f") removedFormula = true;
    cEl.removeChild(child);
  }
  // Keep `s` (style index) untouched; switch type to inline string.
  cEl.setAttribute("t", "inlineStr");
  const is = doc.createElementNS(ns, qn("is"));
  const t = doc.createElementNS(ns, qn("t"));
  t.setAttribute("xml:space", "preserve");
  t.appendChild(doc.createTextNode(value));
  is.appendChild(t);
  cEl.appendChild(is);
  return removedFormula;
}

async function dropCalcChain(zip: JSZip) {
  if (!zip.file("xl/calcChain.xml")) return;
  zip.remove("xl/calcChain.xml");
  const ctPath = "[Content_Types].xml";
  const ct = await zip.file(ctPath)?.async("string");
  if (ct) zip.file(ctPath, ct.replace(/<Override[^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/g, ""));
  const relsPath = "xl/_rels/workbook.xml.rels";
  const rels = await zip.file(relsPath)?.async("string");
  if (rels) zip.file(relsPath, rels.replace(/<Relationship[^>]*Target="[^"]*calcChain\.xml"[^>]*\/>/g, ""));
}

export async function writeAnswers(original: Buffer, writes: CellWrite[]): Promise<Buffer> {
  const zip = await JSZip.loadAsync(original);
  const paths = await sheetPathsByName(zip);

  const bySheet = new Map<string, CellWrite[]>();
  for (const w of writes) {
    const list = bySheet.get(w.sheetName) ?? [];
    list.push(w);
    bySheet.set(w.sheetName, list);
  }

  let formulaRemoved = false;
  for (const [sheetName, list] of bySheet) {
    const p = paths.get(sheetName);
    if (!p) throw new Error(`Sheet not found in workbook: ${sheetName}`);
    const xml = await zip.file(p)?.async("string");
    if (!xml) throw new Error(`Sheet part missing: ${p}`);
    const doc = parse(xml);
    for (const w of list) formulaRemoved = writeCell(doc, w.cell, w.value) || formulaRemoved;
    zip.file(p, serialize(doc));
  }
  if (formulaRemoved) await dropCalcChain(zip);

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
