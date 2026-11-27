// Vibe Magic — Claude API prices for the chat's token / cost display. The ONLY place prices live.
// USD per 1 million tokens, from https://platform.claude.com/docs/en/about-claude/pricing (read 2026-11-26).
//   in = base input · out = output · read = cache read (hit) · write = 5-minute cache write
//   (the chat marks its prompt with cache_control { type: 'ephemeral' }, which is the 5-minute cache)
// Haiku 5.5 is tiered per request: a request whose prompt (input + cache reads + cache writes) is over 100,000 tokens
// pays the higher row for everything in that request.
// A price left out (null) is shown as "price not confirmed" and is not added to the estimate.
'use strict';

const PRICES = {
  'claude-opus-5-5': [{ in: 4, out: 20, read: 0.20, write: 5 }],
  'claude-sonnet-5-5': [{ in: 2, out: 10, read: 0.10, write: 2.50 }],
  'claude-haiku-5-5': [{ upTo: 100000, in: 0.10, out: 0.50, read: 0.01, write: 0.125 }, { in: 0.50, out: 2.50, read: 0.05, write: 0.625 }],
};
const KINDS = ['in', 'out', 'read', 'write'];

/** API usage object → { in, out, read, write } (missing numbers count as 0) */
function tokensOf(u) {
  u = u || {};
  return { in: +u.input_tokens || 0, out: +u.output_tokens || 0, read: +u.cache_read_input_tokens || 0, write: +u.cache_creation_input_tokens || 0 };
}
/** The price row that applies to one request of this model */
function rowFor(model, t) {
  const rows = PRICES[model];
  if (!rows) return null;
  const prompt = t.in + t.read + t.write;
  return rows.find(r => r.upTo === undefined || prompt <= r.upTo) || rows[rows.length - 1];
}
/** Cost of one request: { usd, missing: [kinds without a confirmed price that were used] } */
function cost(model, usage) {
  const t = tokensOf(usage), row = rowFor(model, t), missing = [];
  let usd = 0;
  for (const k of KINDS) {
    if (!t[k]) continue;
    const p = row && row[k];
    if (p == null) missing.push(k); else usd += t[k] * p / 1e6;
  }
  return { usd, missing };
}
/** Add one request to a per-model total (acc is stored in the chat session file) */
function add(acc, model, usage) {
  const t = tokensOf(usage), c = cost(model, usage);
  const m = acc[model] = acc[model] || { in: 0, out: 0, read: 0, write: 0, usd: 0, calls: 0, missing: [] };
  for (const k of KINDS) m[k] += t[k];
  m.usd += c.usd; m.calls++;
  for (const k of c.missing) if (!m.missing.includes(k)) m.missing.push(k);
  return acc;
}
/** All models together: { in, out, read, write, usd, calls, missing: ['model:kind', …] } */
function summary(acc) {
  const s = { in: 0, out: 0, read: 0, write: 0, usd: 0, calls: 0, missing: [] };
  for (const [model, m] of Object.entries(acc || {})) {
    for (const k of [...KINDS, 'usd', 'calls']) s[k] += m[k] || 0;
    for (const k of m.missing || []) s.missing.push(model + ':' + k);
  }
  return s;
}

/** Several per-model totals (one per chat) → one per-model total. Money was worked out per request (the price row
 *  depends on the request size), so it is summed here, never recomputed from the token sums. */
function merge(accs) {
  const out = {};
  for (const acc of accs || []) for (const [model, m] of Object.entries(acc || {})) {
    if (!m || typeof m !== 'object') continue;
    const o = out[model] = out[model] || { in: 0, out: 0, read: 0, write: 0, usd: 0, calls: 0, missing: [] };
    for (const k of [...KINDS, 'usd', 'calls']) o[k] += +m[k] || 0;
    for (const k of m.missing || []) if (!o.missing.includes(k)) o.missing.push(k);
  }
  return out;
}
/** Every chat of a project together: summary of the merged totals, plus how many chats were counted */
function total(accs) { return { ...summary(merge(accs)), chats: (accs || []).length }; }

module.exports = { PRICES, tokensOf, cost, add, summary, merge, total };
