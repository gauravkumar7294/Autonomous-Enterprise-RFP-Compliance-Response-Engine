/** Slack human-in-the-loop: an approval card with Approve / Reject buttons that call back /hitl/slack-actions. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../core/config.js";
import type { HitlTask, Lead } from "../schemas/domain.js";
import { httpJson, type Outbox } from "./http.js";

export interface SlackService {
  sendApprovalCard(task: HitlTask, lead: Lead, prospectMessage: string): Promise<void>;
  notify(text: string): Promise<void>;
}

function card(task: HitlTask, lead: Lead, prospectMessage: string) {
  const quote = (s: string) => s.split("\n").map((l) => `> ${l}`).join("\n");
  return [
    { type: "header", text: { type: "plain_text", text: "Reply needs your review" } },
    {
      type: "section",
      fields: [
        { type: "mrkdwn", text: `*Lead*\n${lead.fullName} (${lead.title ?? "unknown title"}), ${lead.companyName}` },
        { type: "mrkdwn", text: `*Intent*\n${task.intent} (confidence ${task.confidence.toFixed(2)})` },
      ],
    },
    { type: "section", text: { type: "mrkdwn", text: `*Why paused*\n${task.reason}` } },
    { type: "section", text: { type: "mrkdwn", text: `*Prospect wrote*\n${quote(prospectMessage.slice(0, 1500))}` } },
    { type: "section", text: { type: "mrkdwn", text: `*Drafted reply*\n${quote(task.draftReply)}` } },
    {
      type: "actions",
      block_id: "hitl",
      elements: [
        { type: "button", style: "primary", text: { type: "plain_text", text: "Approve & send" }, action_id: "hitl_approve", value: task.id },
        { type: "button", style: "danger", text: { type: "plain_text", text: "Reject (I'll reply myself)" }, action_id: "hitl_reject", value: task.id },
      ],
    },
  ];
}

export class LiveSlack implements SlackService {
  private async post(body: Record<string, unknown>) {
    const res = await httpJson<{ ok: boolean; error?: string }>("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: { authorization: `Bearer ${config.SLACK_BOT_TOKEN}`, "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ channel: config.SLACK_CHANNEL, ...body }),
    });
    if (!res.ok) throw new Error(`slack: ${res.error}`);
  }
  sendApprovalCard(task: HitlTask, lead: Lead, prospectMessage: string) {
    return this.post({ text: `Reply from ${lead.fullName} needs review`, blocks: card(task, lead, prospectMessage) });
  }
  notify(text: string) {
    return this.post({ text });
  }
}

export class MockSlack implements SlackService {
  constructor(private outbox: Outbox) {}
  async sendApprovalCard(task: HitlTask, lead: Lead, prospectMessage: string) {
    this.outbox.record("slack", "approval_card", { taskId: task.id, lead: lead.email, reason: task.reason, draft: task.draftReply, blocks: card(task, lead, prospectMessage) });
  }
  async notify(text: string) {
    this.outbox.record("slack", "notify", { text });
  }
}

/** Slack request signing: v0=hex(HMAC-SHA256(secret, "v0:{timestamp}:{rawBody}")), rejected after 5 minutes. */
export function verifySlackSignature(secret: string, rawBody: string, timestamp: string | undefined, signature: string | undefined, nowSec = Date.now() / 1000): boolean {
  if (!timestamp || !signature || Math.abs(nowSec - Number(timestamp)) > 300) return false;
  const expected = `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${rawBody}`).digest("hex")}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
