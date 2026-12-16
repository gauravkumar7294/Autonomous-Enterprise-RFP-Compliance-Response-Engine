import bolt from "@slack/bolt";
import { config, slackEnabled } from "../core/config.js";
import { query } from "../core/database.js";
import { reviewQuestion, type QuestionRow } from "./rfpWorkflow.js";
import { markResolved } from "./slackNotifier.js";

/**
 * Slack Bolt app handling the interactive HITL buttons.
 * Request URL for Interactivity: {SLACK_PUBLIC_URL}/slack/events
 * Bolt verifies the signing secret on every request.
 */

if (!slackEnabled()) {
  console.error("SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET are required");
  process.exit(1);
}

const app = new bolt.App({ token: config.SLACK_BOT_TOKEN, signingSecret: config.SLACK_SIGNING_SECRET });

const getQuestion = async (id: string) => (await query<QuestionRow>("SELECT * FROM rfp_questions WHERE id=$1", [id]))[0];

app.action<bolt.BlockButtonAction>("rfp_approve", async ({ ack, body, action, respond }) => {
  await ack();
  const q = await reviewQuestion(action.value!, "approve", body.user.id);
  await markResolved(q, body.user.id, "Approved").catch(async () => {
    await respond({ text: "Approved ✅", replace_original: false });
  });
});

app.action<bolt.BlockButtonAction>("rfp_edit", async ({ ack, body, action, client }) => {
  await ack();
  const q = await getQuestion(action.value!);
  if (!q) return;
  await client.views.open({
    trigger_id: body.trigger_id,
    view: {
      type: "modal",
      callback_id: "rfp_edit_submit",
      private_metadata: q.id,
      title: { type: "plain_text", text: "Edit RFP answer" },
      submit: { type: "plain_text", text: "Approve edit" },
      close: { type: "plain_text", text: "Cancel" },
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: `*Question*\n${q.question_text.slice(0, 2900)}` } },
        {
          type: "input",
          block_id: "answer",
          label: { type: "plain_text", text: "Final answer" },
          element: {
            type: "plain_text_input",
            action_id: "value",
            multiline: true,
            initial_value: q.draft_answer ?? "",
          },
        },
      ],
    },
  });
});

app.action("rfp_open", async ({ ack }) => {
  await ack(); // link button; nothing to do
});

app.view("rfp_edit_submit", async ({ ack, view, body }) => {
  const answer = view.state.values["answer"]?.["value"]?.value?.trim();
  if (!answer) {
    await ack({ response_action: "errors", errors: { answer: "Answer cannot be empty" } });
    return;
  }
  await ack();
  const q = await reviewQuestion(view.private_metadata, "edit", body.user.id, answer);
  await markResolved(q, body.user.id, "Edited").catch((e) => console.error(e));
});

await app.start(config.SLACK_PORT);
console.log(`Slack HITL app listening on :${config.SLACK_PORT}`);
