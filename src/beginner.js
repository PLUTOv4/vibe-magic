/* =====================================================================
   Vibe Magic — Beginner mode (prompts/07)
   For people who cannot code: node content in words a five-year-old understands, a box under a clicked node to change
   that ONE node by talking (shown first, applied only on [Apply]), a square note that says what the change does to the
   program with a small picture of the last run, and [Run]: the board made into one web page that opens in its own
   window, straight from memory. Every Claude call is in the main process (electron/beginner.js), with the chat's key.
   Turning the mode off leaves the screen exactly as it was. Easy words are never saved into the project file.
   ===================================================================== */
'use strict';

/* ---------------------------------------------------------------- pure part (also used by the main process and tests) */
const BeginnerCore = (() => {
  /** cyrb53: a fast 53-bit string hash (two seeds → 26 hex characters) — the same in the window and in the main process */
  function cyrb53(str, seed) {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
  }
  /** What the easy words of a node depend on: kind, title, body and the filled spec fields (by key) */
  function nodeHash(c) {
    const fields = (Array.isArray(c.fields) ? c.fields : []).filter(x => String(x.value || '').trim()).map(x => [String(x.k || x.name || ''), String(x.value)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const s = JSON.stringify([String(c.type || ''), String(c.title || ''), String(c.body || ''), fields]);
    return cyrb53(s, 7) + cyrb53(s, 1913).slice(2);
  }
  /** A node (or group) → the content sent to Claude: { id, type, kind, title, body, fields: [{ k, name, value }] } */
  function content(n, specFields, kindName) {
    if (n.type === undefined && n.w !== undefined && n.h !== undefined && n.color !== undefined) return { id: n.id, type: 'group', kind: 'Group', title: String(n.title || ''), body: '', fields: [] };
    const s = n.spec || {};
    return { id: n.id, type: n.type, kind: kindName || n.type, title: String(n.title || ''), body: String(n.body || ''), fields: (specFields || []).map(f => ({ k: f.k, name: f.name, value: s[f.k] == null ? '' : String(s[f.k]) })) };
  }
  /** Apply a proposal to ONE node object: only title, body and its own spec keys; anything else in `changes` is ignored.
   *  → the fields that really changed [{ field, before, after }] */
  function applyChanges(node, changes, specKeys) {
    const ok = new Set(['title', 'body', ...(specKeys || [])]), done = [];
    for (const c of Array.isArray(changes) ? changes : []) {
      if (!c || !ok.has(c.field) || done.some(d => d.field === c.field)) continue;
      const v = String(c.value == null ? '' : c.value);
      const before = c.field === 'title' || c.field === 'body' ? String(node[c.field] || '') : String((node.spec || {})[c.field] || '');
      if (before === v) continue;
      if (c.field === 'title' || c.field === 'body') node[c.field] = v;
      else { node.spec = node.spec || {}; if (v) node.spec[c.field] = v; else delete node.spec[c.field]; }
      done.push({ field: c.field, before, after: v });
    }
    return done;
  }
  /** Notes above nodes must not cover each other: each is moved up until it is clear of the ones placed before it */
  function stackBoxes(rects, gap = 8) {
    const placed = [], out = new Map();
    for (const r of [...rects].sort((a, b) => b.y - a.y || a.x - b.x)) {
      let y = r.y;
      for (let k = 0; k < 40; k++) {
        const hit = placed.find(o => r.x < o.x + o.w && r.x + r.w > o.x && y < o.y + o.h + gap && y + r.h + gap > o.y);
        if (!hit) break;
        y = hit.y - r.h - gap;
      }
      const p = { ...r, y }; placed.push(p); out.set(r.id, p);
    }
    return out;
  }
  return { nodeHash, content, applyChanges, stackBoxes, cyrb53 };
})();
if (typeof module === 'object' && module.exports) module.exports = BeginnerCore;

/* ---------------------------------------------------------------- window part */
const bg = {
  easy: {}, bubbles: {}, saved: {}, shot: null, usage: null, path: undefined,
  easyJob: null, easyAgain: false, easyT: 0, notice: null,
  box: null,             // { id, busy, proposal, raw, error, text }
  open: new Map(),       // node id → { text, busy, at, error }
  run: null, ran: false, // { bytes, cont } while a program is being made · a program was made in this run of Vibe Magic
};
const bgOn = () => !!(Settings.beginner && Host.beginner);
const bgReady = () => bgOn() && chatApiOn();
/** The chat's key state is known and there is no key (while it is still loading, nothing is said) */
const bgNoKey = () => !!(typeof chat !== 'undefined' && chat.status && !chat.status.connected);
const bgNode = id => (typeof findNodeAnywhere === 'function' ? findNodeAnywhere(id) : null);
const bgContent = n => BeginnerCore.content(n, specFieldsOf(n), typeOf(n).name);
/** The easy words of a node, only while they still match its content (otherwise the original shows until they are remade) */
function bgnEasyFor(n) {
  if (!bgOn()) return null;
  const e = bg.easy[n.id]; if (!e) return null;
  return e.hash === BeginnerCore.nodeHash(bgContent(n)) ? e : null;
}
function bgnGroupTitle(g) {
  if (!bgOn()) return null;
  const e = bg.easy[g.id]; if (!e) return null;
  return e.hash === BeginnerCore.nodeHash(BeginnerCore.content(g)) ? e.title : null;
}
const bgnOriginalTip = n => [n.title, n.body, ...specFieldsOf(n).filter(f => (n.spec || {})[f.k]).map(f => `${f.name}: ${n.spec[f.k]}`)].filter(Boolean).join('\n');
const bgnTipText = t => `Original text:\n${t}`;

function bgnInit() {
  if (!Host.beginner || $('#bgnLayer')) return;
  $('#btnBeginner').hidden = false;
  world.insertAdjacentHTML('beforeend', '<div id="bgnLayer" class="bgn-ui"></div>');
  vp.insertAdjacentHTML('beforeend', '<div class="overlay bar bgn-bar bgn-ui" id="bgnBar"></div>');
  Host.beginner.on(bgnEvent);
  $('#bgnLayer').addEventListener('click', bgnClick);
  $('#bgnBar').addEventListener('click', bgnClick);
  $('#bgnLayer').addEventListener('keydown', bgnKey);
  $('#bgnLayer').addEventListener('input', e => { if (e.target.id === 'bgnIn' && bg.box) { bg.box.text = e.target.value; bgnPlace(); } });
  bgnButtons();
}
/** Menubar: the mode button (dot when on, cost in the tooltip), and [Run] / [Save to file] while the mode is on */
function bgnButtons() {
  const b = $('#btnBeginner'); if (!b) return;
  b.innerHTML = `<span class="dot${Settings.beginner ? ' on bgn' : ''}"></span>Beginner`;
  b.classList.toggle('on', !!Settings.beginner);
  b.title = bgnButtonTip(bg.usage);
  const run = $('#btnRunApp'), save = $('#btnRunSave'), on = bgOn() && !!S;
  if (run) {
    run.hidden = !on; run.innerHTML = `${ic(bg.run ? 'stop' : 'play', 12)}${bg.run ? 'Stop this' : 'Run'}`;
    const locked = typeof reviewLocked === 'function' && reviewLocked();
    run.classList.toggle('locked', locked);
    run.title = locked ? 'Review mode: [Run] is locked until you trust this board (like handing over the build plan)' : bg.run ? 'Stop making the program' : 'Make the board into one web page and open it in its own window';
  }
  if (save) { save.hidden = !on || !bg.ran; save.innerHTML = `${ic('download', 12)}Save to file`; save.title = 'Save the last program made as an HTML file (only when you press this)'; }
}
const bgnButtonTip = u => `Beginner mode — easy words, change a node by talking, run the board as a web page.\nBeginner mode in this project: about ${fmtUsd((u && u.usd) || 0)}`;

/* ---------------------------------------------------------------- on / off, project, connection */
async function bgnToggle() {
  if (!Host.beginner) return;
  Settings.beginner = !Settings.beginner; saveSettings();
  if (!Settings.beginner) { bgnStopAll(); bg.box = null; bg.open.clear(); }
  bgnButtons(); await bgnLoad(true);
  if (S) { renderNodes(); renderGroups(); renderLinks(); }
  bgnPlace(); bgnBar();
  if (Settings.beginner && bgReady()) bgnRefreshEasy();
}
function bgnStopAll() { for (const k of ['easy', 'edit', 'run']) Host.beginner.stop(k); for (const id of bg.open.keys()) { Host.beginner.stop('explain:' + id); Host.beginner.stop('picture:' + id); } bg.easyJob = null; bg.run = null; }
/** The open project changed (or the mode was turned on): read its cache */
async function bgnLoad(force) {
  if (!Host.beginner) return;
  const p = S ? doc.path || '' : null;
  if (!force && p === bg.path) return;
  if (bg.path !== undefined && p !== bg.path) { bgnStopAll(); bg.box = null; bg.open.clear(); }
  bg.path = p;
  if (!bgOn() || !S) { bg.easy = {}; bgnButtons(); return; }
  try { const st = await Host.beginner.state(); bg.easy = st.nodes || {}; bg.saved = st.bubbles || {}; bg.shot = st.shot || null; bg.usage = st.usage || null; } catch (_) {}
  bgnButtons();
  if (S) { renderNodes(); renderGroups(); renderLinks(); }
}
function bgnProjectCheck() { if (Host.beginner && (S ? doc.path || '' : null) !== bg.path) setTimeout(() => bgnLoad().then(() => { if (bgReady()) bgnRefreshEasy(); }), 0); }
/** The API key was connected or disconnected */
function bgnSyncConn() { if (!Host.beginner) return; const k = chatApiOn(); if (k !== bg.conn) { const was = bg.conn; bg.conn = k; bgnBar(); bgnPlace(); if (k && was !== true && bgOn()) bgnRefreshEasy(); } }

/* ---------------------------------------------------------------- easy words for the whole project */
function bgnAllContent() {
  const out = [];
  for (const b of S.boards) { for (const n of b.nodes) out.push(bgContent(n)); for (const g of b.groups || []) out.push(BeginnerCore.content(g)); }
  return out;
}
async function bgnRefreshEasy() {
  if (!bgReady() || !S) return;
  if (bg.easyJob) { bg.easyAgain = true; return; }
  bg.easyJob = { done: 0, total: 0 }; bg.easyAgain = false;
  let r = null;
  try { r = await Host.beginner.easy({ nodes: bgnAllContent(), lang: UI_LANG }); } catch (e) { r = { ok: false, message: e.message }; }
  bg.easyJob = null;
  if (r && !r.ok && r.error) bg.notice = { kind: 'error', text: bgnErrText(r) };
  bgnBar();
  if (bg.easyAgain && bgReady()) bgnRefreshEasy();
}
/** Something on the board changed: remake only the nodes whose content changed, a moment later and together */
function bgnDirty() { if (!bgReady()) return; clearTimeout(bg.easyT); bg.easyT = setTimeout(bgnRefreshEasy, 1500); }

function bgnEvent(ev) {
  if (!ev) return;
  switch (ev.type) {
    case 'easy-progress': if (bg.easyJob) { bg.easyJob.done = ev.done; bg.easyJob.total = ev.total; } bgnBar(); break;
    case 'easy-items': {
      for (const it of ev.items || []) bg.easy[it.id] = { hash: it.hash, title: it.title, body: it.body };
      if (S && bgOn()) { renderNodes(); renderGroups(); queueLinks(); }
      break;
    }
    case 'easy-skip': bg.notice = { kind: 'error', text: ev.reason === 'refusal' ? bgnRefusalText : bgnTooLongText }; bgnBar(); break;
    case 'usage': bg.usage = ev.usage; bgnButtons(); if (typeof refreshChatTotal === 'function') refreshChatTotal(); break;
    case 'explain-text': { const b = bg.open.get(ev.id); if (b) { b.text += ev.text; const el = $(`#bgnLayer .bgn-bubble[data-id="${ev.id}"] .bb-text`); if (el) { el.textContent = b.text; bgnPlace(); } } break; }
    case 'run-progress': if (bg.run) { bg.run.bytes = ev.bytes; bgnBar(); } break;
    case 'run-continue': if (bg.run) { bg.run.cont = ev.n; bg.run.max = ev.max; bgnBar(); } break;
  }
}

/* ---------------------------------------------------------------- the bar at the bottom of the canvas */
const bgnEasyProg = (d, t) => `Rewriting in easy words ${d}/${t}`;
const bgnRunProg = kb => `Making the program · ${kb}`;
const bgnRunCont = (n, m) => ` · continuing after the length limit ${n}/${m}`;
const bgnRefusalText = 'The AI said no to this request, so nothing was changed.';
const bgnTooLongText = 'The answer was too long and got cut off, so it was not used.';
function bgnErrText(r) {
  switch (r && r.error) {
    case 'nokey': return 'Connect a Claude API key first.';
    case 'review': return 'Review mode: [Run] is locked. Check the board and press Trust first.';
    case 'notweb': return 'This board cannot run as a web page right away. ' + (r.message || '');
    case 'cut': return 'The program was too long and did not arrive in full. A cut-off program is never run.';
    case 'refusal': return bgnRefusalText;
    case 'max_tokens': return bgnTooLongText;
    case 'format': return 'The answer did not come back in the expected form. Try saying it another way.';
    case 'same': return 'The before and after pictures came out the same, so they are not shown.';
    case 'render': return 'The picture could not be drawn.';
    case 'auth': return 'The API key was refused. Check it in the chat panel.';
    case 'ratelimit': return 'Too many requests right now. Wait a moment and try again.';
    case 'network': return 'Could not reach Claude. Check the internet connection.';
    default: return (r && r.message) || 'Something went wrong.';
  }
}
function bgnBar() {
  const el = $('#bgnBar'); if (!el) return;
  const rows = [];
  if (bgOn() && S && bgNoKey()) rows.push(`<span class="bb-row">${ic('info', 13)}<span>Connect a Claude API key first — beginner mode uses the same key as the chat.</span><button class="btn sm" data-bgn="chat">Open chat panel</button></span>`);
  if (bgOn() && bg.easyJob && bg.easyJob.total) rows.push(`<span class="bb-row"><span class="bgn-spin"></span><span>${esc(bgnEasyProg(bg.easyJob.done, bg.easyJob.total))}</span><button class="btn sm" data-bgn="stop-easy">${ic('stop', 11)}Stop this</button></span>`);
  if (bg.run) rows.push(`<span class="bb-row"><span class="bgn-spin"></span><span>${esc(bgnRunProg(fmtSize(bg.run.bytes || 0)) + (bg.run.cont ? bgnRunCont(bg.run.cont, bg.run.max) : ''))}</span><button class="btn sm" data-bgn="stop-run">${ic('stop', 11)}Stop this</button></span>`);
  if (bgOn() && bg.notice) rows.push(`<span class="bb-row ${bg.notice.kind}">${ic('info', 13)}<span class="bb-msg">${esc(bg.notice.text)}</span><button class="btn sm" data-bgn="dismiss">Close</button></span>`);
  el.innerHTML = rows.join('');
  el.classList.toggle('show', rows.length > 0);
}

/* ---------------------------------------------------------------- the box under a node, the change to confirm */
/** Selection changed: in beginner mode one clicked node gets the box (another node moves it, nothing selected closes it) */
function bgnSelect() {
  if (!bgOn() || !S) { if (bg.box) { bg.box = null; bgnPlace(); } return; }
  const id = ui.sel.size === 1 ? [...ui.sel][0] : null;
  if (!id || !nodeById(id)) { if (bg.box) { if (bg.box.busy) Host.beginner.stop('edit'); bgnDropProposal(bg.box.id); bg.box = null; bgnPlace(); } return; }
  if (bg.box && bg.box.id === id) return;
  if (bg.box && bg.box.busy) Host.beginner.stop('edit');
  if (bg.box) bgnDropProposal(bg.box.id);
  bg.box = { id, busy: false, proposal: null, raw: false, error: null, text: '', fresh: true };   // fresh: the box takes the keyboard once, when it appears
  bgnPlace();
}
function bgnLinked(n) {
  const b = board(), out = [];
  for (const l of allLinks(b)) {
    const from = endIds(l.from), to = endIds(l.to);
    const dir = to.includes(n.id) && !from.includes(n.id) ? 'in' : from.includes(n.id) && !to.includes(n.id) ? 'out' : null; if (!dir) continue;
    const e = dir === 'in' ? l.from : l.to, info = e.group ? groupById(e.group) : nodeById(e.node); if (!info) continue;
    out.push({ title: info.title || '', kind: e.group ? 'Group' : typeOf(info).name, link: l.type, dir });
  }
  return out;
}
async function bgnSend() {
  const box = bg.box, n = box && nodeById(box.id); if (!n || box.busy) return;
  const text = String(($('#bgnIn') || {}).value || box.text || '').trim(); if (!text) return;
  if (!chatApiOn()) { bgnBar(); return; }
  Object.assign(box, { busy: true, error: null, proposal: null, text, sent: text });
  bgnDropProposal(n.id); bgnPlace();
  let r; try { r = await Host.beginner.edit({ node: bgContent(n), easy: bgnEasyFor(n), linked: bgnLinked(n), message: text, lang: UI_LANG }); } catch (e) { r = { ok: false, message: e.message }; }
  if (bg.box !== box) return;   // moved to another node meanwhile
  box.busy = false;
  if (!r || !r.ok) { if (r && r.error !== 'stopped') box.error = bgnErrText(r); }
  else { box.proposal = { ...r, base: BeginnerCore.nodeHash(bgContent(n)) }; box.text = ''; }
  bgnPlace();
  if (box.proposal && box.proposal.changes.length) bgnPicture(n, box.proposal);   // not only words: the note above shows before / after
  setTimeout(() => $('#bgnIn')?.focus(), 0);
}
/** [Apply]: through the app's own edit path (undo works, a trusted board stays trusted), then the note on the node */
function bgnApply() {
  const box = bg.box, n = box && nodeById(box.id), pr = box && box.proposal; if (!n || !pr) return;
  const before = { title: n.title, body: n.body, fields: bgContent(n).fields.filter(f => f.value) };
  const snapBefore = snap();
  const done = BeginnerCore.applyChanges(n, pr.changes, specFieldsOf(n).map(f => f.k));
  box.proposal = null;
  if (!done.length) { toast('Nothing to change'); bgnDropProposal(n.id); bgnPlace(); return; }
  pushHistory(snapBefore); changed();
  Host.beginner.keepPicture(n.id).catch(() => {});   // the pictures of this change stay with the note
  const c = bgContent(n);
  if (pr.easyTitle || pr.easyBody) {   // the easy words of the new content came with the proposal
    bg.easy[n.id] = { hash: BeginnerCore.nodeHash(c), title: pr.easyTitle || n.title, body: pr.easyBody || '' };
    Host.beginner.remember(c, pr.easyTitle, pr.easyBody).catch(() => {});
    renderNodes(); renderLinks();
  }
  bgnExplain(n, before, { title: n.title, body: n.body, fields: c.fields.filter(f => f.value) });
}
function bgnUndoHint() { return 'Applied · Ctrl+Z puts it back'; }

/* ---------------------------------------------------------------- the square note above a changed node */
/** The words a node's content is shown to Claude with: title, body and the filled spec fields (after `changes`, if given) */
function bgnSide(n, changes) {
  const c = { title: n.title, body: n.body, spec: { ...(n.spec || {}) } };
  if (changes) BeginnerCore.applyChanges(c, changes, specFieldsOf(n).map(f => f.k));
  return { title: c.title, body: c.body, fields: specFieldsOf(n).filter(f => c.spec[f.k]).map(f => ({ name: f.name, value: String(c.spec[f.k]) })) };
}
/** One or two sentences about the whole program (its name and the Start node), so a picture fits it */
function bgnAbout() {
  const st = S.boards.flatMap(b => b.nodes).find(n => n.type === 'start');
  return [S.name, st && st.title, st && st.body, st && st.spec && st.spec.stack].filter(Boolean).join(' · ').slice(0, 1500);
}
/** A change was proposed: the note opens above the node right away with a before / after picture of the changed part —
 *  a drawing made for this change (PNG, or a GIF when a still picture cannot show it), not the real program. */
async function bgnPicture(n, pr) {
  const id = n.id;
  const req = { id, kind: typeOf(n).name, before: bgnSide(n), after: bgnSide(n, pr.changes), summary: pr.summary, about: bgnAbout(), lang: UI_LANG };
  const b = { stage: 'proposal', text: '', busy: false, at: Date.now(), error: null, pic: { state: bgnRunLocked() ? 'locked' : 'busy' }, req };
  bg.open.set(id, b); bgnPlace();
  if (b.pic.state === 'locked') return;
  return bgnDraw(id, b);
}
/** Ask for the pictures of a note (also [Draw again]) */
async function bgnDraw(id, b) {
  if (!b.req) return;
  b.pic = { state: 'busy' }; bgnPlace();
  let r; try { r = await Host.beginner.picture(b.req); } catch (e) { r = { ok: false, message: e.message }; }
  if (bg.open.get(id) !== b) return;
  b.pic = r && r.ok ? { state: 'done', kind: r.kind, before: r.before, after: r.after } : r && r.error === 'stopped' ? null : { state: 'error', text: bgnErrText(r) };
  if (b.stage === 'applied' && bg.saved[id]) bg.saved[id].pic = !!(b.pic && b.pic.state === 'done');
  bgnPlace();
}
/** The proposal is gone (cancelled, said again, another node): its picture note goes with it */
function bgnDropProposal(id) {
  const b = bg.open.get(id); if (!b || b.stage !== 'proposal') return;
  Host.beginner.dropPicture(id); bg.open.delete(id);
}
async function bgnReopen(id) {
  const sv = bg.saved[id]; if (!sv) return;
  const b = { text: sv.text, at: sv.at, busy: false, error: null, stage: 'applied', pic: sv.pic ? { state: 'busy', quiet: true } : null };
  bg.open.set(id, b); bgnPlace();
  if (!sv.pic) return;
  let r = null; try { r = await Host.beginner.getPicture(id); } catch (_) {}
  if (bg.open.get(id) !== b) return;
  b.pic = r && r.before ? { state: 'done', kind: r.kind, before: r.before, after: r.after } : null;
  bgnPlace();
}
async function bgnExplain(n, before, after) {
  const id = n.id; Host.beginner.stop('explain:' + id);
  const b = bg.open.get(id) || { pic: null };   // the note of the proposal (with its pictures) stays and gets the words
  Object.assign(b, { text: '', busy: true, at: Date.now(), error: null, stage: 'applied' });
  bg.open.set(id, b); bgnPlace(); toast(bgnUndoHint());
  let r; try { r = await Host.beginner.explain({ id, projectText: serialize(), before, after, lang: UI_LANG }); } catch (e) { r = { ok: false, message: e.message }; }
  if (bg.open.get(id) !== b) return;
  b.busy = false;
  if (r && r.text) b.text = r.text;
  if (r && !r.ok && r.error !== 'stopped') b.error = bgnErrText(r);
  if (b.text || (b.pic && b.pic.state !== 'error')) bg.saved[id] = { text: b.text, at: b.at, pic: !!(b.pic && b.pic.state === 'done') };
  bgnPlace();
}
function bgnPreviewHTML(b) {
  if (!bg.shot || !bg.shot.url) return `<div class="bb-prev empty"><button class="btn sm primary" data-bgn="run"${bgnRunLocked() ? ' disabled' : ''}>${ic('play', 11)}Run</button><span>Press Run to see the program.</span></div>`;
  const old = bg.shot.at < (b.at || 0);
  return `<div class="bb-prev"><img src="${esc(bg.shot.url)}" alt="" data-bgn="focus-run" title="Bring the run window to the front">`
    + (old ? `<div class="bb-cap">This is the last run · press [Run] to see the change <button class="btn sm" data-bgn="run"${bgnRunLocked() ? ' disabled' : ''}>${ic('play', 11)}Run</button></div>` : '') + '</div>';
}
const bgnRunLocked = () => typeof reviewLocked === 'function' && reviewLocked();

/* ---------------------------------------------------------------- drawing the box and the notes (world coordinates) */
function bgnBoxHTML(n) {
  const box = bg.box;
  if (bgNoKey()) return `<div class="bgn-box note">${ic('info', 12)}<span>Connect a Claude API key first.</span><button class="btn sm" data-bgn="chat">Open chat panel</button></div>`;
  let card = '';
  const pr = box.proposal;
  if (pr) {
    const ez = bg.easy[n.id], nowT = ez && ez.title ? ez.title : n.title, nowB = ez && ez.body ? ez.body : n.body;
    const names = Object.fromEntries([['title', 'Title'], ['body', 'Text'], ...specFieldsOf(n).map(f => [f.k, f.name])]);
    const raw = pr.changes.map(c => {
      const before = c.field === 'title' || c.field === 'body' ? n[c.field] : (n.spec || {})[c.field];
      return `<div class="bc-raw"><b>${esc(names[c.field] || c.field)}</b><div class="bc-old">${esc(before || '—')}</div><div class="bc-new">${esc(c.value || '—')}</div></div>`;
    }).join('');
    card = `<div class="bgn-confirm"><div class="bc-sum">${esc(pr.summary || '')}</div>`
      + (pr.changes.length ? `<div class="bc-cols"><div class="bc-col"><span class="bc-h">Before the change</span><b>${esc(nowT || '')}</b><p>${esc(nowB || '')}</p></div><span class="bc-arrow">→</span><div class="bc-col after"><span class="bc-h">After the change</span><b>${esc(pr.easyTitle || '')}</b><p>${esc(pr.easyBody || '')}</p></div></div>`
        + `<button class="bc-toggle" data-bgn="raw">${box.raw ? 'Hide the original text' : 'Show the original text'}</button>${box.raw ? `<div class="bc-raws">${raw}</div>` : ''}` : '')
      + `<div class="bc-btns">${pr.changes.length ? `<button class="btn sm primary" data-bgn="apply">${ic('check', 11)}Apply</button>` : ''}<button class="btn sm" data-bgn="again">Say it again</button><button class="btn sm" data-bgn="cancel">Cancel</button></div></div>`;
  }
  const saved = bg.saved[n.id] && !bg.open.has(n.id) ? `<button class="bc-toggle" data-bgn="reopen">Show the note again</button>` : '';
  return `<div class="bgn-box">${card}${box.error ? `<div class="bc-err">${esc(box.error)}</div>` : ''}${saved}`
    + `<div class="bgn-in"><textarea id="bgnIn" rows="1" spellcheck="false" placeholder="${esc(bgnPlaceholder)}"${box.busy || pr ? ' disabled' : ''}>${esc(box.busy ? box.sent || '' : box.text || '')}</textarea>`
    + (box.busy ? `<button class="btn sm danger" data-bgn="stop-edit">${ic('stop', 11)}Stop this</button>` : `<button class="btn sm primary" data-bgn="send"${pr ? ' disabled' : ''}>${ic('sparkle', 11)}Send</button>`) + '</div></div>';
}
const bgnPlaceholder = 'Say how to change this node — Enter to send, Shift+Enter for a new line';
/** Before / after pictures of the change (a drawing of the changed part; a GIF when it has to be seen happening) */
function bgnPicsHTML(id, b) {
  const p = b.pic; if (!p) return '';
  if (p.state === 'busy') return `<div class="bb-wait"><span class="bgn-spin"></span><span>Drawing the picture…</span>${p.quiet ? '' : `<button class="btn sm" data-bgn="stop-picture" data-id="${esc(id)}">${ic('stop', 10)}Stop this</button>`}</div>`;
  if (p.state === 'locked') return '<div class="bb-note">Review mode: pictures are locked until you trust this board.</div>';
  if (p.state === 'error') return `<div class="bb-wait"><span class="bc-err">${esc(p.text || '')}</span>${b.req ? `<button class="btn sm" data-bgn="redraw" data-id="${esc(id)}">Draw again</button>` : ''}</div>`;
  return `<div class="bb-pics"><figure><figcaption>Before the change</figcaption><img src="${esc(p.before)}" alt=""></figure><span class="bc-arrow">→</span><figure class="after"><figcaption>After the change</figcaption><img src="${esc(p.after)}" alt=""></figure></div>`
    + `<div class="bb-note">${p.kind === 'gif' ? 'A moving drawing made to explain this change' : 'A drawing made to explain this change'} — press [Run] to see the real program.</div>`;
}
function bgnBubbleHTML(id, b) {
  const applied = b.stage !== 'proposal';
  return `<div class="bgn-bubble" data-id="${esc(id)}"><div class="bb-head">${ic('sparkle', 12)}<span>What changes in the program</span><span class="sp"></span>`
    + (b.busy ? `<button class="btn sm" data-bgn="stop-explain" data-id="${esc(id)}">${ic('stop', 10)}Stop this</button>` : '') + `<button class="ibtn" data-bgn="close-bubble" data-id="${esc(id)}" title="Close">${ic('x', 12)}</button></div>`
    + (applied ? `<div class="bb-text${b.busy ? ' busy' : ''}">${esc(b.text)}</div>${b.busy && !b.text ? '<div class="bb-wait"><span class="bgn-spin"></span>Writing…</div>' : ''}${b.error ? `<div class="bc-err">${esc(b.error)}</div>` : ''}` : '<div class="bb-text"></div>')
    + bgnPicsHTML(id, b) + (applied ? bgnPreviewHTML(b) : '') + '<span class="bb-tail"></span></div>';
}
/** Draw (when needed) and place everything next to its node; called after every canvas redraw, drag and zoom */
function bgnPlace() {
  const layer = $('#bgnLayer'); if (!layer) return;
  if (!bgOn() || !S) { if (layer.innerHTML) layer.innerHTML = ''; return; }
  const keepFocus = document.activeElement && document.activeElement.id === 'bgnIn';
  const want = [];
  const bn = bg.box && nodeById(bg.box.id);
  if (bn) want.push('box:' + bn.id + ':' + JSON.stringify([bg.box.busy, !!bg.box.proposal, bg.box.raw, bg.box.error, chatApiOn(), !!bg.saved[bn.id], bg.open.has(bn.id)]));
  const bubbles = [...bg.open.entries()].filter(([id]) => nodeById(id));
  for (const [id, b] of bubbles) want.push('bb:' + id + ':' + JSON.stringify([b.busy, b.error, b.stage, b.pic && [b.pic.state, b.pic.kind, b.pic.text], !!(bg.shot && bg.shot.url), bg.shot && bg.shot.at, bgnRunLocked(), !!bg.run]));
  const sig = want.join('|');
  if (layer.dataset.sig !== sig) {
    layer.dataset.sig = sig;
    layer.innerHTML = (bn ? `<div class="bgn-anchor box" data-for="${esc(bn.id)}">${bgnBoxHTML(bn)}</div>` : '') + bubbles.map(([id, b]) => `<div class="bgn-anchor bub" data-for="${esc(id)}">${bgnBubbleHTML(id, b)}</div>`).join('');
    const ta = $('#bgnIn');
    if (ta) { if ((keepFocus || bg.box.fresh) && !ta.disabled) { ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length); } bg.box.fresh = false; }
    for (const [id, b] of bubbles) { const el = layer.querySelector(`.bgn-bubble[data-id="${CSS.escape(id)}"] .bb-text`); if (el) el.textContent = b.text; }
  }
  // positions: the box right under its node (about 1/8 of the node's height, at least one line), notes above their node
  const rects = [];
  for (const a of layer.querySelectorAll('.bgn-anchor')) {
    const n = nodeById(a.dataset.for), el = nodeEls.get(a.dataset.for); if (!n || !el) continue;
    const w = el.offsetWidth, h = el.offsetHeight;
    if (a.classList.contains('box')) {
      a.style.left = n.x + 'px'; a.style.top = (n.y + h + 6) + 'px'; a.style.width = w + 'px';
      const ta = a.querySelector('#bgnIn');   // about 1/8 of the node, never under one line; grows with what is typed (up to 5 lines)
      if (ta) { const base = Math.max(30, Math.round(h / 8)); ta.style.height = base + 'px'; if (ta.value && ta.scrollHeight > base + 2) ta.style.height = Math.min(ta.scrollHeight + 2, Math.max(base, 104)) + 'px'; }
    } else {
      const bw = Math.max(w, a.querySelector('.bb-pics') ? 520 : 300); a.style.width = bw + 'px';   // wider when it holds the two pictures
      rects.push({ id: a.dataset.for, a, x: n.x + w / 2 - bw / 2, y: n.y - 14 - a.offsetHeight, w: bw, h: a.offsetHeight, nx: n.x + w / 2 });
    }
  }
  const pos = BeginnerCore.stackBoxes(rects);
  for (const r of rects) { const p = pos.get(r.id); r.a.style.left = p.x + 'px'; r.a.style.top = p.y + 'px'; const tail = r.a.querySelector('.bb-tail'); if (tail) tail.style.left = Math.max(14, Math.min(p.w - 14, r.nx - p.x)) + 'px'; r.a.classList.toggle('lifted', p.y !== r.y); }
}

/* ---------------------------------------------------------------- clicks and keys */
function bgnClick(e) {
  const el = e.target.closest('[data-bgn]'); if (!el || el.disabled) return;
  e.stopPropagation();
  const id = el.dataset.id;
  switch (el.dataset.bgn) {
    case 'chat': if (!Settings.chatOpen) CMD.toggleChat(); break;
    case 'stop-easy': Host.beginner.stop('easy'); break;
    case 'stop-run': Host.beginner.stop('run'); break;
    case 'dismiss': bg.notice = null; bgnBar(); break;
    case 'send': bgnSend(); break;
    case 'stop-edit': Host.beginner.stop('edit'); break;
    case 'apply': bgnApply(); break;
    case 'again': if (bg.box) { bgnDropProposal(bg.box.id); bg.box.text = bg.box.sent || ''; bg.box.proposal = null; bg.box.fresh = true; bgnPlace(); } break;
    case 'cancel': if (bg.box) { bgnDropProposal(bg.box.id); bg.box.proposal = null; bg.box.text = ''; bg.box.fresh = true; bgnPlace(); } break;
    case 'raw': if (bg.box) { bg.box.raw = !bg.box.raw; bgnPlace(); } break;
    case 'reopen': if (bg.box) bgnReopen(bg.box.id); break;
    case 'stop-picture': Host.beginner.stop('picture:' + id); break;
    case 'redraw': { const b = bg.open.get(id); if (b) bgnDraw(id, b).then(() => { if (b.stage === 'applied' && b.pic && b.pic.state === 'done') Host.beginner.keepPicture(id).catch(() => {}); }); break; }
    case 'stop-explain': Host.beginner.stop('explain:' + id); break;
    case 'close-bubble': Host.beginner.stop('explain:' + id); Host.beginner.stop('picture:' + id); bg.open.delete(id); bgnPlace(); break;
    case 'run': bgnRun(); break;
    case 'focus-run': Host.beginner.focusRun().then(ok => { if (!ok) toast('The run window is closed — press [Run] to open it again'); }); break;
  }
}
function bgnKey(e) {
  if (e.target.id !== 'bgnIn') return;
  e.stopPropagation();
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); bgnSend(); }
  else if (e.key === 'Escape') { e.preventDefault(); if (bg.box && bg.box.busy) Host.beginner.stop('edit'); clearSel(); updateSelectionUI(); }
}

/* ---------------------------------------------------------------- [Run]: the board as one web page, from memory */
async function bgnRun() {
  if (!bgOn() || !S) return;
  if (bg.run) { Host.beginner.stop('run'); return; }
  if (bgnRunLocked()) { toast('Review mode: [Run] is locked until you trust this board'); if (typeof showReview === 'function') showReview(); return; }
  if (!chatApiOn()) { bg.notice = { kind: 'error', text: bgnErrText({ error: 'nokey' }) }; bgnBar(); return; }
  bg.run = { bytes: 0, cont: 0 }; bg.notice = null; bgnButtons(); bgnBar(); bgnPlace();
  let r; try { r = await Host.beginner.run({ projectText: serialize(), name: S.name, lang: UI_LANG }); } catch (e) { r = { ok: false, message: e.message }; }
  bg.run = null;
  if (r && r.ok) { bg.ran = true; if (r.shot) bg.shot = { url: r.shot, at: Date.now() }; toast('The program is running in its own window'); }
  else if (r && r.error !== 'stopped') bg.notice = { kind: 'error', text: bgnErrText(r) };
  bgnButtons(); bgnBar(); bgnPlace();
}
async function bgnSaveRun() { const p = await Host.beginner.saveRun(); if (p) toast('Saved: ' + basename(p)); }

if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof CMD !== 'undefined') {
  Object.assign(CMD, { beginner: () => bgnToggle(), beginnerRun: () => bgnRun(), beginnerSave: () => bgnSaveRun() });
  bgnInit();
  Promise.resolve(window.VIBEMAGIC_READY).then(() => { bgnButtons(); bgnLoad(true).then(() => { bgnBar(); if (bgReady()) bgnRefreshEasy(); }); });
}
