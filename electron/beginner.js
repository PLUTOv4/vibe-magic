// Vibe Magic — Beginner mode (prompts/07): the board in words a child understands, one-node edits by talking,
// a short "what changes" note, and the board run as ONE web page in a separate window — straight from memory.
// Main process only: every call uses the chat's Claude API key, which never goes to the window.
// These requests are one-shot and never part of a chat session (no shared system, tools or thinking with the chat).
//   createBeginner(o) → { state, easy, remember, edit, explain, run, stop, usageAcc, usage, saveShot, lastDoc, setBubble }
// Cache (never in the project file): WorkFlow\beginner\<project key>.json
//   { app, format, nodes: { id: { hash, title, body } }, bubbles: { id: { text, at } }, shot, usage }
'use strict';
const fs = require('fs');
const path = require('path');
const Pricing = require('./pricing');

// Models: the easy words run on the cheapest model; a node edit, the "what changes" note and the program need more care.
const MODELS = {
  easy: { model: 'claude-haiku-5-5', effort: 'low', max: 16000 },
  edit: { model: 'claude-sonnet-5-5', effort: 'medium', max: 8000 },
  explain: { model: 'claude-sonnet-5-5', effort: 'low', max: 4000 },
  run: { model: 'claude-sonnet-5-5', effort: 'medium', max: 127000 },
  picture: { model: 'claude-haiku-5-5', effort: 'medium', max: 16000 },
  pictureRetry: { model: 'claude-sonnet-5-5', effort: 'low', max: 16000 },   // when the first pictures came out the same
};
/** The before / after picture of a change: one small scene drawn by the AI (not the real program), rendered off screen */
const PICTURE = Object.freeze({ w: 360, h: 220, frames: 16, every: 200, hold: 150, settle: 700, maxHtml: 60000, minDiff: 0.0005 });   // minDiff: under this share of changed pixels the two pictures count as the same
const PICTURE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['animated', 'before_html', 'after_html'],
  properties: {
    animated: { type: 'boolean', description: 'false when two still pictures show the difference; true only when the difference is something that happens (after pressing or typing, a movement, a sequence)' },
    before_html: { type: 'string', description: 'A complete HTML document: the scene as the program is NOW, before the change' },
    after_html: { type: 'string', description: 'A complete HTML document: the same scene AFTER the change — a copy of before_html in which only the changed part is drawn differently' },
  },
};
const PICTURE_RULES = lang => [
  'A node of a planning board is about to change. Draw two small pictures of the same scene so a person sees at a glance what will be different in the finished program: "before_html" shows it as it is now, "after_html" shows it after the change.',
  'Each is one complete, separate HTML document (inline <style> and <script> only), shown in a 360 by 220 pixel window with no scrolling: html and body need margin 0, width 360px, height 220px, overflow hidden.',
  'Write before_html first, from the "before" description of the node. Then make after_html as a copy of it and redraw only the part the change touches, from the "after" description. The two pictures MUST look clearly different in that part — if they would look the same, you drew the wrong part. Everything else stays exactly the same (same layout, sizes, colours) so the eye goes to the difference.',
  'Each document draws its own state directly: no URL parameters, no switch between the two states inside one document, and never show the other state.',
  'Draw only the part of the program this change touches (for example the character and a bit of the scene around it, or the display and the few buttons involved), simply and large, like a clean app screenshot. Do not draw rings, arrows or labels around the changed part, and no "before"/"after" title inside the picture; the app adds those labels. If a picture of the program from its last run is attached, follow its look (colours, shapes). No lorem ipsum, no code, no explanations in the picture.',
  'No external files, fonts, images or network requests — the page cannot reach the internet. Use plain HTML, CSS, inline SVG or emoji.',
  'If still pictures show the difference (something looks different: a shape, a colour, a text, a size, a position), set "animated" to false and draw each state at once, with no animation at all.',
  'Only if the difference cannot be seen in still pictures (it appears after pressing or typing something, or it is a movement or a sequence), set "animated" to true: each document then plays by itself from the moment it loads, for about 3 seconds, then stays on its last state. Show the steps clearly (for example a round pointer that moves to a button and presses it, the button lighting up, the screen changing), one step every 400 to 600 ms, driven by setTimeout. Both documents play the same steps; before_html shows what happens now, after_html what happens after the change. Never animate one state turning into the other.',
  `Text inside the pictures in ${lang}, in words a five-year-old understands.`,
].join('\n');
const PICTURE_RETRY = 'Your first two pictures came out as exactly the same image, so they showed no difference. Draw them again: before_html must show the "before" state and after_html the "after" state, as two separate documents, and the changed part must look clearly different between them.';
/** Share of pixels that differ between two frames of the same size (0 = the same picture) */
function frameDiff(a, b) {
  if (!a || !b || a.w !== b.w || a.h !== b.h) return 1;
  let n = 0; const x = a.rgba, y = b.rgba;
  for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 24) n++;
  return n / (a.w * a.h);
}
const RUN_CONTINUE = 3;            // a program cut off at the length limit continues up to this many times
const BATCH_NODES = 20, BATCH_CHARS = 14000;
/** The window a generated program runs in: untrusted code — no Node, no preload, own in-memory session, no Vibe Magic IPC */
const RUN_PARTITION = 'vibemagic-run';   // no "persist:" prefix → kept in memory, gone when Vibe Magic quits
const RUN_SCHEME = 'vibemagicrun';
const RUN_URL = RUN_SCHEME + '://app/';
const RUN_WEB_PREFERENCES = Object.freeze({
  nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
  contextIsolation: true, sandbox: true, preload: undefined, partition: RUN_PARTITION,
  webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, navigateOnDragDrop: false,
  spellcheck: false, enableWebSQL: false, safeDialogs: true,
});
/** Served with the document: only what is inside it can run, and nothing can be loaded from or sent to the network */
const RUN_CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src blob:; form-action 'none'; base-uri 'none'";

const LANG = l => (l === 'ko' ? 'Korean' : 'English');
const EASY_RULES = lang => [
  'You rewrite the content of nodes from a planning board so that a five-year-old child who knows nothing about computers understands it.',
  'Rules:',
  '- Short sentences. Everyday words a small child knows.',
  '- Never use technical words or English abbreviations: no HTML, API, function, variable, schema, component, rendering, data, module, state, UI, input, output, class, file names or code. If you need such an idea, use a picture from daily life instead (for example "data" → "the things the app remembers", "function" → "a small job the app does").',
  '- Keep the meaning. Do not invent anything that is not in the node, and do not leave out what matters.',
  `- Write in ${lang}.`,
  '- "title": at most about 20 characters. "body": one to three short sentences.',
].join('\n');
const EASY_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'title', 'body'], properties: { id: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' } } } } },
};
const editSchema = fields => ({
  type: 'object', additionalProperties: false, required: ['changes', 'summary', 'easy_title', 'easy_body'],
  properties: {
    changes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['field', 'value'], properties: { field: { type: 'string', enum: fields }, value: { type: 'string' } } } },
    summary: { type: 'string', description: 'One sentence: what you changed, in words a five-year-old understands' },
    easy_title: { type: 'string', description: 'The new title in easy words' },
    easy_body: { type: 'string', description: 'The whole node after the change, in easy words, one to three short sentences' },
  },
});
const EDIT_RULES = lang => [
  'You change exactly ONE node of a planning board, the way the person asks. The board describes a program to be built.',
  'Return only the fields you change, each with its complete new value. Fields: "title", "body", and the listed spec fields of this node.',
  'Never change other nodes, links or create nodes — you can only return fields of this node. The linked nodes are only context.',
  'Keep the node precise enough to build from (the real field values may use normal technical words). Do not invent requirements the person did not ask for.',
  `"summary", "easy_title" and "easy_body" are for a five-year-old who knows nothing about computers: short sentences, everyday words, no technical words or English abbreviations. Write them and the changed values in ${lang} (keep code-like values such as file names as they are).`,
  '"easy_title" is the title of the node in easy words even when the title itself does not change. When "easy_words_now" is given, keep its title and wording and change only what the edit changes.',
  'If the request does not need any change, return an empty "changes" list and say so in "summary".',
].join('\n');
const EXPLAIN_RULES = lang => [
  'A node of a planning board was just changed. Tell a five-year-old who knows nothing about computers how the finished program will be different because of this change.',
  'Two to four short sentences. Everyday words. No technical words or English abbreviations. Do not invent features that the board does not describe.',
  `Write in ${lang}. Plain text only, no lists, no headings.`,
].join('\n');
const RUN_PROMPT = (plan, lang) => [
  'Make the program described by the build plan below as ONE self-contained web page that a person can try right away.',
  '- Reply with only the HTML document: start with <!DOCTYPE html> and end with </html>. No explanation and no code fences.',
  '- Everything in this one file: CSS in <style>, JavaScript in <script>. No external files, libraries, CDNs, web fonts or pictures from the internet, and no network requests — the page cannot reach the internet. Draw pictures with inline SVG, canvas or emoji.',
  '- If the plan names another language or toolkit (for example C#, WinForms, Python, a phone app), make a web version that looks and behaves the same way for the person trying it. Buttons, typing and the logic must really work.',
  '- Keep state in memory (localStorage also works but is cleared when Vibe Magic closes). No alert/confirm/prompt dialogs.',
  `- Text on the page in ${lang}.`,
  '- Only if the main purpose cannot work inside a web page at all (it must run a server with a database, control the computer, its files or hardware, or is only a command-line tool), do not make a page: reply with one line that starts with NOT_WEB: and then the reason in very simple words a five-year-old understands.',
  '',
  'Build plan:',
  plan,
].join('\n');
const RUN_CONTINUE_TEXT = 'Your answer was cut off at the length limit. Continue the HTML document exactly where it stopped — do not repeat anything, do not start over, no code fences. End with </html>.';

const safeName = s => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 80) || 'project';
/** The same key as the chat sessions use (WorkFlow\chats\<key>) */
const projectKey = f => safeName(path.basename(String(f || 'no-project')).replace(/\.vibemagic\.json$|\.json$/i, ''));
/** Content of a node that the easy words depend on → short hash (same content = same words, nothing is asked again).
 *  The window computes the same hash (src/beginner.js) to tell whether the words it shows still fit the node. */
const { nodeHash } = require(path.join(__dirname, '..', 'src', 'beginner.js'));
/** Nodes → batches small enough for one request */
function batches(list, maxNodes = BATCH_NODES, maxChars = BATCH_CHARS) {
  const out = []; let cur = [], size = 0;
  for (const n of list) {
    const k = JSON.stringify(n).length;
    if (cur.length && (cur.length >= maxNodes || size + k > maxChars)) { out.push(cur); cur = []; size = 0; }
    cur.push(n); size += k;
  }
  if (cur.length) out.push(cur);
  return out;
}
/** The finished HTML of a program reply (fences removed), or null when it is not a whole document */
function htmlOf(text) {
  let t = String(text || '').trim().replace(/^```(?:html)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  const i = t.search(/<!doctype html|<html[\s>]/i); if (i < 0) return null;
  t = t.slice(i);
  return /<\/html>\s*$/i.test(t) ? t : null;
}
/** What a reply that refuses the web page says (NOT_WEB: …), or null */
const notWeb = text => { const m = /^\s*NOT_WEB:\s*([\s\S]+)/.exec(String(text || '')); return m ? m[1].trim().slice(0, 600) : null; };
/** Only the fields this node may have, as strings; title and body always */
function cleanChanges(changes, allowed) {
  const ok = new Set(['title', 'body', ...(allowed || [])]), seen = new Set(), out = [];
  for (const c of Array.isArray(changes) ? changes : []) {
    if (!c || !ok.has(c.field) || seen.has(c.field)) continue;
    seen.add(c.field); out.push({ field: c.field, value: String(c.value == null ? '' : c.value).slice(0, 20000) });
  }
  return out;
}

/**
 * o = { Anthropic, key: { get() }, workflow(), currentFile(), trusted(), emit(ev), Spec, Trust }
 */
function createBeginner(o) {
  const SDK = o.Anthropic.default || o.Anthropic;
  let client = null, clientKey = null;
  const api = () => {
    const k = o.key.get();
    if (!k) { const e = new Error('nokey'); e.kind = 'nokey'; throw e; }
    if (k !== clientKey) { client = new SDK({ apiKey: k, maxRetries: 2, timeout: 10 * 60 * 1000 }); clientKey = k; }
    return client;
  };
  const jobs = new Map();   // kind ('easy' | 'edit' | 'explain:<id>' | 'run') → AbortController
  function describe(e) {
    let msg = String((e && e.message) || e); const k = o.key.get(); if (k) msg = msg.split(k).join('***');
    if (e && e.kind === 'nokey') return { error: 'nokey', message: msg };
    if (e instanceof SDK.APIUserAbortError || (e && e.name === 'AbortError')) return { error: 'stopped', message: 'Stopped' };
    if (e instanceof SDK.AuthenticationError) return { error: 'auth', message: msg.slice(0, 300) };
    if (e instanceof SDK.RateLimitError) return { error: 'ratelimit', message: msg.slice(0, 300) };
    if (e instanceof SDK.APIConnectionError) return { error: 'network', message: msg.slice(0, 300) };
    return { error: 'api', message: msg.slice(0, 300) };
  }
  function start(kind) { stop(kind); const c = new AbortController(); jobs.set(kind, c); return c; }
  function end(kind, c) { if (jobs.get(kind) === c) jobs.delete(kind); }
  function stop(kind) { const c = jobs.get(kind); if (!c) return false; c.abort(); jobs.delete(kind); return true; }

  /* ---------------------------------------------------------------- cache file */
  const dir = () => path.join(o.workflow(), 'beginner');
  const fileOf = f => path.join(dir(), projectKey(f || o.currentFile()) + '.json');
  function read(f) {
    try { const c = JSON.parse(fs.readFileSync(fileOf(f), 'utf8')); return { nodes: c.nodes || {}, bubbles: c.bubbles || {}, shot: c.shot || null, usage: c.usage || {} }; }
    catch (_) { return { nodes: {}, bubbles: {}, shot: null, usage: {} }; }
  }
  function write(f, c) {
    const p = fileOf(f); fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = p + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ app: 'vibemagic-beginner', format: 1, updated: Date.now(), nodes: c.nodes, bubbles: c.bubbles, shot: c.shot, usage: c.usage }), 'utf8');
    try { fs.renameSync(tmp, p); } catch (_) { fs.writeFileSync(p, fs.readFileSync(tmp)); fs.rmSync(tmp, { force: true }); }
  }
  /** Change the cache of a project under one read-modify-write (several jobs may finish at the same time) */
  function update(f, fn) { const c = read(f); fn(c); write(f, c); return c; }
  function track(f, model, usage) {
    if (!usage) return;
    const c = update(f, x => Pricing.add(x.usage, model, usage));
    o.emit({ type: 'usage', usage: Pricing.summary(c.usage) });
  }
  const usageAcc = f => read(f).usage;
  const usage = f => Pricing.summary(read(f).usage);
  /** What the window shows on start: easy words of every node (with the hash they were made from), notes, preview */
  function state(f) {
    const c = read(f), bubbles = {};
    for (const [id, b] of Object.entries(c.bubbles)) bubbles[id] = { ...b, pic: fs.existsSync(picFile(f, id)) };   // pictures are read when the note is opened again
    return { nodes: c.nodes, bubbles, shot: c.shot, usage: Pricing.summary(c.usage), connected: !!o.key.get() };
  }

  /* ---------------------------------------------------------------- before / after pictures of a change */
  // Kept next to the cache, one file per node (they are big, so not inside the cache file): WorkFlow\beginner\<key>.pics\<node>.json
  const picFile = (f, id) => path.join(dir(), projectKey(f || o.currentFile()) + '.pics', safeName(id) + '.json');
  const pending = new Map(), kept = new Set();   // pictures of a change that is not applied yet · nodes whose change was applied
  function writePicture(id) {
    const pic = pending.get(id); if (!pic) return;
    const p = picFile(null, id); fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ app: 'vibemagic-beginner-picture', format: 1, at: Date.now(), ...pic }), 'utf8');
    pending.delete(id); kept.delete(id);
  }
  /** The window drew the pictures of a proposal: they are kept in memory until the change is applied */
  function holdPicture(id, pic) { pending.set(String(id), pic); if (kept.has(String(id))) writePicture(String(id)); }
  /** [Apply] was pressed: the pictures of this node's change are saved (now, or as soon as they are drawn) */
  function keepPicture(id) {
    id = String(id); kept.add(id);
    try { fs.rmSync(picFile(null, id), { force: true }); } catch (_) {}   // the pictures of an earlier change do not belong to this one
    writePicture(id); return true;
  }
  function dropPicture(id) { id = String(id); pending.delete(id); kept.delete(id); stop('picture:' + id); return true; }
  function getPicture(id) { try { const j = JSON.parse(fs.readFileSync(picFile(null, String(id)), 'utf8')); return j.before && j.before !== j.after ? { kind: j.kind, before: j.before, after: j.after } : null; } catch (_) { return null; } }
  /** req = { id, kind, before: { title, body, fields }, after: { … }, summary, about, lang, retry }
   *  → { ok, animated, before, after } (two HTML documents) — the scenes are only written here; the main process renders
   *  them in the sandboxed window. retry: the first pair rendered as the same image → ask again, with a stronger model. */
  async function picture(req) {
    const id = String(req.id || ''), f = o.currentFile(), lang = LANG(req.lang), m = req.retry ? MODELS.pictureRetry : MODELS.picture;
    if (o.trusted && !o.trusted()) return { ok: false, error: 'review' };
    if (!req.retry) { pending.delete(id); kept.delete(id); }   // a second try belongs to the same change
    const ctrl = start('picture:' + id);
    try {
      const shot = read(f).shot, img = shot && /^data:image\/(jpeg|png);base64,(.+)$/.exec(shot.url || '');
      const text = ['What the program is:', String(req.about || '').slice(0, 1500), '', `The node (${String(req.kind || '')}) before the change:`, JSON.stringify(req.before || {}).slice(0, 6000), '', 'The node after the change:', JSON.stringify(req.after || {}).slice(0, 6000), '', 'What changes, in one sentence: ' + String(req.summary || '').slice(0, 600), ...(req.retry ? ['', PICTURE_RETRY] : [])].join('\n');
      const content = img ? [{ type: 'image', source: { type: 'base64', media_type: 'image/' + img[1], data: img[2] } }, { type: 'text', text: 'Attached: the program as it looked in its last run.\n\n' + text }] : text;
      const r = await api().messages.create({
        model: m.model, max_tokens: m.max, system: PICTURE_RULES(lang),
        output_config: { effort: m.effort, format: { type: 'json_schema', schema: PICTURE_SCHEMA } },
        messages: [{ role: 'user', content }],
      }, { signal: ctrl.signal });
      track(f, m.model, r.usage);
      if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') return { ok: false, error: r.stop_reason };
      let j; try { j = JSON.parse((r.content.find(b => b.type === 'text') || {}).text || ''); } catch (_) { return { ok: false, error: 'format' }; }
      const before = String(j.before_html || ''), after = String(j.after_html || ''), page = /<html[\s>]|<body[\s>]|<svg[\s>]|<div[\s>]/i;
      if (!page.test(before) || !page.test(after) || before.length > PICTURE.maxHtml || after.length > PICTURE.maxHtml) return { ok: false, error: 'format' };
      if (before === after) return { ok: false, error: 'same' };
      return { ok: true, animated: j.animated === true, before, after };
    } catch (e) { return { ok: false, ...describe(e) }; } finally { end('picture:' + id, ctrl); }
  }

  /* ---------------------------------------------------------------- 1. easy words for every node that changed */
  /** req = { nodes: [{ id, type, kind, title, body, fields: [{ name, value }] }], lang } → { ok, made, total, stopped } */
  async function easy(req) {
    const f = o.currentFile(), lang = LANG(req.lang);
    const nodes = (Array.isArray(req.nodes) ? req.nodes : []).filter(n => n && n.id && (String(n.title || '').trim() || String(n.body || '').trim() || (n.fields || []).some(x => String(x.value || '').trim())));
    const cache = read(f).nodes;
    const need = nodes.map(n => ({ n, hash: nodeHash(n) })).filter(x => !cache[x.n.id] || cache[x.n.id].hash !== x.hash);
    o.emit({ type: 'easy-progress', done: 0, total: need.length });
    if (!need.length) return { ok: true, made: 0, total: 0 };
    const ctrl = start('easy'); let made = 0;
    try {
      api();
      const byId = new Map(need.map(x => [x.n.id, x]));
      for (const group of batches(need.map(x => ({ id: x.n.id, kind: String(x.n.kind || x.n.type || ''), title: String(x.n.title || ''), body: String(x.n.body || '').slice(0, 4000), fields: (x.n.fields || []).filter(y => String(y.value || '').trim()).map(y => ({ name: String(y.name || ''), value: String(y.value).slice(0, 1500) })) })))) {
        if (ctrl.signal.aborted) break;
        const m = MODELS.easy;
        const r = await api().messages.create({
          model: m.model, max_tokens: m.max, system: EASY_RULES(lang),
          output_config: { effort: m.effort, format: { type: 'json_schema', schema: EASY_SCHEMA } },
          messages: [{ role: 'user', content: 'Rewrite each of these nodes. Keep each "id" exactly.\n' + JSON.stringify(group) }],
        }, { signal: ctrl.signal });
        track(f, m.model, r.usage);
        if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') { o.emit({ type: 'easy-skip', reason: r.stop_reason, count: group.length }); continue; }
        let items = [];
        try { items = JSON.parse((r.content.find(b => b.type === 'text') || {}).text || '{}').items || []; } catch (_) {}
        const got = [];
        update(f, c => {
          for (const it of items) {
            const x = byId.get(String(it.id)); if (!x || !group.some(g => g.id === x.n.id)) continue;   // only the nodes that were asked for
            c.nodes[x.n.id] = { hash: x.hash, title: String(it.title || '').slice(0, 200), body: String(it.body || '').slice(0, 2000) };
            got.push({ id: x.n.id, ...c.nodes[x.n.id] });
          }
        });
        made += got.length;
        o.emit({ type: 'easy-items', items: got });
        o.emit({ type: 'easy-progress', done: made, total: need.length });
      }
      return { ok: true, made, total: need.length, stopped: ctrl.signal.aborted };
    } catch (e) {
      const d = describe(e);
      return { ok: d.error === 'stopped', made, total: need.length, stopped: d.error === 'stopped', ...(d.error === 'stopped' ? {} : d) };
    } finally { end('easy', ctrl); }
  }
  /** After [Apply]: the easy words that came with the edit belong to the node's new content */
  function remember(node, title, body) {
    const f = o.currentFile();
    update(f, c => { c.nodes[node.id] = { hash: nodeHash(node), title: String(title || '').slice(0, 200), body: String(body || '').slice(0, 2000) }; });
    return { hash: nodeHash(node) };
  }

  /* ---------------------------------------------------------------- 2. change one node by talking */
  /** req = { node: { id, type, kind, title, body, fields: [{ k, name, value }] }, linked: [{ title, kind, link, dir }], message, lang }
   *  → { ok, changes: [{ field, value }], summary, easyTitle, easyBody } — only fields of this node, nothing is applied here */
  async function edit(req) {
    const n = req.node || {}, lang = LANG(req.lang);
    const allowed = (n.fields || []).map(x => String(x.k)).filter(Boolean);
    const ctrl = start('edit'), f = o.currentFile();
    try {
      const m = MODELS.edit;
      const input = {
        node: { kind: String(n.kind || n.type || ''), title: String(n.title || ''), body: String(n.body || '').slice(0, 8000), fields: Object.fromEntries((n.fields || []).map(x => [String(x.k), { name: String(x.name || x.k), value: String(x.value || '').slice(0, 4000) }])) },
        easy_words_now: req.easy && (req.easy.title || req.easy.body) ? { title: String(req.easy.title || ''), body: String(req.easy.body || '') } : undefined,
        linked_nodes_read_only: (req.linked || []).slice(0, 30).map(x => ({ title: String(x.title || ''), kind: String(x.kind || ''), link: String(x.link || ''), direction: x.dir === 'in' ? 'links into this node' : 'this node links to it' })),
        request: String(req.message || '').slice(0, 4000),
      };
      const r = await api().messages.create({
        model: m.model, max_tokens: m.max, system: EDIT_RULES(lang),
        output_config: { effort: m.effort, format: { type: 'json_schema', schema: editSchema(['title', 'body', ...allowed]) } },
        messages: [{ role: 'user', content: JSON.stringify(input, null, 1) }],
      }, { signal: ctrl.signal });
      track(f, m.model, r.usage);
      if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') return { ok: false, error: r.stop_reason };
      let j; try { j = JSON.parse((r.content.find(b => b.type === 'text') || {}).text || ''); } catch (_) { return { ok: false, error: 'format' }; }
      return { ok: true, changes: cleanChanges(j.changes, allowed), summary: String(j.summary || '').slice(0, 600), easyTitle: String(j.easy_title || '').slice(0, 200), easyBody: String(j.easy_body || '').slice(0, 2000) };
    } catch (e) { return { ok: false, ...describe(e) }; } finally { end('edit', ctrl); }
  }

  /* ---------------------------------------------------------------- 3. "what changes" note (streamed) */
  /** req = { id, projectText, before, after, lang } → streams { type: 'explain-text', id, text }, saves the note */
  async function explain(req) {
    const id = String(req.id || ''), f = o.currentFile(), lang = LANG(req.lang), kind = 'explain:' + id;
    const ctrl = start(kind); let text = '';
    try {
      const m = MODELS.explain;
      const prompt = ['The whole board (build plan):', planOf(req.projectText), '', 'The node before the change:', JSON.stringify(req.before || {}), '', 'The node after the change:', JSON.stringify(req.after || {})].join('\n');
      const stream = api().messages.stream({ model: m.model, max_tokens: m.max, system: EXPLAIN_RULES(lang), output_config: { effort: m.effort }, messages: [{ role: 'user', content: prompt }] }, { signal: ctrl.signal });
      stream.on('text', d => { text += d; o.emit({ type: 'explain-text', id, text: d }); });
      const msg = await stream.finalMessage();
      track(f, m.model, msg.usage);
      if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') return { ok: false, error: msg.stop_reason, text };
      setBubble(id, text);
      return { ok: true, text };
    } catch (e) { const d = describe(e); if (text && d.error === 'stopped') setBubble(id, text); return { ok: false, text, ...d }; } finally { end(kind, ctrl); }
  }
  function setBubble(id, text) { update(o.currentFile(), c => { c.bubbles[id] = { text: String(text || '').slice(0, 4000), at: Date.now() }; }); return true; }
  function planOf(projectText) {
    let p; try { p = JSON.parse(projectText); } catch (_) { return ''; }
    const f = o.currentFile();
    const t = f && o.Trust ? o.Trust.state(f) : { excluded: [] };
    if (o.Trust && t.excluded && t.excluded.length) p = o.Trust.withoutExcluded(p, t.excluded);
    try { return o.Spec.planMarkdown(p, { file: f || '', audience: 'ai' }); } catch (_) { return ''; }
  }

  /* ---------------------------------------------------------------- 4. the board as one web page, kept in memory */
  let last = null;   // { html, at, name } — the last program made; gone when Vibe Magic quits
  /** req = { projectText, lang } → { ok, html } | { ok: false, error: 'review' | 'notweb' | 'cut' | 'refusal' | …, message } */
  async function run(req) {
    if (o.trusted && !o.trusted()) return { ok: false, error: 'review' };
    const f = o.currentFile(), lang = LANG(req.lang), m = MODELS.run;
    const ctrl = start('run');
    const plan = planOf(req.projectText);
    const messages = [{ role: 'user', content: RUN_PROMPT(plan, lang) }];
    let text = '', cont = 0;
    try {
      for (;;) {
        let part = '';
        const stream = api().messages.stream({ model: m.model, max_tokens: m.max, output_config: { effort: m.effort }, messages }, { signal: ctrl.signal });
        stream.on('text', d => { part += d; o.emit({ type: 'run-progress', bytes: Buffer.byteLength(text + part), cont }); });
        const msg = await stream.finalMessage();
        track(f, m.model, msg.usage);
        if (msg.stop_reason === 'refusal') return { ok: false, error: 'refusal' };
        text += cont ? part.replace(/^\s*```(?:html)?\s*/i, '') : part;
        if (msg.stop_reason === 'max_tokens') {
          if (cont >= RUN_CONTINUE || ctrl.signal.aborted) return { ok: false, error: 'cut' };   // a cut-off page is never run
          cont++;
          messages.push({ role: 'assistant', content: msg.content.filter(b => b.type === 'text') }, { role: 'user', content: RUN_CONTINUE_TEXT });
          o.emit({ type: 'run-continue', n: cont, max: RUN_CONTINUE });
          continue;
        }
        break;
      }
      const why = notWeb(text);
      if (why) return { ok: false, error: 'notweb', message: why };
      const html = htmlOf(text);
      if (!html) return { ok: false, error: 'cut' };
      last = { html, at: Date.now() };
      return { ok: true, html, bytes: Buffer.byteLength(html) };
    } catch (e) { return { ok: false, ...describe(e) }; } finally { end('run', ctrl); }
  }
  const lastDoc = () => last;
  function saveShot(dataUrl) { const shot = /^data:image\/(png|jpeg);base64,/.test(String(dataUrl || '')) ? String(dataUrl) : null; update(o.currentFile(), c => { c.shot = shot ? { url: shot, at: Date.now() } : null; }); return shot; }

  return { state, easy, remember, edit, explain, run, stop, usageAcc, usage, saveShot, lastDoc, setBubble, fileOf, picture, holdPicture, keepPicture, dropPicture, getPicture, picFile };
}

module.exports = { createBeginner, nodeHash, batches, htmlOf, notWeb, cleanChanges, projectKey, frameDiff, MODELS, PICTURE, RUN_WEB_PREFERENCES, RUN_PARTITION, RUN_SCHEME, RUN_URL, RUN_CSP, RUN_CONTINUE };
