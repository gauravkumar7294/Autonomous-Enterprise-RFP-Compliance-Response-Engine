import { config, useClaude } from "../core/config.js";
import { ClaudeLlm, type StructuredLlm } from "../core/llm.js";

/** The model every agent uses, or null for the deterministic offline heuristics. */
export function defaultLlm(): StructuredLlm | null {
  return useClaude() ? new ClaudeLlm() : null;
}

export const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? fullName;
export const senderFirst = () => firstName(config.SENDER_NAME);
