/**
 * Hard stop: deterministic opt-out detection that runs BEFORE any model sees the message.
 * A match pauses every conversation for the lead and halts the drip; no LLM can override it.
 * Deliberately broad: a false positive costs one lead, a false negative is a compliance breach.
 */
const PATTERNS: RegExp[] = [
  /^\s*(stop|stopall|unsubscribe|cancel|end|quit|optout|opt[\s-]?out|remove)\s*[.!]*\s*$/i,
  /\bunsubscribe\b/i,
  /\bopt(?:ing)?[\s-]?out\b/i,
  /\b(remove|delete|take)\s+(me|my\s+(?:number|email|details|info))\b/i,
  /\b(stop|quit|cease)\s+(?:\w+\s+){0,2}(messag|email|text|contact|spam|writ|send)/i,
  /\b(do\s*n[o']?t|never)\s+(?:\w+\s+){0,2}(contact|message|email|text|call|reach)\b/i,
  /\bnot\s+interested\b/i,
  /\bleave\s+me\s+alone\b/i,
  /\bno\s+more\s+(messages|emails|texts)\b/i,
];

export function detectOptOut(text: string): { optOut: boolean; matched: string | null } {
  for (const p of PATTERNS) {
    const m = text.match(p);
    if (m) return { optOut: true, matched: m[0].trim() };
  }
  return { optOut: false, matched: null };
}
