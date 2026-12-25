/**
 * Checks every model-written message before it can be sent. A failure never blocks silently: the
 * caller routes the draft to a human instead.
 */
import { config } from "../core/config.js";

export interface GuardResult { ok: boolean; problems: string[] }

// Quoting a price, plan cost or discount is reserved for humans and the pricing page. (A funding
// amount such as "$40M Series B" is fine: it is not followed by a billing unit.)
const PRICE = /[$€£₹]\s?\d[\d,.]*\s*[km]?\s*(\/|per\s|a\s)\s*(mo|month|year|yr|seat|user|license)/i;
const DISCOUNT = /\b\d+\s?(%|percent)\s*(off|discount)|\bfree (trial|month)|\bdiscount/i;

export function checkOutbound(text: string, opts: { maxChars: number; allowedUrls?: string[] }): GuardResult {
  const problems: string[] = [];
  if (!text.trim()) problems.push("empty message");
  if (text.length > opts.maxChars) problems.push(`too long (${text.length} > ${opts.maxChars} chars)`);
  if (PRICE.test(text) || DISCOUNT.test(text)) problems.push("mentions a price, discount or free offer");
  const allowed = [...(opts.allowedUrls ?? []), config.CALCOM_BOOKING_LINK, config.PRICING_PAGE_URL];
  for (const raw of text.match(/https?:\/\/[^\s)>\]]+/gi) ?? []) {
    const url = raw.replace(/[.,;:!?]+$/, "");
    if (!allowed.some((a) => url.startsWith(a))) problems.push(`unapproved link: ${url}`);
  }
  if (/\{\{|\}\}|\[(first ?name|company|name)\]/i.test(text)) problems.push("unfilled template placeholder");
  if (/\b(as an ai|language model)\b/i.test(text)) problems.push("model meta-commentary");
  return { ok: problems.length === 0, problems };
}
