import { config } from "../core/config.js";
import type { FetchLike } from "./http.js";
import { InternalApi } from "./internal.js";
import { StripeBilling } from "./stripe.js";
import { ZendeskTicketing } from "./zendesk.js";

export type Providers = {
  billing: StripeBilling;
  ticketing: ZendeskTicketing;
  internal: InternalApi;
};

/**
 * Builds the provider clients. `baseUrl` + `fetchImpl` let tests and evals route every call into an
 * in-process Fastify app (app.inject) instead of the network, through the very same HTTP code.
 */
export function buildProviders(opts: { fetchImpl?: FetchLike; mockBaseUrl?: string } = {}): Providers {
  const f = opts.fetchImpl ?? fetch;
  const mock = opts.mockBaseUrl;
  return {
    billing: new StripeBilling(mock ? `${mock}/mock/stripe` : config.STRIPE_API_BASE, config.STRIPE_SECRET_KEY, f),
    ticketing: new ZendeskTicketing(mock ? `${mock}/mock/zendesk` : config.ZENDESK_API_BASE, config.ZENDESK_EMAIL, config.ZENDESK_API_TOKEN, f),
    internal: new InternalApi(mock ? `${mock}/mock/internal` : config.INTERNAL_API_BASE, config.INTERNAL_API_TOKEN, f),
  };
}
