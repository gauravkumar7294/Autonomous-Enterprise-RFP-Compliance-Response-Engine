// Generates n8n_workflows/*.json (importable via the n8n UI or `n8n import:workflow`).
// Run: node scripts/build-n8n-workflows.mjs
import { writeFileSync } from "node:fs";

const API = "={{ $env.REVOPS_API_URL }}";
const authHeader = { sendHeaders: true, headerParameters: { parameters: [{ name: "x-api-key", value: "={{ $env.REVOPS_API_KEY }}" }] } };
let id = 0;
const node = (name, type, typeVersion, position, parameters, extra = {}) => ({ id: `n${++id}`, name, type, typeVersion, position, parameters, ...extra });
const post = (name, position, path, jsonBody, extra = {}) =>
  node(name, "n8n-nodes-base.httpRequest", 4.2, position, {
    method: "POST", url: `${API}${path}`, ...authHeader, sendBody: true, specifyBody: "json", jsonBody,
    options: { timeout: 120000, response: { response: { neverError: false } } },
  }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, ...extra });
const webhook = (name, position, path, extra = {}) =>
  node(name, "n8n-nodes-base.webhook", 2, position, { httpMethod: "POST", path, responseMode: "onReceived", options: {}, ...extra }, { webhookId: path });
const rule = (key, left, right) => ({
  conditions: { options: { caseSensitive: true, leftValue: "", typeValidation: "loose" }, combinator: "and",
    conditions: [{ leftValue: left, rightValue: right, operator: { type: typeof right === "boolean" ? "boolean" : "string", operation: "equals" } }] },
  renameOutput: true, outputKey: key,
});
const sw = (name, position, rules) => node(name, "n8n-nodes-base.switch", 3, position, { rules: { values: rules }, options: { fallbackOutput: "extra" } });
const noop = (name, position) => node(name, "n8n-nodes-base.noOp", 1, position, {});
const link = (...targets) => ({ main: targets.map((t) => (t ? [].concat(t).map((n) => ({ node: n, type: "main", index: 0 })) : [])) });
const wf = (name, nodes, connections, notes) => ({ name, nodes: [node("README", "n8n-nodes-base.stickyNote", 1, [-400, -260], { content: notes, height: 300, width: 380 }), ...nodes], connections, active: false, settings: { executionOrder: "v1", saveManualExecutions: true } });
// Stable 16-char ids: re-importing updates these workflows instead of duplicating them.
const save = (file, w) => writeFileSync(new URL(`../n8n_workflows/${file}`, import.meta.url), JSON.stringify({ id: `revopsWf${file.slice(0, 2)}engine`.slice(0, 16), ...w }, null, 2) + "\n");

// 01 ───────── Inbound lead → engine (enrich, score, route) → channel router
save("01_inbound_lead_trigger.json", wf(
  "RevOps 01 · Inbound lead trigger",
  [
    webhook("Lead form webhook", [0, 0], "lead-intake"),
    post("Ingest lead (enrich + score + route)", [240, 0], "/leads/ingest",
      `={{ JSON.stringify({ lead: { email: $json.body.email, phone: $json.body.phone || undefined, fullName: $json.body.fullName || $json.body.name, title: $json.body.title || undefined, companyName: $json.body.companyName || $json.body.company, companyDomain: $json.body.companyDomain || ($json.body.email || '').split('@')[1], timezone: $json.body.timezone || 'UTC', source: $json.body.source || 'inbound_form' } }) }}`),
    sw("Route by next action", [500, 0], [
      rule("email sequence", "={{ $json.nextAction }}", "START_EMAIL_SEQUENCE"),
      rule("whatsapp sent", "={{ $json.nextAction }}", "WHATSAPP_SENT"),
      rule("nurture", "={{ $json.nextAction }}", "NURTURE"),
    ]),
    node("Start email sequence (workflow 02)", "n8n-nodes-base.httpRequest", 4.2, [780, -140], {
      method: "POST", url: "={{ $env.N8N_INTERNAL_URL }}/webhook/email-sequence", sendBody: true, specifyBody: "json",
      jsonBody: "={{ JSON.stringify({ leadId: $json.leadId }) }}", options: {},
    }),
    noop("Tier 1: WhatsApp already sent by engine", [780, 0]),
    noop("Tier 3: tagged for nurture in HubSpot", [780, 140]),
    noop("Duplicate lead (no action)", [780, 280]),
  ],
  {
    "Lead form webhook": link("Ingest lead (enrich + score + route)"),
    "Ingest lead (enrich + score + route)": link("Route by next action"),
    "Route by next action": link("Start email sequence (workflow 02)", "Tier 1: WhatsApp already sent by engine", "Tier 3: tagged for nurture in HubSpot", "Duplicate lead (no action)"),
  },
  "## 01 · Inbound lead trigger\nPOST a form submission to /webhook/lead-intake.\nThe engine dedupes, syncs HubSpot, enriches (Apollo + Perplexity), scores against the ICP and routes:\n- Tier 1 → WhatsApp sent instantly by the engine\n- Tier 2 → starts workflow 02 (email sequence)\n- Tier 3 → nurture tag\nEnv: REVOPS_API_URL, REVOPS_API_KEY, N8N_INTERNAL_URL",
));

// 02 ───────── Stateful 3-step email sequence with business-hour waits and reply-stop
id = 0;
save("02_email_drip_scheduler.json", wf(
  "RevOps 02 · Email drip scheduler",
  [
    webhook("Start sequence", [0, 0], "email-sequence"),
    // The URL is an n8n expression; on loop-backs $json is the Wait output, so the lead id comes from the trigger.
    post("Advance sequence", [240, 0], "/sequences/{{ $('Start sequence').first().json.body.leadId }}/advance", "{}"),
    sw("What next?", [500, 0], [
      rule("sent, more steps", "={{ $json.action === 'SENT' && $json.done === false }}", true),
      rule("outside business hours", "={{ $json.action }}", "WAIT_UNTIL"),
    ]),
    node("Wait until next step (72h / 96h)", "n8n-nodes-base.wait", 1.1, [780, -120], { resume: "timeInterval", amount: "={{ $json.nextDelayHours }}", unit: "hours" }, { webhookId: "seq-wait-interval" }),
    node("Wait for prospect's business hours", "n8n-nodes-base.wait", 1.1, [780, 40], { resume: "specificTime", dateTime: "={{ $json.until }}" }, { webhookId: "seq-wait-until" }),
    noop("Stopped (replied, opted out, paused or done)", [780, 200]),
  ],
  {
    "Start sequence": link("Advance sequence"),
    "Advance sequence": link("What next?"),
    "What next?": link("Wait until next step (72h / 96h)", "Wait for prospect's business hours", "Stopped (replied, opted out, paused or done)"),
    "Wait until next step (72h / 96h)": link("Advance sequence"),
    "Wait for prospect's business hours": link("Advance sequence"),
  },
  "## 02 · Email drip scheduler\nStarted by workflow 01 with { leadId }.\nLoop: call /sequences/:leadId/advance →\n- SENT → wait nextDelayHours, loop\n- WAIT_UNTIL → wait until the prospect's next business hour, loop\n- STOP → end (prospect replied, opted out, a human took over, or step 3 sent)\nThe engine decides everything; sends are idempotent per step, so retries never double-send.",
));

// 03 ───────── Inbound replies (WhatsApp via Twilio + email) → engine reply router
id = 0;
save("03_whatsapp_reply_handler.json", wf(
  "RevOps 03 · Reply handler (WhatsApp + email)",
  [
    webhook("Twilio WhatsApp webhook", [0, -100], "whatsapp-inbound", { authentication: "basicAuth" }),
    node("Normalise Twilio payload", "n8n-nodes-base.code", 2, [240, -100], {
      jsCode: "const b = $input.first().json.body;\nreturn [{ json: { channel: 'WHATSAPP', providerMessageId: b.MessageSid, from: b.From, body: b.Body || '', receivedAt: new Date().toISOString() } }];",
    }),
    webhook("Inbound email webhook", [0, 100], "email-inbound"),
    node("Normalise email payload", "n8n-nodes-base.code", 2, [240, 100], {
      jsCode: "// Works with Resend/Postmark/Mailgun-style inbound JSON. Adjust field names to your provider.\nconst b = $input.first().json.body;\nconst text = (b.text || b.TextBody || b['stripped-text'] || '').split(/\\n>|\\nOn .+ wrote:/)[0].trim();\nreturn [{ json: { channel: 'EMAIL', providerMessageId: b.messageId || b.MessageID || b['Message-Id'], from: b.from || b.From || b.sender, body: text, threadId: b.inReplyTo || b['In-Reply-To'] || undefined } }];",
    }),
    post("Reply router (classify, book, reply or escalate)", [500, 0], "/webhooks/inbound-reply", "={{ JSON.stringify($json) }}"),
    sw("Outcome", [780, 0], [
      rule("booked", "={{ $json.status }}", "BOOKED"),
      rule("needs human", "={{ $json.status }}", "HITL"),
    ]),
    noop("Meeting booked (HubSpot + Slack updated by engine)", [1040, -120]),
    noop("Slack approval card sent by engine", [1040, 20]),
    noop("Replied / unsubscribed / ignored", [1040, 160]),
  ],
  {
    "Twilio WhatsApp webhook": link("Normalise Twilio payload"),
    "Inbound email webhook": link("Normalise email payload"),
    "Normalise Twilio payload": link("Reply router (classify, book, reply or escalate)"),
    "Normalise email payload": link("Reply router (classify, book, reply or escalate)"),
    "Reply router (classify, book, reply or escalate)": link("Outcome"),
    Outcome: link("Meeting booked (HubSpot + Slack updated by engine)", "Slack approval card sent by engine", "Replied / unsubscribed / ignored"),
  },
  "## 03 · Reply handler\nTwilio → https://user:pass@<n8n>/webhook/whatsapp-inbound (basic auth credential on the webhook node).\nEmail provider inbound route → /webhook/email-inbound.\nBoth are normalised and sent to /webhooks/inbound-reply. The engine runs the STOP check first, then classifies with the full thread from Postgres, books via Cal.com, replies, or pauses and sends a Slack approval card.\nRetries are safe: the provider message id is the idempotency key.\nTip: you can also point Twilio straight at the engine's /webhooks/twilio, which verifies Twilio's signature.",
));

// 04 ───────── Cal.com booking / cancellation webhook → engine (HubSpot + Slack sync)
id = 0;
save("04_calcom_booking_sync.json", wf(
  "RevOps 04 · Cal.com booking sync",
  [
    webhook("Cal.com webhook", [0, 0], "calcom-events"),
    post("Sync booking to lead, HubSpot, Slack", [260, 0], "/webhooks/calcom", "={{ JSON.stringify({ triggerEvent: $json.body.triggerEvent, payload: $json.body.payload }) }}"),
    sw("Event", [520, 0], [rule("cancelled", "={{ $json.booking }}", "CANCELLED")]),
    noop("Cancelled: lead back to ENGAGED, rep alerted in Slack", [780, -80]),
    noop("Created / rescheduled: deal moved to meeting stage", [780, 80]),
  ],
  {
    "Cal.com webhook": link("Sync booking to lead, HubSpot, Slack"),
    "Sync booking to lead, HubSpot, Slack": link("Event"),
    Event: link("Cancelled: lead back to ENGAGED, rep alerted in Slack", "Created / rescheduled: deal moved to meeting stage"),
  },
  "## 04 · Cal.com booking sync\nIn Cal.com → Settings → Developer → Webhooks, subscribe BOOKING_CREATED, BOOKING_RESCHEDULED, BOOKING_CANCELLED to <n8n>/webhook/calcom-events.\nCatches bookings made outside the agent (e.g. the prospect used the link directly) and cancellations.\nAlternative: point Cal.com straight at the engine's /webhooks/calcom with a webhook secret (signature verified).",
));
console.log("n8n workflows written");
