/**
 * End-to-end demo with no API keys and no database: three leads go through ingest, routing, the
 * email sequence, replies, booking, opt-out and human review. Run: npm run demo
 */
process.env.STORE = "memory";
// Offline by default so the demo is free and repeatable; `npm run demo -- --live` uses Claude (needs credits).
if (!process.argv.includes("--live")) process.env.LLM_PROVIDER = "heuristic";
process.env.NODE_ENV ??= "development";
const { makeEngine, PERSONAS, replyFrom } = await import("../testing/harness.js");
const { defaultLlm } = await import("../agents/context.js");

const llm = defaultLlm();
const { engine, outbox, clock, store } = makeEngine({ llm });
const line = (t: string) => console.log(`\n━━ ${t} ${"━".repeat(Math.max(0, 70 - t.length))}`);
const wrap = (s: string) => s.replace(/\n/g, "\n      ");

console.log(`RevOps Engine demo · model: ${llm?.model ?? "offline heuristics"} · integrations: mock · clock: Mon 4 Jan 2027, 10:00 New York`);

line("Phase 1+2 · ingest, enrich, score, route");
const results = [];
for (const p of Object.values(PERSONAS)) results.push({ name: p.fullName, company: p.companyName, ...(await engine.ingestLead(p)) });
console.table(results.map((r) => ({ lead: `${r.name} (${r.company})`, score: r.score, tier: r.tier, channel: r.channel, next: r.nextAction })));
const wa = outbox.of("whatsapp", "template")[0];
console.log(`  WhatsApp hook sent to Maya:\n      "${wa?.payload.body}"`);

line("Phase 2b · Ravi's email sequence (n8n calls /advance after each wait)");
const ravi = results[1]!.leadId;
console.log("  Mon 20:30 Kolkata:", JSON.stringify(await engine.advanceSequence(ravi)));
clock.now = new Date("2027-01-05T05:00:00Z");
const step1 = await engine.advanceSequence(ravi);
console.log("  Tue 10:30 Kolkata:", JSON.stringify(step1));
const email = outbox.of("email", "send")[0]!;
console.log(`      Subject: ${email.payload.subject}\n      ${wrap(String(email.payload.text))}`);

line("Phase 3 · replies");
clock.now = new Date("2027-01-04T15:00:00Z");
const show = async (who: string, from: string, body: string, ch: "WHATSAPP" | "EMAIL" = "WHATSAPP") => {
  const r = await engine.handleInboundReply(replyFrom(from, body, ch));
  console.log(`\n  ${who}: "${body}"\n    → ${r.status}${r.intent ? ` · ${r.intent} (${r.confidence?.toFixed(2)})` : ""}${r.reasons ? ` · ${r.reasons.join("; ")}` : ""}`);
  if (r.reply) console.log(`      ${wrap(r.reply)}`);
  return r;
};
await show("Maya", PERSONAS.hot.phone, "Can we chat Thursday afternoon?");
await show("Maya", PERSONAS.hot.phone, "2 works");
await show("Ravi", PERSONAS.warm.email, "Interesting. We'd need custom enterprise pricing and your DPA before a call.", "EMAIL");
await show("Dana", PERSONAS.cold.phone, "STOP");

line("Human review queue (Slack approval cards)");
for (const t of await store.listHitlTasks("PENDING")) console.log(`  • ${t.intent} · ${t.reason}\n    draft: "${t.draftReply}"`);

line("Final lead states");
console.table((await store.listLeads()).map((l) => ({ lead: l.fullName, tier: l.tier, status: l.status })));
console.log("\nCalls the mock integrations received:");
console.table(Object.entries(outbox.entries.reduce<Record<string, number>>((a, e) => ({ ...a, [`${e.provider}.${e.action}`]: (a[`${e.provider}.${e.action}`] ?? 0) + 1 }), {})).map(([call, count]) => ({ call, count })));
