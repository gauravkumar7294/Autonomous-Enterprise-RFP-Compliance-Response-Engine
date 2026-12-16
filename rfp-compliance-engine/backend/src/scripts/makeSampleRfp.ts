import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";

/**
 * Generates a deliberately messy security questionnaire:
 * banner rows above the header, merged section headers, instructions mixed
 * into question rows, dropdown validation on the answer column, a formula
 * tally the export must not break, and a hidden helper sheet.
 */

export async function buildSampleRfp(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();

  // ---- Sheet 1: Security ----
  const sec = wb.addWorksheet("Security");
  sec.getCell("A1").value = "Globex Vendor Security Assessment 2027";
  sec.getCell("A1").font = { bold: true, size: 16 };
  sec.mergeCells("A1:E1");
  sec.getCell("A2").value = "Please answer every question. Use the Comments column to reference supporting evidence.";
  sec.mergeCells("A2:E2");
  sec.addRow([]);
  const header = sec.addRow(["ID", "Domain", "Question", "Response", "Comments / Evidence"]);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3864" } }));

  const rows: [string, string, string][] = [
    ["", "", "1. Data Protection"],
    ["DP-01", "Encryption", "Is customer data encrypted at rest? If yes, specify the algorithm."],
    ["DP-02", "Encryption", "Which TLS versions are supported for data in transit?"],
    ["DP-03", "Encryption", "Do you support customer-managed encryption keys (BYOK)?"],
    ["DP-04", "Retention", "How long after contract termination is customer data deleted?"],
    ["", "", "2. Access Control"],
    ["AC-01", "IAM", "Is multi-factor authentication required for administrative access to production?"],
    ["AC-02", "IAM", "How frequently are user access reviews performed?"],
    ["AC-03", "IAM", "Does the application support SAML-based single sign-on for our users?"],
    ["", "", "Note: answers in this section may be validated during an on-site audit."],
    ["", "", "3. Operations"],
    ["OP-01", "VM", "Describe your vulnerability remediation timelines for critical and high findings."],
    ["OP-02", "Pentest", "When was your most recent third-party penetration test?"],
    ["OP-03", "IR", "Within what timeframe will you notify us of a security incident affecting our data?"],
    ["OP-04", "Physical", "Do you operate your own data centers? If so, describe physical security controls."],
    ["OP-05", "Quantum", "Have you implemented post-quantum cryptography for all key exchanges?"],
  ];
  const firstDataRow = sec.rowCount + 1;
  for (const [id, domain, text] of rows) {
    const r = sec.addRow([id, domain, text, null, null]);
    if (!id && /^\d\./.test(text)) {
      r.font = { bold: true };
      sec.mergeCells(r.number, 3, r.number, 5);
    }
  }
  const lastDataRow = sec.rowCount;
  for (let r = firstDataRow; r <= lastDataRow; r++) {
    sec.getCell(`D${r}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ['"Yes,No,Partial,N/A"'],
      showErrorMessage: false, // allow free text too
    };
    sec.getCell(`D${r}`).alignment = { wrapText: true, vertical: "top" };
  }
  sec.addRow([]);
  const tally = sec.addRow(["", "", "Answered:", { formula: `COUNTA(D${firstDataRow}:D${lastDataRow})` }]);
  tally.font = { italic: true };
  sec.columns = [{ width: 8 }, { width: 14 }, { width: 70 }, { width: 50 }, { width: 40 }];

  // ---- Sheet 2: Legal & Privacy (different layout: no ID column, header in row 1) ----
  const legal = wb.addWorksheet("Legal & Privacy");
  legal.addRow(["Requirement", "Vendor Response", "Notes"]).font = { bold: true };
  legal.addRow(["Are you GDPR compliant, and what transfer mechanism do you use for EU personal data?"]);
  legal.addRow(["In which region is EU customer data stored?"]);
  legal.addRow(["How much notice do you give before engaging a new subprocessor?"]);
  legal.addRow(["What is your contractual uptime SLA?"]);
  legal.addRow(["Do you maintain cyber liability insurance? State the coverage limit."]);
  legal.addRow(["Will you accept unlimited liability for data breaches?"]);
  legal.columns = [{ width: 80 }, { width: 50 }, { width: 30 }];

  // ---- Hidden helper sheet ----
  const lists = wb.addWorksheet("_lists", { state: "hidden" });
  lists.addRow(["Yes"]);
  lists.addRow(["No"]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../samples/globex_security_questionnaire.xlsx");
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, await buildSampleRfp());
  console.log(`wrote ${out}`);
}
