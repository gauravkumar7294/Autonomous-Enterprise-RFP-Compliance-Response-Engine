import { WebClient } from "@slack/web-api";
import { config } from "../core/config.js";
import type { QuestionRow } from "./rfpWorkflow.js";

/** Block Kit builder for SME review requests. Button `value` carries only the question id. */

const client = new WebClient(config.SLACK_BOT_TOKEN || undefined);

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function reviewBlocks(q: QuestionRow, resolved?: { by: string; action: string }) {
  const conf = q.confidence_score ?? 0;
  const sources =
    q.citations.length > 0
      ? q.citations.map((c) => `• *${c.document}*${c.section ? ` — ${c.section}` : ""}: _"${truncate(c.quote, 140)}"_`).join("\n")
      : "_No supporting sources found_";

  const blocks: Record<string, unknown>[] = [
    {
      type: "header",
      text: { type: "plain_text", text: `RFP review needed · ${(conf * 100).toFixed(0)}% confidence` },
    },
    {
      type: "context",
      elements: [{ type: "mrkdwn", text: `*${q.category ?? "General"}* · \`${q.sheet_name}!${q.answer_cell}\`` }],
    },
    { type: "section", text: { type: "mrkdwn", text: `*Question*\n${truncate(q.question_text, 2800)}` } },
    { type: "section", text: { type: "mrkdwn", text: `*AI draft*\n${truncate(q.draft_answer ?? "", 2800)}` } },
    { type: "section", text: { type: "mrkdwn", text: `*Sources*\n${truncate(sources, 2900)}` } },
  ];
  if (q.guardrail_notes) {
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `:warning: ${truncate(q.guardrail_notes, 2900)}` }] });
  }
  if (resolved) {
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `:white_check_mark: ${resolved.action} by <@${resolved.by}>` }] });
  } else {
    blocks.push({
      type: "actions",
      block_id: "rfp_review",
      elements: [
        { type: "button", style: "primary", action_id: "rfp_approve", text: { type: "plain_text", text: "Approve" }, value: q.id },
        { type: "button", action_id: "rfp_edit", text: { type: "plain_text", text: "Edit" }, value: q.id },
        {
          type: "button",
          action_id: "rfp_open",
          text: { type: "plain_text", text: "Open in dashboard" },
          url: `${config.WEB_PUBLIC_URL}/rfps/${q.project_id}?q=${q.id}`,
        },
      ],
    });
  }
  return blocks;
}

export async function postReviewRequest(q: QuestionRow): Promise<{ channel: string; ts: string }> {
  const res = await client.chat.postMessage({
    channel: config.SLACK_REVIEW_CHANNEL,
    text: `RFP review needed: ${truncate(q.question_text, 150)}`,
    blocks: reviewBlocks(q) as never,
  });
  if (!res.ok || !res.channel || !res.ts) throw new Error(`Slack post failed: ${res.error}`);
  return { channel: res.channel, ts: res.ts };
}

export async function markResolved(q: QuestionRow, by: string, action: string) {
  if (!q.slack_channel || !q.slack_ts) return;
  await client.chat.update({
    channel: q.slack_channel,
    ts: q.slack_ts,
    text: `RFP answer ${action}`,
    blocks: reviewBlocks(q, { by, action }) as never,
  });
}

/** Plain notification to the review channel (expiry alerts, automation summaries). */
export async function postMessage(text: string) {
  await client.chat.postMessage({ channel: config.SLACK_REVIEW_CHANNEL, text });
}
