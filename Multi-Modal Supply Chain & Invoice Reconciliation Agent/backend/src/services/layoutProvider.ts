/**
 * Word-level layout for pages without a text layer (scans, photos), from Azure AI Document
 * Intelligence "prebuilt-read". Optional: without credentials, scanned pages are grounded with
 * the vision model's own pixel boxes instead.
 */
import { azureLayoutEnabled, config } from "../core/config.js";
import type { LayoutWord } from "./pdfProcessor.js";

const API_VERSION = "2024-11-30";

interface AzureWord {
  content: string;
  polygon?: number[];
  confidence?: number;
}
interface AzurePage {
  pageNumber: number;
  width: number;
  height: number;
  words?: AzureWord[];
}

export async function ocrPageWords(png: Uint8Array, pageNo: number): Promise<LayoutWord[]> {
  if (!azureLayoutEnabled()) return [];
  const base = config.AZURE_DI_ENDPOINT.replace(/\/$/, "");
  const res = await fetch(
    `${base}/documentintelligence/documentModels/prebuilt-read:analyze?api-version=${API_VERSION}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "Ocp-Apim-Subscription-Key": config.AZURE_DI_KEY },
      body: JSON.stringify({ base64Source: Buffer.from(png).toString("base64") }),
    },
  );
  if (res.status !== 202) throw new Error(`Azure DI analyze failed: ${res.status} ${await res.text()}`);
  const operation = res.headers.get("operation-location");
  if (!operation) throw new Error("Azure DI: no Operation-Location header");

  for (let attempt = 0; attempt < 60; attempt++) {
    await new Promise((r) => setTimeout(r, 1000));
    const poll = await fetch(operation, { headers: { "Ocp-Apim-Subscription-Key": config.AZURE_DI_KEY } });
    const body = (await poll.json()) as { status: string; analyzeResult?: { pages?: AzurePage[] }; error?: unknown };
    if (body.status === "failed") throw new Error(`Azure DI analysis failed: ${JSON.stringify(body.error)}`);
    if (body.status !== "succeeded") continue;
    const words: LayoutWord[] = [];
    for (const p of body.analyzeResult?.pages ?? []) {
      for (const w of p.words ?? []) {
        if (!w.polygon || w.polygon.length < 8) continue;
        const xs = [w.polygon[0]!, w.polygon[2]!, w.polygon[4]!, w.polygon[6]!];
        const ys = [w.polygon[1]!, w.polygon[3]!, w.polygon[5]!, w.polygon[7]!];
        const x0 = Math.min(...xs);
        const y0 = Math.min(...ys);
        words.push({
          text: w.content,
          page: pageNo,
          box: [x0 / p.width, y0 / p.height, (Math.max(...xs) - x0) / p.width, (Math.max(...ys) - y0) / p.height],
          source: "ocr",
        });
      }
    }
    return words;
  }
  throw new Error("Azure DI analysis timed out");
}
