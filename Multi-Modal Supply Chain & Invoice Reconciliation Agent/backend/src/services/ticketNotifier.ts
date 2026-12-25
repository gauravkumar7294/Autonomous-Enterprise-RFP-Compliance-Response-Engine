/**
 * Exception notifications: Slack (incoming webhook), Linear (GraphQL) and Jira Cloud (REST v3).
 * Each channel is optional; with none configured the exception is still in the Audit Dashboard.
 */
import { config } from "../core/config.js";
import type { DiscrepancyItem } from "../schemas/reconciliation.js";

export interface ExceptionNotice {
  runId: string;
  poNumber: string;
  vendor: string;
  invoiceNumber: string | null;
  invoiceTotal: string;
  recommendedPayable: string;
  variance: string;
  summary: string;
  blocking: DiscrepancyItem[];
  reminder?: boolean;
}

export interface NotifyResult {
  ticketUrl: string | null;
  channels: string[];
  errors: string[];
}

const auditUrl = (runId: string) => `${config.WEB_PUBLIC_URL}/audit/${runId}`;

function body(n: ExceptionNotice): string {
  return [
    `${n.reminder ? "REMINDER: still awaiting a decision. " : ""}${n.summary}`,
    "",
    ...n.blocking.slice(0, 15).map((d) => `- [${d.code}] ${d.message}`),
    n.blocking.length > 15 ? `- ... and ${n.blocking.length - 15} more` : "",
    "",
    `Review side-by-side evidence and decide: ${auditUrl(n.runId)}`,
  ]
    .filter((l) => l !== undefined)
    .join("\n");
}

const title = (n: ExceptionNotice) =>
  `Invoice exception: ${n.vendor} ${n.invoiceNumber ?? "(no number)"} on ${n.poNumber} (variance ${n.variance})`;

async function slack(n: ExceptionNotice): Promise<void> {
  const res = await fetch(config.SLACK_WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: title(n),
      blocks: [
        { type: "header", text: { type: "plain_text", text: n.reminder ? "Invoice exception (reminder)" : "Invoice exception", emoji: false } },
        {
          type: "section",
          fields: [
            { type: "mrkdwn", text: `*PO*\n${n.poNumber}` },
            { type: "mrkdwn", text: `*Vendor*\n${n.vendor}` },
            { type: "mrkdwn", text: `*Invoice*\n${n.invoiceNumber ?? "n/a"} for ${n.invoiceTotal}` },
            { type: "mrkdwn", text: `*Recommended*\n${n.recommendedPayable} (${n.variance})` },
          ],
        },
        { type: "section", text: { type: "mrkdwn", text: n.blocking.slice(0, 8).map((d) => `• ${d.message}`).join("\n") || n.summary } },
        { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open audit" }, url: auditUrl(n.runId) }] },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Slack ${res.status}: ${await res.text()}`);
}

async function linear(n: ExceptionNotice): Promise<string | null> {
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: config.LINEAR_API_KEY },
    body: JSON.stringify({
      query: `mutation IssueCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { url } } }`,
      variables: { input: { teamId: config.LINEAR_TEAM_ID, title: title(n), description: body(n) } },
    }),
  });
  const json = (await res.json()) as { data?: { issueCreate?: { issue?: { url?: string } } }; errors?: unknown };
  if (!res.ok || json.errors) throw new Error(`Linear: ${JSON.stringify(json.errors ?? res.status)}`);
  return json.data?.issueCreate?.issue?.url ?? null;
}

async function jira(n: ExceptionNotice): Promise<string | null> {
  const base = config.JIRA_BASE_URL.replace(/\/$/, "");
  const res = await fetch(`${base}/rest/api/3/issue`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${Buffer.from(`${config.JIRA_EMAIL}:${config.JIRA_API_TOKEN}`).toString("base64")}`,
    },
    body: JSON.stringify({
      fields: {
        project: { key: config.JIRA_PROJECT_KEY },
        issuetype: { name: "Task" },
        summary: title(n).slice(0, 250),
        description: {
          type: "doc",
          version: 1,
          content: body(n)
            .split("\n")
            .map((line) => ({ type: "paragraph", content: line ? [{ type: "text", text: line }] : [] })),
        },
        labels: ["invoice-exception"],
      },
    }),
  });
  const json = (await res.json()) as { key?: string; errors?: unknown };
  if (!res.ok || !json.key) throw new Error(`Jira ${res.status}: ${JSON.stringify(json)}`);
  return `${base}/browse/${json.key}`;
}

/** Sends to every configured channel. A ticket is opened once; reminders only go to Slack. */
export async function notifyException(n: ExceptionNotice): Promise<NotifyResult> {
  const result: NotifyResult = { ticketUrl: null, channels: [], errors: [] };
  const attempt = async (name: string, fn: () => Promise<string | null | void>) => {
    try {
      const url = await fn();
      result.channels.push(name);
      if (url && !result.ticketUrl) result.ticketUrl = url;
    } catch (err) {
      result.errors.push(`${name}: ${(err as Error).message}`);
    }
  };
  if (config.SLACK_WEBHOOK_URL) await attempt("slack", () => slack(n));
  if (!n.reminder && config.LINEAR_API_KEY && config.LINEAR_TEAM_ID) await attempt("linear", () => linear(n));
  if (!n.reminder && config.JIRA_BASE_URL && config.JIRA_API_TOKEN && config.JIRA_PROJECT_KEY) await attempt("jira", () => jira(n));
  if (!result.channels.length && !result.errors.length) {
    console.log(`[exception] ${title(n)}\n${body(n)}`);
    result.channels.push("log");
  }
  return result;
}
