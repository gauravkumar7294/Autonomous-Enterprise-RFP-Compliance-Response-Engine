import type { ReplyClassification } from "../schemas/agents.js";

/** The CRM timeline note written after every automated reply. */
export function scheduleClassifierNote(prospect: string, c: ReplyClassification, reply: string): string {
  return [
    `<b>RevOps Engine</b>: inbound reply classified as <b>${c.intent}</b> (confidence ${c.confidence.toFixed(2)}).`,
    `<br><i>Prospect:</i> ${escape(prospect.slice(0, 1000))}`,
    `<br><i>Auto-reply:</i> ${escape(reply)}`,
  ].join("");
}
const escape = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
