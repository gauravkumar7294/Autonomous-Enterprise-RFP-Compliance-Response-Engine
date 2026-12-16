import OpenAI from "openai";
import { config } from "./config.js";

let client: OpenAI | null = null;
/** Lazy so code paths that never call the LLM (tests, heuristic triage) need no API key. */
export const openai = (): OpenAI => (client ??= new OpenAI({ apiKey: config.OPENAI_API_KEY || undefined }));

export async function embed(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  // Batch to stay under request limits.
  for (let i = 0; i < texts.length; i += 96) {
    const batch = texts.slice(i, i + 96);
    const res = await openai().embeddings.create({
      model: config.OPENAI_EMBEDDING_MODEL,
      input: batch,
      dimensions: config.EMBEDDING_DIMENSIONS,
    });
    for (const d of res.data) out.push(d.embedding);
  }
  return out;
}

export async function embedOne(text: string): Promise<number[]> {
  const [v] = await embed([text]);
  if (!v) throw new Error("Embedding failed");
  return v;
}
