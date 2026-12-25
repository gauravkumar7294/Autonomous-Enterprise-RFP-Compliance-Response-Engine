/** Wires each integration to its live client when its credentials are set, otherwise to its mock. */
import { config } from "../core/config.js";
import { LiveCalcom, MockCalcom, type CalcomService } from "./calcom.js";
import { LiveEnrichment, MockEnrichment, type EnrichmentService } from "./enrichment.js";
import { LiveHubspot, MockHubspot, type HubspotService } from "./hubspot.js";
import { Outbox } from "./http.js";
import { MockEmail, MockWhatsApp, ResendEmail, TwilioWhatsApp, type EmailService, type WhatsAppService } from "./messaging.js";
import { LiveSlack, MockSlack, type SlackService } from "./slack.js";

export interface Providers {
  enrichment: EnrichmentService;
  hubspot: HubspotService;
  whatsapp: WhatsAppService;
  email: EmailService;
  calcom: CalcomService;
  slack: SlackService;
  outbox: Outbox;
  modes: Record<string, "live" | "mock">;
}

export function mockProviders(outbox = new Outbox()): Providers {
  return {
    enrichment: new MockEnrichment(outbox), hubspot: new MockHubspot(outbox), whatsapp: new MockWhatsApp(outbox),
    email: new MockEmail(outbox), calcom: new MockCalcom(outbox), slack: new MockSlack(outbox), outbox,
    modes: { enrichment: "mock", hubspot: "mock", whatsapp: "mock", email: "mock", calcom: "mock", slack: "mock" },
  };
}

export function buildProviders(): Providers {
  const m = mockProviders();
  const live = {
    enrichment: !!(config.APOLLO_API_KEY || config.PERPLEXITY_API_KEY),
    hubspot: !!config.HUBSPOT_ACCESS_TOKEN,
    whatsapp: !!(config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN),
    email: !!config.RESEND_API_KEY,
    calcom: !!(config.CALCOM_API_KEY && config.CALCOM_EVENT_TYPE_ID),
    slack: !!config.SLACK_BOT_TOKEN,
  };
  return {
    enrichment: live.enrichment ? new LiveEnrichment() : m.enrichment,
    hubspot: live.hubspot ? new LiveHubspot() : m.hubspot,
    whatsapp: live.whatsapp ? new TwilioWhatsApp() : m.whatsapp,
    email: live.email ? new ResendEmail() : m.email,
    calcom: live.calcom ? new LiveCalcom() : m.calcom,
    slack: live.slack ? new LiveSlack() : m.slack,
    outbox: m.outbox,
    modes: Object.fromEntries(Object.entries(live).map(([k, v]) => [k, v ? "live" : "mock"])) as Providers["modes"],
  };
}
