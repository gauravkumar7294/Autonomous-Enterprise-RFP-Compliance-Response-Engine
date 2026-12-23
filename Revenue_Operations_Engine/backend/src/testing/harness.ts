/** Test harness: in-memory store, mock providers, heuristic agents, and a controllable clock. */
import { MemoryStore } from "../db/memoryStore.js";
import { RevOpsEngine } from "../pipeline/engine.js";
import type { LeadInput } from "../schemas/api.js";
import { mockProviders } from "../services/index.js";
import type { StructuredLlm } from "../core/llm.js";

// Monday 4 Jan 2027, 15:00 UTC = 10:00 in New York (sales team) = 15:00 in London.
export const MONDAY_10AM_NY = new Date("2027-01-04T15:00:00Z");

export function makeEngine(opts: { now?: Date; llm?: StructuredLlm | null } = {}) {
  const clock = { now: opts.now ?? MONDAY_10AM_NY };
  const store = new MemoryStore();
  const providers = mockProviders();
  const engine = new RevOpsEngine(store, providers, opts.llm ?? null, () => clock.now);
  return { engine, store, providers, outbox: providers.outbox, clock };
}

export const PERSONAS = {
  hot: { email: "maya@acmecloud.io", phone: "+447700900123", fullName: "Maya Chen", title: "VP of Sales", companyName: "AcmeCloud", companyDomain: "acmecloud.io", timezone: "Europe/London", source: "inbound_form" },
  warm: { email: "ravi@brightledger.com", fullName: "Ravi Patel", title: "Revenue Operations Manager", companyName: "BrightLedger", companyDomain: "brightledger.com", timezone: "Asia/Kolkata", source: "csv_batch" },
  cold: { email: "dana@cityparks.gov", phone: "+13125550100", fullName: "Dana Brooks", title: "Program Coordinator", companyName: "City Parks Dept", companyDomain: "cityparks.gov", timezone: "America/Chicago", source: "csv_batch" },
} satisfies Record<string, LeadInput>;

let n = 0;
export const replyFrom = (from: string, body: string, channel: "WHATSAPP" | "EMAIL" = "WHATSAPP") => ({ channel, providerMessageId: `msg-${++n}`, from, body });
