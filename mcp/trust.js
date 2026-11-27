// Vibe Magic — which project files are trusted (improvement 12: boards made elsewhere are reviewed before they are built)
// A node's text is a prompt for an AI, so a board from someone else can carry hidden instructions. Only files made in
// Vibe Magic (the app, its chat, its MCP server) or trusted by the person after review are trusted. The record lives in
// %APPDATA%\VibeMagic\trust.json — never in the WorkFlow folder or the project file:
//   { files: { "<path, lower case>": { hash, nodes: { id: hash }, links: [key…], excluded: [id…], at } } }
// Edits by the app, the chat and the MCP server keep the trust (the record is moved forward when the file still matched
// it before the edit). A change made by anything else breaks the match: the file is reviewed again, only the changed nodes.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const trustFile = () => path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'VibeMagic', 'trust.json');
const key = f => path.resolve(String(f)).toLowerCase();
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);
function read() { try { const j = JSON.parse(fs.readFileSync(trustFile(), 'utf8')); return j && j.files ? j : { files: {} }; } catch (_) { return { files: {} }; } }
function write(j) {
  const p = trustFile(); fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(j, null, 1)); try { fs.renameSync(tmp, p); } catch (_) { fs.writeFileSync(p, JSON.stringify(j, null, 1)); fs.rmSync(tmp, { force: true }); }
}
/** What can carry an instruction in a node (position and size do not) */
const nodeText = n => JSON.stringify([n.type, n.title, n.body, n.spec, n.ai, n.data, (n.outputs || []).map(o => o.label), n.tags]);
function shape(text) {
  const nodes = {}, links = [];
  try {
    const p = JSON.parse(text);
    for (const b of p.boards || []) {
      for (const n of b.nodes || []) nodes[n.id] = sha(nodeText(n));
      for (const l of (b.links || []).concat(b.groupLinks || [])) links.push([l.from.node || 'g:' + l.from.group, l.to.node || 'g:' + l.to.group, l.type].join('>'));
    }
  } catch (_) {}
  return { nodes, links };
}
/** Trust this content of the file (after creating it, or after the person reviewed it). excluded = node ids left out. */
function trust(file, text, excluded = []) {
  if (text == null) text = fs.readFileSync(file, 'utf8');
  const j = read(), s = shape(text);
  j.files[key(file)] = { hash: sha(text), nodes: s.nodes, links: s.links, excluded: [...new Set(excluded)], at: new Date().toISOString() };
  write(j);
}
function forget(file) { const j = read(); delete j.files[key(file)]; write(j); }
/**
 * State of a file: { state: 'trusted' | 'changed' | 'external', changed: [node ids], excluded: [ids] }
 *   changed  = trusted once, then edited outside Vibe Magic: only these nodes need a new review
 */
function state(file, text) {
  if (text == null) { try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return { state: 'external', changed: [], excluded: [] }; } }
  const rec = read().files[key(file)];
  if (!rec) return { state: 'external', changed: [], excluded: [] };
  if (rec.hash === sha(text)) return { state: 'trusted', changed: [], excluded: rec.excluded || [] };
  const s = shape(text), changed = new Set();
  for (const [id, h] of Object.entries(s.nodes)) if (rec.nodes[id] !== h) changed.add(id);
  const old = new Set(rec.links || []);
  for (const l of s.links) if (!old.has(l)) for (const end of l.split('>').slice(0, 2)) if (!end.startsWith('g:') && s.nodes[end]) changed.add(end);
  return { state: 'changed', changed: [...changed], excluded: rec.excluded || [] };
}
/** Before Vibe Magic itself writes a file: was it trusted as it is on disk? (then the new content stays trusted) */
function wasTrusted(file) { try { return state(file).state === 'trusted'; } catch (_) { return false; } }
/** After Vibe Magic wrote a trusted file: move the record forward (keeps the excluded list) */
function carry(file, text) {
  const j = read(), rec = j.files[key(file)]; if (!rec) return;
  const s = shape(text);
  j.files[key(file)] = { ...rec, hash: sha(text), nodes: s.nodes, links: s.links, at: new Date().toISOString() };
  write(j);
}
/** A project without the nodes the person left out when trusting (links to them go too) */
function withoutExcluded(p, excluded) {
  if (!excluded || !excluded.length) return p;
  const ex = new Set(excluded), q = JSON.parse(JSON.stringify(p));
  for (const b of q.boards || []) {
    b.nodes = (b.nodes || []).filter(n => !ex.has(n.id));
    b.links = (b.links || []).filter(l => !ex.has(l.from.node) && !ex.has(l.to.node));
    b.groupLinks = (b.groupLinks || []).filter(l => !ex.has(l.from.node) && !ex.has(l.to.node));
  }
  return q;
}

module.exports = { trust, forget, state, wasTrusted, carry, withoutExcluded, trustFile, sha };
