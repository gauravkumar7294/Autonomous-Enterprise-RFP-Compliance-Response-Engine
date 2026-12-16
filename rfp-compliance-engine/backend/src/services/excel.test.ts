import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { buildSampleRfp } from "../scripts/makeSampleRfp.js";
import { parseWorkbook } from "./excelParser.js";
import { writeAnswers } from "./excelWriter.js";
import { heuristicTriage } from "./questionTriage.js";
import { chunkPages } from "./chunker.js";

describe("excelParser", () => {
  it("maps question/answer/comment columns across messy tabs and skips hidden sheets", async () => {
    const res = await parseWorkbook(await buildSampleRfp());
    const security = res.sheets.find((s) => s.sheetName === "Security")!;
    expect(security).toMatchObject({ headerRow: 4, questionCol: 3, answerCol: 4, commentCol: 5, strategy: "header" });
    const legal = res.sheets.find((s) => s.sheetName === "Legal & Privacy")!;
    expect(legal).toMatchObject({ headerRow: 1, questionCol: 1, answerCol: 2, commentCol: 3 });
    expect(res.skippedSheets.map((s) => s.sheetName)).toContain("_lists");

    const dp01 = res.rows.find((r) => r.questionText.startsWith("Is customer data encrypted"))!;
    expect(dp01).toMatchObject({ sheetName: "Security", questionCell: "C6", answerCell: "D6", commentCell: "E6" });
    expect(dp01.contextText).toContain("DP-01");
  });

  it("heuristic triage drops section headers and instructions", async () => {
    const res = await parseWorkbook(await buildSampleRfp());
    const kept = res.rows.map(heuristicTriage).filter(Boolean);
    const texts = kept.map((r) => r!.questionText);
    expect(texts.some((t) => t.startsWith("Note:"))).toBe(false);
    expect(texts.some((t) => /^\d\. /.test(t))).toBe(false);
    expect(kept.length).toBe(18);
  });
});

describe("excelWriter", () => {
  it("writes exact cells while preserving formulas, validations, styles and hidden sheets", async () => {
    const original = await buildSampleRfp();
    const out = await writeAnswers(original, [
      { sheetName: "Security", cell: "D6", value: "Yes. AES-256 via AWS KMS." },
      { sheetName: "Security", cell: "E6", value: "Source: Information Security Policy §Encryption" },
      { sheetName: "Legal & Privacy", cell: "B2", value: "Yes — SCCs (2021)." },
      { sheetName: "Legal & Privacy", cell: "Z40", value: "new row + column" },
    ]);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(out as unknown as ArrayBuffer);
    const sec = wb.getWorksheet("Security")!;
    expect(sec.getCell("D6").text).toBe("Yes. AES-256 via AWS KMS.");
    expect(sec.getCell("E6").text).toContain("Information Security Policy");
    expect(sec.getCell("D6").dataValidation?.type).toBe("list");
    expect(sec.getCell("D6").alignment?.wrapText).toBe(true);
    expect(sec.getRow(4).getCell(1).font?.bold).toBe(true);
    expect(sec.getCell("B1").isMerged).toBe(true);

    const tallyRow = sec.getColumn(3).values.findIndex((v) => v === "Answered:");
    const tally = sec.getCell(`D${tallyRow}`).value as ExcelJS.CellFormulaValue;
    expect(tally.formula).toMatch(/^COUNTA\(D\d+:D\d+\)$/);

    expect(wb.getWorksheet("Legal & Privacy")!.getCell("B2").text).toBe("Yes — SCCs (2021).");
    expect(wb.getWorksheet("Legal & Privacy")!.getCell("Z40").text).toBe("new row + column");
    expect(wb.getWorksheet("_lists")!.state).toBe("hidden");

    // Untouched parts are byte-identical.
    const [a, b] = await Promise.all([JSZip.loadAsync(original), JSZip.loadAsync(out)]);
    expect(await b.file("xl/styles.xml")!.async("string")).toBe(await a.file("xl/styles.xml")!.async("string"));
  });

  it("rejects unknown sheets", async () => {
    await expect(writeAnswers(await buildSampleRfp(), [{ sheetName: "Nope", cell: "A1", value: "x" }])).rejects.toThrow(/Sheet not found/);
  });
});

describe("chunker", () => {
  it("keeps section titles as metadata", () => {
    const chunks = chunkPages([{ page: 1, markdown: "# Policy\n\n## Encryption\nAll data is encrypted with AES-256 at rest and TLS 1.2+ in transit.\n\n## Logging\nLogs are retained for one year in a central SIEM." }]);
    expect(chunks.map((c) => c.sectionTitle)).toEqual(["Encryption", "Logging"]);
  });
});
