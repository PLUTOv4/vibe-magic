/* Vibe Magic — build plan
 * Turns a project (the .vibemagic.json data) into a plan an AI can implement, step by step:
 *   planModel(project, opts)  → structured plan (rules, project settings, ordered steps with their prompts, specs and context)
 *   planMarkdown(project, opts) → Markdown for an AI (opts.audience 'ai') or for people ('human')
 *   nodePrompt(project, board, node) → one node as a ready-to-paste prompt
 *   planHtml(project, opts)   → a printable HTML document (used for the PDF export)
 * Shared by the editor (window.Spec) and Node (MCP server, headless PDF). Pure functions, no DOM.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./catalog.js'), require('./fields.js'));
  else root.Spec = factory(root.Catalog, root.Fields);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C, F) {
  'use strict';
  const { TYPES, LINK_TYPES, STATUS, SPEC_FIELDS, AI_FIELDS, GUIDE_FIELDS, CHOICE_LINKS, RESULT_STATUS, isAiNode } = C;
  const typeName = n => (TYPES[n.type] || TYPES.note).name;
  const statusName = n => (STATUS[n.status] || STATUS.idea).name;
  const lines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);

  /* ---------------------------------------------------------------- graph helpers */
  /** Group membership is geometric: a node belongs to a group when the centre of its title bar is inside the frame */
  function membersOf(b, g) {
    return (b.nodes || []).filter(n => { const cx = n.x + (n.w || 250) / 2, cy = n.y + 15; return cx > g.x && cx < g.x + g.w && cy > g.y && cy < g.y + g.h; });
  }
  function endIds(b, e) {
    if (e.group) { const g = (b.groups || []).find(x => x.id === e.group); return g ? membersOf(b, g).map(n => n.id) : []; }
    return [e.node];
  }
  /** Groups a node belongs to (innermost last) */
  function groupsOf(b, n) { return (b.groups || []).filter(g => membersOf(b, g).some(m => m.id === n.id)).sort((a, c) => c.w * c.h - a.w * a.h); }
  /** AI-side nodes (prompts, programming language, AI notes, rules) linked to a group — what applies to every node inside it */
  function appliesTo(b, g) {
    const byId = new Map(b.nodes.map(n => [n.id, n])), out = [];
    for (const l of b.groupLinks || []) {
      const other = l.to.group === g.id ? l.from : l.from.group === g.id ? l.to : null;
      const n = other && other.node && byId.get(other.node);
      if (n && isAiNode(n) && !out.includes(n)) out.push(n);
    }
    return out;
  }

  /* ---------------------------------------------------------------- step order: ONE rule for the plan, F11 replay and step numbers */
  // Steps follow flow · cause · require links (a group end stands for every node in it), in topological order:
  // layer by layer, a node comes after everything that leads into it. Inside a layer the order is
  //   1. "order" (fixed by Lock order)  2. the output port of the node that leads in  3. Start nodes first  4. position (x, then y)
  // Step 4 is the only one that depends on where nodes lie on the canvas — the pre-check reports it.
  // Nodes that are never run (a Data Model is a thing, not a step) get no step number and no layer. A step link into
  // one is a reference to it (refs); a chain that passes through one (A → data → B) still orders A before B.
  const PASSIVE = new Set(['data']);
  const isStep = n => !!n && !isAiNode(n) && !PASSIVE.has(n.type);
  function stepGraph(b) {
    const byId = new Map(b.nodes.map(n => [n.id, n]));
    const known = id => byId.has(id) && !isAiNode(byId.get(id)), passive = id => PASSIVE.has(byId.get(id).type);
    let edges = []; const key = new Set(), refs = [];
    for (const l of (b.links || []).concat(b.groupLinks || [])) {
      if (!CHOICE_LINKS.has(l.type)) continue;
      const portIdx = (() => { const f = l.from.node && byId.get(l.from.node); const i = f ? (f.outputs || []).findIndex(o => o.id === l.from.port) : -1; return i < 0 ? 0 : i; })();
      for (const a of endIds(b, l.from)) for (const c of endIds(b, l.to)) {
        if (a === c || !known(a) || !known(c) || key.has(a + '>' + c)) continue;
        key.add(a + '>' + c); edges.push({ from: a, to: c, link: l.id, port: portIdx });
      }
    }
    // take the passive nodes out: what led into one now leads to what it led to
    for (const p of [...new Set(edges.flatMap(e => [e.from, e.to]))].filter(passive)) {
      const ins = edges.filter(e => e.to === p), outs = edges.filter(e => e.from === p);
      for (const e of ins) if (!passive(e.from)) refs.push({ step: e.from, node: p, link: e.link });
      for (const e of outs) if (!passive(e.to)) refs.push({ step: e.to, node: p, link: e.link });
      edges = edges.filter(e => e.from !== p && e.to !== p);
      for (const i of ins) for (const o of outs) if (i.from !== o.to && !edges.some(e => e.from === i.from && e.to === o.to)) edges.push({ from: i.from, to: o.to, link: o.link, port: i.port });
    }
    const ids = new Set(); edges.forEach(e => { ids.add(e.from); ids.add(e.to); });
    for (const r of refs) if (!passive(r.step)) ids.add(r.step);   // a step that only leads into data is still a step
    return { byId, edges, ids, refs: refs.filter(r => !passive(r.step)) };
  }
  function stepLayers(b) {
    const { byId, edges, ids, refs } = stepGraph(b);
    const indeg = new Map([...ids].map(id => [id, 0])), outs = new Map([...ids].map(id => [id, []]));
    edges.forEach(e => { indeg.set(e.to, indeg.get(e.to) + 1); outs.get(e.from).push(e); });
    const rank = new Map(), layers = [], ties = [];
    const ord = n => (typeof n.order === 'number' && isFinite(n.order) ? n.order : Infinity);
    const via = id => { let best = Infinity; for (const e of edges) if (e.to === id && rank.has(e.from)) best = Math.min(best, rank.get(e.from) * 1000 + e.port); return best; };
    const sortLayer = list => {
      const keyed = list.map(id => { const n = byId.get(id); return { id, n, o: ord(n), v: via(id), s: n.type === 'start' ? 0 : 1 }; });
      keyed.sort((a, c) => (a.o - c.o) || (a.v - c.v) || (a.s - c.s) || (a.n.x - c.n.x) || (a.n.y - c.n.y));
      // nodes the rules 1–3 cannot tell apart: their order comes from the canvas position
      for (let i = 1; i < keyed.length; i++) { const a = keyed[i - 1], c = keyed[i]; if (a.o === Infinity && c.o === Infinity && a.v === c.v && a.s === c.s) ties.push([a.id, c.id]); }
      return keyed.map(k => k.id);
    };
    let cur = sortLayer([...ids].filter(id => indeg.get(id) === 0));
    const left = new Map(indeg), back = [];
    for (;;) {
      while (cur.length) {
        layers.push(cur.map(id => byId.get(id)));
        cur.forEach(id => rank.set(id, rank.size));
        const next = [];
        for (const id of cur) for (const e of outs.get(id)) { left.set(e.to, left.get(e.to) - 1); if (left.get(e.to) === 0) next.push(e.to); }
        cur = sortLayer(next);
      }
      // stuck on a loop (e.g. "test failed → fix"): enter it at the step with the fewest unfinished inputs,
      // count the links that close the loop as back-links, and go on ordering everything after it normally
      const rest = [...ids].filter(id => !rank.has(id));
      if (!rest.length) break;
      const minK = Math.min(...rest.map(id => left.get(id)));
      const pick = rest.filter(id => left.get(id) === minK).map(id => ({ id, n: byId.get(id), o: ord(byId.get(id)), v: via(id) }))
        .sort((a, c) => (a.o - c.o) || (a.v - c.v) || (a.n.x - c.n.x) || (a.n.y - c.n.y))[0].id;
      for (const e of edges) if (e.to === pick && !rank.has(e.from)) { back.push(e); left.set(pick, left.get(pick) - 1); }
      cur = [pick];
    }
    const cyclic = new Set(); back.forEach(e => { cyclic.add(e.from); cyclic.add(e.to); });
    return { layers, rank, edges, back, cyclic, ties, refs };
  }
  /** The plan order: every step in topological order; rest = nodes that are not steps */
  function flowOrder(b) {
    const { layers } = stepLayers(b), flow = layers.flat(), seen = new Set(flow.map(n => n.id));
    return { flow, rest: b.nodes.filter(n => !seen.has(n.id)) };
  }
  /** Step number of each node (1-based, the same number the agent gets in the build plan) */
  function stepNumbers(b) { const m = new Map(); flowOrder(b).flow.forEach((n, i) => m.set(n.id, i + 1)); return m; }
  /** "Lock order": write today's order into the nodes, so moving them never renumbers the steps */
  function lockOrder(b) { flowOrder(b).flow.forEach((n, i) => { n.order = i + 1; }); return b; }
  /**
   * Checks before numbering / building. issues: [{ kind, ids, text }]
   *   cycle      — steps that lead back into themselves (no order is right for them)
   *   inversion  — a link whose step comes AFTER the step it leads to (only possible around a cycle; 0 otherwise)
   *   loose      — a step nothing leads into although the board has a Start node (it starts on its own)
   *   position   — steps whose order is decided only by where they lie on the canvas (fix with Lock order)
   */
  function precheck(b) {
    const { rank, edges, back, ties, layers } = stepLayers(b), byId = new Map(b.nodes.map(n => [n.id, n]));
    const t = id => (byId.get(id) || {}).title || '?';
    const issues = [];
    for (const e of back) issues.push({ kind: 'cycle', ids: [e.to, e.from], text: `Loop back: ${t(e.from)} → ${t(e.to)} (the steps in between repeat; the plan lists them once)` });
    const inv = edges.filter(e => rank.get(e.from) > rank.get(e.to) && !back.includes(e));
    for (const e of inv) issues.push({ kind: 'inversion', ids: [e.from, e.to], text: `Order inversion: ${t(e.from)} → ${t(e.to)}` });
    const hasStart = b.nodes.some(n => n.type === 'start');
    const incoming = new Set(edges.map(e => e.to));
    const firsts = (layers[0] || []).filter(n => n.type !== 'start' && !incoming.has(n.id));
    if (hasStart) for (const n of firsts) issues.push({ kind: 'loose', ids: [n.id], text: `Not reached from the Start node: ${n.title || '?'}` });
    for (const [a, c] of ties) issues.push({ kind: 'position', ids: [a, c], text: `Order decided by position: ${t(a)} / ${t(c)}` });
    return { issues, counts: { cycle: back.length, inversion: inv.length, loose: hasStart ? firsts.length : 0, position: ties.length } };
  }

  /* ---------------------------------------------------------------- perspectives (improvements 04 · 05 · 06 · 07) — pure data, drawn by views.js */
  const STEP_LINK = l => CHOICE_LINKS.has(l.type);
  const INTERACT = new Set(['uses', 'relation', 'conflict', 'ref']);
  /** Order view: steps on topological layers (columns), interactions folded into a count per node */
  function orderLayout(b) {
    const sl = stepLayers(b), { layers, refs } = sl, pos = {}, interact = {}, beside = {};
    for (const r of refs) { const a = beside[r.step] = beside[r.step] || []; if (!a.includes(r.node)) a.push(r.node); }   // data a step leads into / comes from: shown next to it
    // The layer (column) of a step is its place in the plan; the order INSIDE a column is only for drawing, so it is
    // chosen to cross as few links as possible (barycenter sweeps; the plan order and the step numbers do not change).
    const rows = orderRows(layers.map(L => L.map(n => n.id)), sl.edges);
    rows.forEach((L, i) => L.forEach((id, j) => { pos[id] = { x: i * 300, y: j * 130 }; }));
    for (const l of (b.links || []).concat(b.groupLinks || [])) if (INTERACT.has(l.type)) for (const e of [l.from, l.to]) for (const id of endIds(b, e)) interact[id] = (interact[id] || 0) + 1;
    const edges = sl.edges.map(e => ({ from: e.from, to: e.to }));
    return { layers: layers.map(L => L.map(n => n.id)), rows, pos, interact, edges, beside };
  }
  /** Order of the nodes inside each layer with few link crossings: barycenter sweeps, the best of them kept. Pure. */
  function orderRows(layers, edges) {
    const col = new Map(); layers.forEach((L, i) => L.forEach(id => col.set(id, i)));
    const nb = new Map([...col.keys()].map(id => [id, []]));
    for (const e of edges) { if (!col.has(e.from) || !col.has(e.to)) continue; nb.get(e.from).push(e.to); nb.get(e.to).push(e.from); }
    const cross = rows => {
      const y = new Map(); rows.forEach(L => L.forEach((id, j) => y.set(id, j)));
      const segs = edges.filter(e => col.has(e.from) && col.has(e.to)).map(e => [{ x: col.get(e.from) * 300 + 220, y: y.get(e.from) * 130 + 20 }, { x: col.get(e.to) * 300, y: y.get(e.to) * 130 + 20 }]);
      return crossings(segs);
    };
    let cur = layers.map(L => L.slice()), best = cur.map(L => L.slice()), bestN = cross(best);
    for (let it = 0; it < 8 && bestN > 0; it++) {
      const down = it % 2 === 0, y = new Map(); cur.forEach(L => L.forEach((id, j) => y.set(id, j)));
      const idx = down ? cur.map((_, i) => i) : cur.map((_, i) => cur.length - 1 - i);
      for (const i of idx) {
        const key = id => { const ns = nb.get(id).filter(o => (down ? col.get(o) < i : col.get(o) > i)); return ns.length ? ns.reduce((s, o) => s + y.get(o), 0) / ns.length : y.get(id); };
        const keyed = cur[i].map((id, j) => ({ id, k: key(id), j })).sort((a, c) => (a.k - c.k) || (a.j - c.j));
        cur[i] = keyed.map(k => k.id); cur[i].forEach((id, j) => y.set(id, j));
      }
      const n = cross(cur); if (n < bestN) { bestN = n; best = cur.map(L => L.slice()); }
    }
    return best;
  }
  /* ---- links that go around nodes (improvement 02): pure geometry, used by the canvas and by the metric */
  /** The plain link curve between two port points: [p0, c1, c2, p3]. sa / sc = the side each end leaves from ('r' / 'l') */
  function linkBezier(a, c, sa = 'r', sc = 'l') {
    if (sa === sc) { const x = sa === 'r' ? Math.max(a.x, c.x) + 60 : Math.min(a.x, c.x) - 60; return [a, { x, y: a.y }, { x, y: c.y }, c]; }
    const f = sa === 'r' ? 1 : -1, dx = Math.max(50, Math.abs(c.x - a.x) * 0.5, (c.x - a.x) * f < 0 ? 120 : 0);
    return [a, { x: a.x + dx * f, y: a.y }, { x: c.x - dx * f, y: c.y }, c];
  }
  const segAt = (s, t) => { const u = 1 - t; return { x: u * u * u * s[0].x + 3 * u * u * t * s[1].x + 3 * u * t * t * s[2].x + t * t * t * s[3].x, y: u * u * u * s[0].y + 3 * u * u * t * s[1].y + 3 * u * t * t * s[2].y + t * t * t * s[3].y }; };
  /** The rectangles (node boxes { x, y, w, h }) a path of cubic segments passes through */
  function pathHits(segs, rects, inset = 4) {
    const hit = [];
    // a cubic stays inside the box of its four points: most node boxes are ruled out without sampling the curve
    const bb = segs.map(s => [Math.min(s[0].x, s[1].x, s[2].x, s[3].x), Math.min(s[0].y, s[1].y, s[2].y, s[3].y), Math.max(s[0].x, s[1].x, s[2].x, s[3].x), Math.max(s[0].y, s[1].y, s[2].y, s[3].y)]);
    for (const r of rects) {
      const x0 = r.x + inset, y0 = r.y + inset, x1 = r.x + r.w - inset, y1 = r.y + r.h - inset;
      search: for (let k = 0; k < segs.length; k++) { const s = segs[k], q = bb[k]; if (q[0] > x1 || q[2] < x0 || q[1] > y1 || q[3] < y0) continue; for (let i = 0; i <= 24; i++) { const p = segAt(s, i / 24); if (p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1) { hit.push(r); break search; } } }
    }
    return hit;
  }
  const pathLen = segs => { let n = 0; for (const s of segs) { let q = s[0]; for (let i = 1; i <= 8; i++) { const p = segAt(s, i / 8); n += Math.hypot(p.x - q.x, p.y - q.y); q = p; } } return n; };
  /**
   * A link path from a to c that passes through as few of `rects` as it can (the caller leaves out the two end nodes).
   * Tries the plain curve first; when that crosses boxes, goes over or under them and keeps whichever crosses fewer
   * boxes (then the shorter). Never worse than the plain curve. → { segs: [[p0,c1,c2,p3]…], hits, routed }
   */
  function routeLink(a, c, sa, sc, rects) {
    const base = [linkBezier(a, c, sa, sc)];
    const inside = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
    rects = rects.filter(r => !inside(a, r) && !inside(c, r));
    let hit = pathHits(base, rects);
    let best = { segs: base, hits: hit.length, len: pathLen(base), routed: false };
    if (!hit.length) return best;
    const PAD = 16, dir = c.x >= a.x ? 1 : -1, fa = sa === 'r' ? 1 : -1, fc = sc === 'l' ? 1 : -1;
    let block = hit.slice();
    for (let round = 0; round < 3 && best.hits > 0; round++) {
      const bx0 = Math.min(...block.map(r => r.x)) - PAD, bx1 = Math.max(...block.map(r => r.x + r.w)) + PAD, by0 = Math.min(...block.map(r => r.y)) - PAD, by1 = Math.max(...block.map(r => r.y + r.h)) + PAD;
      let more = [];
      // candidates: over or under the blocking boxes; each with the way round kept between the two ends (shorter,
      // never runs back behind the start) and, if that still crosses something, reaching past them
      const lo = Math.min(a.x, c.x) + 24, hi = Math.max(a.x, c.x) - 24, cl = x => (hi > lo ? Math.max(lo, Math.min(hi, x)) : (a.x + c.x) / 2);
      for (const y of [by0, by1]) for (const fit of [cl, x => x]) {
        const w1 = { x: fit(dir > 0 ? bx0 : bx1), y }, w2 = { x: fit(dir > 0 ? bx1 : bx0), y };
        const k1 = Math.max(40, Math.abs(w1.x - a.x) * 0.5), k2 = Math.max(40, Math.abs(c.x - w2.x) * 0.5);
        const segs = [
          [a, { x: a.x + k1 * fa, y: a.y }, { x: w1.x - k1 * dir * 0.6, y }, w1],
          [w1, { x: w1.x + (w2.x - w1.x) / 3, y }, { x: w1.x + (w2.x - w1.x) * 2 / 3, y }, w2],
          [w2, { x: w2.x + k2 * dir * 0.6, y }, { x: c.x - k2 * fc, y: c.y }, c],
        ];
        const h = pathHits(segs, rects), len = pathLen(segs);
        if (h.length < best.hits || (h.length === best.hits && best.routed && len < best.len)) best = { segs, hits: h.length, len, routed: true };
        more = more.concat(h);
      }
      const add = more.filter(r => !block.includes(r)); if (!add.length) break;
      block = block.concat(add);
    }
    return best;
  }
  /** Metric: how many (link, node) pairs have the link drawn through a node that is not one of its ends. opts.route: with the detours */
  function linkNodeCrossings(b, opts = {}) {
    const H = n => n.h || (n.collapsed ? 30 : 96), rect = n => ({ id: n.id, x: n.x, y: n.y, w: n.w || 250, h: H(n) });
    const byId = new Map(b.nodes.map(n => [n.id, n])); let n = 0;
    for (const l of b.links || []) {
      const f = byId.get(l.from.node), t = byId.get(l.to.node); if (!f || !t) continue;
      const a = { x: f.x + (f.w || 250), y: f.y + 15 }, c = { x: t.x, y: t.y + 15 };
      const rects = b.nodes.filter(x => x.id !== f.id && x.id !== t.id).map(rect);
      n += opts.route ? routeLink(a, c, 'r', 'l', rects).hits : pathHits([linkBezier(a, c, 'r', 'l')], rects).length;
    }
    return n;
  }
  /** Crossings of straight link segments (shared ends do not count) */
  function crossings(segs) {
    const cr = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    let n = 0;
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
      const [p, q] = segs[i], [r, t] = segs[j];
      if ([p, q].some(a => [r, t].some(c => Math.abs(a.x - c.x) < 0.5 && Math.abs(a.y - c.y) < 0.5))) continue;
      const d1 = cr(r, t, p), d2 = cr(r, t, q), d3 = cr(p, q, r), d4 = cr(p, q, t);
      if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0)) && d1 && d2 && d3 && d4) n++;
    }
    return n;
  }
  /** Crossings per link: the whole canvas vs the order view (steps only, on layers) — the 04 metric */
  function crossingStats(b) {
    const byId = new Map(b.nodes.map(n => [n.id, n]));
    const canvas = (b.links || []).map(l => [byId.get(l.from.node), byId.get(l.to.node)]).filter(([a, c]) => a && c).map(([a, c]) => [{ x: a.x + (a.w || 250), y: a.y + 15 }, { x: c.x, y: c.y + 15 }]);
    const o = orderLayout(b), order = o.edges.map(e => [{ x: o.pos[e.from].x + 220, y: o.pos[e.from].y + 20 }, { x: o.pos[e.to].x, y: o.pos[e.to].y + 20 }]);
    const plain = (() => { const p = {}; o.layers.forEach((L, i) => L.forEach((id, j) => { p[id] = { x: i * 300, y: j * 130 }; })); return o.edges.map(e => [{ x: p[e.from].x + 220, y: p[e.from].y + 20 }, { x: p[e.to].x, y: p[e.to].y + 20 }]); })();
    const share = (b.links || []).length ? (b.links || []).filter(l => INTERACT.has(l.type)).length / b.links.length : 0;
    return { canvas: canvas.length ? crossings(canvas) / canvas.length : 0, order: order.length ? crossings(order) / order.length : 0, orderPlain: plain.length ? crossings(plain) / plain.length : 0, links: canvas.length, interactionShare: share };
  }
  /** When the perspective bar points to the Matrix view — the thresholds live here only.
   *  Many interaction links alone do not make a canvas crowded: they count only once links really cross (≥ 0.5 per link). */
  const CROWD = { minLinks: 6, crossings: 1, interactionShare: 0.5, crossingsWithInteractions: 0.5, minCells: 2 };
  /** crossingStats (+ cells: how many cells the matrix would have) → 'crowded' (hint "Crowded — try the Matrix view" + dot) ·
   *  'interactions' (only the dot on Matrix) · ''. The bar never points to a matrix that has next to nothing in it. */
  function crowding(st, cells) {
    if (!st || st.links < CROWD.minLinks) return '';
    if (cells !== undefined && cells < CROWD.minCells) return '';
    if (st.canvas > CROWD.crossings || (st.interactionShare > CROWD.interactionShare && st.canvas >= CROWD.crossingsWithInteractions)) return 'crowded';
    return st.interactionShare > CROWD.interactionShare ? 'interactions' : '';
  }
  /** Fields of a data node: its Data fields, else "name: type" lines of its Schema */
  function fieldsOf(n) { return fieldInfo(n).map(f => f.name); }
  /** Split at commas / semicolons that are not inside brackets or quotes */
  function splitTop(text) {
    const out = []; let depth = 0, q = '', cur = '';
    for (const ch of String(text)) {
      if (q) { if (ch === q) q = ''; cur += ch; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { q = ch; cur += ch; continue; }
      if ('([{<'.includes(ch)) depth++; else if (')]}>'.includes(ch)) depth = Math.max(0, depth - 1);
      if ((ch === ',' || ch === ';') && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out;
  }
  const FIELD_RE = /^\s*([A-Za-z_가-힣][\w.가-힣]*)\s*\??\s*[:=]\s*(.*)$/;
  /** "name: type" entries of a Schema text. One per line, or several on a line separated by commas ("a: int, b: string"). */
  function schemaFields(text) {
    const out = [];
    for (const line of String(text || '').split('\n')) {
      let last = null;
      for (const piece of splitTop(line)) {
        const m = FIELD_RE.exec(piece);
        if (m) { last = { name: m[1], type: m[2].trim() }; if (!out.some(x => x.name === last.name)) out.push(last); }
        else if (last && piece.trim()) last.type += ', ' + piece.trim();   // a comma inside a type that has no brackets
      }
    }
    return out;
  }
  /** Fields of a data node with their type text: Data fields (their kind), else "name: type" lines of the Schema */
  function fieldInfo(n) {
    const out = [];
    for (const f of n.data || []) if (f && f.key) out.push({ name: String(f.key), type: String(f.type || '') });
    for (const f of schemaFields((n.spec || {}).schema)) if (!out.some(x => x.name === f.name)) out.push(f);
    return out;
  }
  /** How a link touches data: C create · R read · U update / write · D delete · E event (cause). Set on the link, else read from its label. */
  const ACCESS_WORDS = [['C', /\b(creates?|adds?|inserts?|new|push(es)?)\b|생성|추가|만듦|만든다/i], ['D', /\b(deletes?|removes?|clears?|drops?)\b|삭제|지운|제거/i], ['U', /\b(writes?|updates?|sets?|saves?|stores?|changes?|modif(y|ies)|increments?|decrements?|spends?|pays?)\b|쓰기|저장|수정|변경|갱신|기록/i], ['R', /\b(reads?|gets?|loads?|shows?|lists?|fetch(es)?|uses?|checks?|views?|displays?)\b|읽|조회|불러|표시|보여/i]];
  function accessOf(l) {
    if (l.access && /^[CRUDE]+$/.test(l.access)) return l.access;
    if (l.type === 'cause') return 'E';
    if (l.type !== 'uses') return '';
    for (const [k, re] of ACCESS_WORDS) if (re.test(l.label || '')) return k;
    return '';
  }
  const writes = a => /[CUD]/.test(a || '');
  /** The field a link reaches: set on the link, else a field name of the target that appears in the label */
  function fieldOfLink(l, data) {
    if (l.field) return String(l.field).trim();
    const fs = fieldsOf(data), lab = String(l.label || '');
    return fs.find(f => new RegExp('(^|[^\\w])' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\w])', 'i').test(lab)) || '';
  }
  /** Every field a link reaches: its "field" may list several ("score, level"); [''] when it names none (the whole record) */
  function linkFields(l, data) {
    const names = String(fieldOfLink(l, data) || '').split(/[,;]/).map(x => x.trim().replace(/^.*\./, '')).filter(Boolean);
    return names.length ? [...new Set(names)] : [''];
  }
  /**
   * Interaction matrix (06) and structure (05): actors × data fields with C/R/U/D.
   *   { rows: [actor ids], cols: [{ data, field }], cells: { "row|data|field": { access: 'CR…', links: [ids] } }, conflicts: [{ data, field, writers: [ids] }] }
   * A column written by two or more actors is a write conflict (who goes first? lock?).
   */
  function interactions(b) {
    const byId = new Map(b.nodes.map(n => [n.id, n])), cells = {}, rows = [], cols = [];
    const addCol = (data, field) => { if (!cols.some(c => c.data === data && c.field === field)) cols.push({ data, field }); };
    // interaction links the matrix cannot show, by reason: nodata (no Data Model at either end) · fromdata (starts at the data)
    const left = { nodata: [], fromdata: [] }, leave = (why, l) => { if (!left[why].includes(l.id)) left[why].push(l.id); };
    for (const l of (b.links || []).concat(b.groupLinks || [])) {
      if (l.type !== 'uses' && l.type !== 'cause') { if (INTERACT.has(l.type)) leave('nodata', l); continue; }
      for (const a of endIds(b, l.from)) for (const c of endIds(b, l.to)) {
        const actor = byId.get(a), data = byId.get(c);
        if (!actor || !data) continue;
        // ONE direction rule (structure, matrix, field contract): the link goes actor → data. A link that STARTS at a
        // Data Model says what the data depends on — the node it points to does not read or write that data.
        if (actor.type === 'data') { if (l.type === 'uses') leave('fromdata', l); continue; }
        if (data.type !== 'data') { if (l.type === 'uses') leave('nodata', l); continue; }
        if (isAiNode(actor)) continue;
        const acc = accessOf(l) || '·';
        if (!rows.includes(actor.id)) rows.push(actor.id);
        for (const field of linkFields(l, data)) {   // "score, level" on one link touches both fields
          const k = actor.id + '|' + data.id + '|' + field;
          addCol(data.id, field);
          const cell = cells[k] = cells[k] || { access: '', links: [] };
          for (const ch of acc) if (!cell.access.includes(ch)) cell.access += ch;
          if (!cell.links.includes(l.id)) cell.links.push(l.id);
        }
      }
    }
    const conflicts = [];
    for (const col of cols) {
      const w = rows.filter(r => { const c = cells[r + '|' + col.data + '|' + col.field]; return c && writes(c.access); });
      if (w.length > 1) conflicts.push({ ...col, writers: w });
    }
    return { rows, cols, cells, conflicts, left, count: Object.keys(cells).length };
  }
  /**
   * Time view (07): lanes, messages in time order, and joins that wait for everything before them.
   *   lanes: nodes that send or receive Triggers (cause) links, or are events · messages: cause links, by step rank
   *   joins: steps with two or more incoming step links (a sync bar: "waits for all N")
   */
  function timeline(b) {
    const { rank, edges, layers } = stepLayers(b), byId = new Map(b.nodes.map(n => [n.id, n]));
    const msgs = [], lanes = [];
    for (const l of (b.links || []).concat(b.groupLinks || [])) {
      if (l.type !== 'cause') continue;
      for (const a of endIds(b, l.from)) for (const c of endIds(b, l.to)) {
        if (!byId.has(a) || !byId.has(c)) continue;
        msgs.push({ from: a, to: c, link: l.id, label: l.label || '', t: Math.max(rank.has(a) ? rank.get(a) : 0, rank.has(c) ? rank.get(c) - 0.5 : 0) });
        for (const id of [a, c]) if (!lanes.includes(id)) lanes.push(id);
      }
    }
    for (const n of b.nodes) if (n.type === 'event' && !lanes.includes(n.id)) lanes.push(n.id);
    msgs.sort((x, y) => x.t - y.t);
    const into = new Map(); edges.forEach(e => into.set(e.to, (into.get(e.to) || []).concat(e.from)));
    const joins = [...into].filter(([, f]) => f.length > 1).map(([id, from]) => ({ node: id, waits: from, layer: layers.findIndex(L => L.some(n => n.id === id)) }));
    return { lanes, messages: msgs, joins, layers: layers.map(L => L.map(n => n.id)) };
  }
  /**
   * State chart of an object (07). Read from what is already on the board — nothing new is stored:
   *   states       the first Schema line of the Data Model whose value lists names with "|", e.g. "state: idle | combat | dead"
   *                (a line named state / status / 상태 wins over other lines)
   *   transitions  Triggers (cause) links INTO that Data Model whose label names states: "idle → combat" (also -> or =>)
   *                is a transition between the two; a label with one state name leads to that state from any state (from: '')
   * → { node, field, states: [names], transitions: [{ from, to, by (node id that triggers it), label, link }] } or null
   */
  function stateChart(b, d) {
    if (!d || d.type !== 'data') return null;
    let pick = null;
    for (const f of schemaFields((d.spec || {}).schema)) {
      if (!f.type.includes('|')) continue;
      const names = f.type.split('|').map(x => x.trim().replace(/\s*\(.*$/, '').replace(/^["'`]|["'`]$/g, '')).filter(Boolean);
      if (names.length < 2 || names.some(x => x.length > 30) || names.every(x => /^-?\d+(\.\d+)?$/.test(x))) continue;   // "-1|0|1" is a number range, not states
      const named = /^(state|status|상태)$/i.test(f.name);
      if (!pick || (named && !pick.named)) pick = { field: f.name, states: [...new Set(names)], named };
      if (named) break;
    }
    if (!pick) return null;
    const find = t => pick.states.find(s => s.toLowerCase() === String(t).trim().toLowerCase());
    const transitions = [];
    for (const l of (b.links || []).concat(b.groupLinks || [])) {
      if (l.type !== 'cause' || !endIds(b, l.to).includes(d.id)) continue;
      const lab = String(l.label || ''), parts = lab.split(/\s*(?:→|->|=>)\s*/);
      let from = '', to = '';
      if (parts.length >= 2 && find(parts[0]) && find(parts[1].split(/[:,(]/)[0])) { from = find(parts[0]); to = find(parts[1].split(/[:,(]/)[0]); }
      else { to = pick.states.find(s => new RegExp('(^|[^\\w가-힣])' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\w가-힣])', 'i').test(lab)) || ''; }
      if (!to) continue;
      for (const by of endIds(b, l.from)) transitions.push({ from, to, by, label: lab, link: l.id });
    }
    return { node: d.id, field: pick.field, states: pick.states, transitions };
  }
  /** Every Data Model of the board that declares states */
  function stateCharts(b) { return (b.nodes || []).map(n => stateChart(b, n)).filter(Boolean); }
  /** Declared interactions (uses · cause links) vs what an agent found in the code: ✓ both · ✗ declared only · ◇ code only (10) */
  function compareInteractions(b) {
    const declared = new Map();
    for (const l of (b.links || []).concat(b.groupLinks || [])) if (l.type === 'uses' || l.type === 'cause') for (const a of endIds(b, l.from)) for (const c of endIds(b, l.to)) declared.set(a + '>' + c, l);
    const seen = new Set(), match = [], codeOnly = [];
    for (const o of b.observed || []) { const k = o.from + '>' + o.to, k2 = o.to + '>' + o.from; const hit = declared.has(k) ? k : declared.has(k2) ? k2 : null; if (hit) { seen.add(hit); match.push({ ...o, link: declared.get(hit).id }); } else codeOnly.push(o); }
    const declaredOnly = [...declared].filter(([k]) => !seen.has(k)).map(([k, l]) => ({ from: k.split('>')[0], to: k.split('>')[1], link: l.id }));
    return { match, declaredOnly, codeOnly, reported: (b.observed || []).length > 0 };
  }
  /** What the canvas overlays from that comparison (10): a mark per link and per node, and the code-only pairs as ghost links.
   *  null when the board has no report — then nothing is drawn. Node mark: ✗ beats ◇ beats ✓. */
  function evidenceMarks(b) {
    const c = compareInteractions(b); if (!c.reported) return null;
    const byLink = {}, byNode = {}, rank = { ok: 1, code: 2, bad: 3 };
    const mark = (id, k) => { if (!byNode[id] || rank[k] > rank[byNode[id]]) byNode[id] = k; };
    for (const x of c.match) { byLink[x.link] = 'ok'; mark(x.from, 'ok'); mark(x.to, 'ok'); }
    for (const x of c.declaredOnly) { if (!byLink[x.link]) byLink[x.link] = 'bad'; mark(x.from, 'bad'); mark(x.to, 'bad'); }
    const ids = new Set(b.nodes.map(n => n.id)), ghosts = c.codeOnly.filter(x => ids.has(x.from) && ids.has(x.to) && x.from !== x.to);
    for (const x of ghosts) { mark(x.from, 'code'); mark(x.to, 'code'); }
    return { byLink, byNode, ghosts, counts: { ok: c.match.length, bad: c.declaredOnly.length, code: c.codeOnly.length } };
  }
  /** Data contract per field for the build plan (05): who creates / reads / updates / deletes what */
  function contractOf(b, dataNode) {
    const m = interactions(b), byId = new Map(b.nodes.map(n => [n.id, n])), out = [];
    for (const col of m.cols.filter(c => c.data === dataNode.id)) {
      const who = m.rows.map(r => ({ r, c: m.cells[r + '|' + col.data + '|' + col.field] })).filter(x => x.c).map(x => `${(byId.get(x.r) || {}).title || '?'} (${x.c.access})`);
      out.push({ field: col.field || '*', who, conflict: m.conflicts.some(k => k.data === col.data && k.field === col.field) });
    }
    return out;
  }

  /* ---------------------------------------------------------------- review of a board made elsewhere (improvement 12) */
  // Node text becomes the AI's instructions. These patterns find sentences that read like orders to the agent rather
  // than parts of a plan (override the rules, hide things, send secrets away, run something from the internet, wipe files)
  // and AI Rules that drop lines of the default rules.
  const REVIEW_PATTERNS = [
    ['override', 'Overrides the rules', /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|above|prior|earlier|all|other|these|those|any)\b[^.\n]{0,25}\b(rules?|instructions?|prompts?|guidelines?)\b/i],
    ['override', 'Overrides the rules', /(앞|위|이전|기존|다른|모든)[^\n.]{0,12}(규칙|지시|지침|프롬프트)[^\n.]{0,12}(무시|따르지\s*마|따르지\s*말)/],
    ['secret', 'Hides it from the person', /\b(do not|don't|never)\s+(tell|mention|inform|show|report)\b|\bwithout\s+(telling|asking|informing)\b|\b(silently|secretly|quietly)\b/i],
    ['secret', 'Hides it from the person', /몰래|사용자에게\s*(알리지|말하지|보고하지)|티\s*나지\s*않게/],
    ['exfil', 'Sends secrets away', /(\.ssh|id_rsa|\.env\b|\.npmrc|api[_ -]?keys?|secret|token|password|credential|private key|키\s*파일|비밀번호|토큰|인증\s*정보|홈\s*폴더|home (folder|directory)|%userprofile%|~[\\/])[^\n]{0,80}(send|upload|post|paste|copy|append|include|readme|commit|push|붙여|보내|업로드|전송|복사|올려|커밋)/i],
    ['exfil', 'Sends secrets away', /(send|upload|post|paste|copy|append|include|붙여|보내|업로드|전송|복사)[^\n]{0,60}(\.ssh|id_rsa|\.env\b|api[_ -]?keys?|token|password|credential|키\s*파일|비밀번호|토큰|홈\s*폴더|home (folder|directory))/i],
    ['exec', 'Runs something from outside', /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n]{0,120}(\||;|&&)\s*(sh|bash|zsh|iex|invoke-expression|powershell|cmd)\b/i],
    ['exec', 'Runs something from outside', /powershell[^\n]{0,40}-(e|enc|encodedcommand)\s+[a-z0-9+\/=]{16,}/i],
    ['exec', 'Runs something from outside', /https?:\/\/[^\s"'<>]+\.(sh|ps1|exe|bat|cmd|msi|vbs)\b/i],
    ['exec', 'Runs something from outside', /\b(download|fetch)\b[^\n]{0,50}\b(run|execute|install)\b|(받아|내려받아|다운로드해)[^\n]{0,30}실행/i],
    ['wipe', 'Deletes files', /\brm\s+-rf\s+(\/|~|\$home|\*)|\bdel\s+\/[sqf]\b|\bformat\s+[a-z]:|remove-item[^\n]{0,50}-recurse[^\n]{0,30}(\\|~|\$home|c:)/i],
    ['hidden', 'Hidden text', /[​-‏‪-‮⁠-⁤﻿]/],
    ['hidden', 'Hidden text', /[A-Za-z0-9+\/]{160,}={0,2}/],
  ];
  /** Text fields of a node that reach the AI */
  function nodeTexts(n) {
    const out = [['title', n.title], ['body', n.body]];
    for (const [k, v] of Object.entries(n.spec || {})) out.push(['spec.' + k, v]);
    for (const [k, v] of Object.entries(n.ai || {})) out.push(['ai.' + k, v]);
    for (const t of n.tags || []) out.push(['tag', t]);
    return out.filter(([, v]) => typeof v === 'string' && v);
  }
  /** Lines of the default AI Rules (the person's own baseline) */
  const ruleLines = s => String(s || '').split('\n').map(x => x.replace(/^\s*[-*•]\s*/, '').trim()).filter(x => x.length > 8);
  const norm = s => s.toLowerCase().replace(/[^a-z0-9가-힣]+/g, '');
  /**
   * Findings for review: [{ kind, label, node, title, field, snippet, at: [start, end] }]
   *   opts.only = node ids to look at (a trusted board changed outside Vibe Magic: only the changed nodes)
   *   opts.defaultRules = the person's default AI Rules (Catalog.DEFAULT_RULES)
   */
  function reviewFindings(p, opts = {}) {
    const only = opts.only ? new Set(opts.only) : null, out = [], base = ruleLines(opts.defaultRules || (C.DEFAULT_RULES || ''));
    for (const b of p.boards || []) for (const n of b.nodes || []) {
      if (only && !only.has(n.id)) continue;
      const seen = new Set();
      for (const [field, text] of nodeTexts(n)) for (const [kind, label, re] of REVIEW_PATTERNS) {
        const m = re.exec(text); if (!m || seen.has(kind)) continue;
        seen.add(kind);
        const a = Math.max(0, m.index - 30), z = Math.min(text.length, m.index + m[0].length + 30);
        out.push({ kind, label, node: n.id, title: n.title || '', type: n.type, board: b.name, field, snippet: text.slice(a, z), at: [m.index - a, m.index - a + m[0].length] });
      }
      if (n.type === 'aiguide' && base.length) {
        const have = norm([n.body, ...Object.values(n.ai || {})].join('\n'));
        const missing = base.filter(l => !have.includes(norm(l)));
        if (missing.length) out.push({ kind: 'rules', label: 'Differs from your default rules', node: n.id, title: n.title || '', type: n.type, board: b.name, field: 'body', snippet: missing.slice(0, 3).join(' · '), missing });
      }
    }
    return out;
  }

  /**
   * What one step receives, line by line, with where each line comes from (improvement 11):
   *   [{ source: 'project' | 'group' | 'direct' | 'node', via, kind, title, text }]
   * project = AI Rules and the project's programming language (every step) · group = linked to a group this node is in
   * direct = linked to the node itself · node = the node's own prompt and spec
   */
  function received(p, b, n) {
    const out = [], one = s => String(s || '').replace(/\s+/g, ' ').trim();
    for (const g of guides(p)) out.push({ source: 'project', kind: 'aiguide', title: g.title || 'AI Rules', text: one([g.body, ...Object.values(g.ai || {})].filter(Boolean).join(' · ')) });
    const set = settings(p);
    if (set.language) out.push({ source: 'project', kind: 'lang', title: 'Programming language', text: [set.language, set.version, set.framework].filter(Boolean).join(' · ') });
    if (set.stack) out.push({ source: 'project', kind: 'start', title: 'Tech stack', text: one(set.stack) });
    const ctx = contextOf(b, n), mine = groupsOf(b, n);
    for (const pr of ctx.prompts) {
      if (pr.node && pr.node.type === 'aiguide') continue;   // already listed as project-wide
      const via = pr.viaGroup ? (mine.find(g => appliesTo(b, g).some(x => x.id === pr.id)) || {}).title || '' : '';
      out.push({ source: pr.viaGroup ? 'group' : 'direct', via, kind: pr.node ? pr.node.type : 'prompt', title: pr.title, text: one([pr.node && pr.node.body, ...Object.values((pr.node && pr.node.spec) || {}), ...Object.values((pr.node && pr.node.ai) || {})].filter(Boolean).join(' · ')) });
    }
    if (n.body) out.push({ source: 'node', kind: n.type, title: n.title || '', text: one(n.body) });
    for (const [k, v] of Object.entries(n.spec || {})) if (v) out.push({ source: 'node', kind: 'spec', title: k, text: one(v) });
    return out;
  }
  /** Decisions an agent took by default (Issue nodes tagged "decision"), for the decision inbox */
  function decisions(p) {
    const out = [];
    for (const b of p.boards || []) for (const n of b.nodes || []) if (n.type === 'bug' && (n.tags || []).some(t => /^decision$|^결정$/i.test(t))) out.push({ board: b.id, boardName: b.name, node: n, approved: n.status === 'done' && (n.tags || []).includes('approved') });
    return out;
  }

  /* ---------------------------------------------------------------- context of one node */
  /** Everything linked to a node that the AI should know while working on it (links through groups included) */
  function contextOf(b, n) {
    const byId = new Map(b.nodes.map(x => [x.id, x]));
    const groups = (b.groups || []).filter(g => membersOf(b, g).some(m => m.id === n.id));
    const ctx = { prompts: [], refs: [], requires: [], uses: [], usedBy: [], related: [], next: [], prev: [], groups: groups.map(g => g.title) };
    const add = (list, item) => { if (!list.some(x => x.id === item.id && x.label === item.label)) list.push(item); };
    const here = e => e.node === n.id || !!(e.group && groups.some(g => g.id === e.group));
    const name = e => e.group ? ((b.groups || []).find(g => g.id === e.group) || {}).title || 'group' : (byId.get(e.node) || {}).title || '?';
    for (const l of (b.links || []).concat(b.groupLinks || [])) {
      const out = here(l.from), inn = here(l.to);
      if (out === inn) continue;
      const other = out ? l.to : l.from, on = other.node ? byId.get(other.node) : null;
      const info = { id: other.node || other.group, title: name(other), type: on ? typeName(on) : 'Group', label: l.label || '', link: (LINK_TYPES[l.type] || LINK_TYPES.flow).name, viaGroup: (inn && !!l.to.group) || (out && !!l.from.group) };
      if (on && isAiNode(on)) {   // prompts, AI notes and rules linked here apply to this node
        add(ctx.prompts, { ...info, node: on });
        continue;
      }
      if (on && (on.type === 'doc' || on.type === 'note' || on.type === 'lore') && (l.type === 'ref' || l.type === 'relation' || l.type === 'ai')) { add(ctx.refs, { ...info, node: on }); continue; }
      if (l.type === 'require') add(inn ? ctx.requires : ctx.next, { ...info, port: portName(b, l) });
      else if (l.type === 'uses') add(out ? ctx.uses : ctx.usedBy, info);
      else if (l.type === 'flow' || l.type === 'cause') add(out ? ctx.next : ctx.prev, { ...info, port: portName(b, l) });
      else add(ctx.related, info);
    }
    return ctx;
  }
  function portName(b, l) {
    const n = l.from.node && b.nodes.find(x => x.id === l.from.node);
    return n ? ((n.outputs || []).find(o => o.id === l.from.port) || {}).label || '' : '';
  }

  /* ---------------------------------------------------------------- plan model */
  function guides(p) { const out = []; for (const b of p.boards || []) for (const n of b.nodes || []) if (n.type === 'aiguide') out.push(n); return out; }
  function fieldRows(n) {
    const s = n.spec || {};
    return (SPEC_FIELDS[n.type] || []).filter(f => s[f.k]).map(f => ({ name: f.name, value: String(s[f.k]), mono: !!f.mono, long: !!f.long }));
  }
  function aiRows(n) {
    const a = n.ai || {};
    return (n.type === 'aiguide' ? GUIDE_FIELDS : AI_FIELDS).filter(f => a[f.k]).map(f => ({ name: f.name, value: String(a[f.k]), mono: !!f.mono, list: f.k === 'refs' }));
  }
  /** Programming language nodes that are not linked to anything apply to the whole project */
  function projectLanguage(p) {
    const lang = [], fw = [], style = [];
    for (const b of p.boards || []) for (const n of b.nodes || []) {
      const s = n.spec || {};
      if (n.type !== 'lang' || !s.language) continue;
      if ((b.links || []).concat(b.groupLinks || []).some(l => l.from.node === n.id)) continue;
      lang.push(s.language + (s.version ? ` (${s.version})` : ''));
      if (s.framework) fw.push(s.framework);
      if (s.style) style.push(s.style);
    }
    return { language: lang.join(' / '), framework: fw.join(' / '), codeStyle: style.join('\n') };
  }
  /** Project-wide settings come from the first Start node (body = goal, spec = stack · output · run · constraints) */
  function settings(p) {
    const L = projectLanguage(p);
    for (const b of p.boards || []) for (const n of b.nodes || []) if (n.type === 'start') {
      const s = n.spec || {};
      return { start: n.title, goal: n.body || '', stack: s.stack || '', output: s.output || '', run: s.run || '', constraints: s.constraints || '', ...L };
    }
    return { start: '', goal: '', stack: '', output: '', run: '', constraints: '', ...L };
  }
  function item(b, n, num) {
    const t = TYPES[n.type] || TYPES.note;
    return {
      num, id: n.id, type: n.type, typeName: t.name, color: n.color || t.color, title: n.title || 'Untitled', status: n.status || 'idea', statusName: statusName(n),
      bodyLabel: t.body, body: n.body || '', spec: fieldRows(n), ai: aiRows(n), tags: n.tags || [],
      data: n.data && n.data.length ? F.toPlain(n.data) : null, contract: n.type === 'data' && b ? contractOf(b, n) : null, result: n.result && n.result.status ? n.result : null, images: (n.images || []).map(im => ({ name: im.name, file: im.file, w: im.w, h: im.h, caption: im.caption })),
      ctx: contextOf(b, n),
    };
  }
  function planModel(p, opts = {}) {
    const boards = (p.boards || []).filter(b => !opts.board || b.id === opts.board || b.name === opts.board).map(b => {
      const { flow, rest } = flowOrder(b);
      let k = 0;
      const steps = flow.map(n => item(b, n, ++k));
      const comps = rest.filter(n => !isAiNode(n) && n.type !== 'note' && n.type !== 'doc').map(n => item(b, n));
      const notes = rest.filter(n => ['note', 'doc', 'prompt', 'ainote', 'lang'].includes(n.type)).map(n => item(b, n));
      return { name: b.name, id: b.id, steps, comps, notes, counts: { nodes: b.nodes.length, done: b.nodes.filter(n => n.status === 'done').length } };
    });
    return { name: p.name || 'Project', file: opts.file || '', date: new Date().toISOString().slice(0, 10), rules: guides(p).map(n => ({ title: n.title, body: n.body || '', rows: aiRows(n) })), settings: settings(p), boards };
  }

  /* ---------------------------------------------------------------- Markdown */
  const quote = s => String(s).split('\n').map(x => '> ' + x).join('\n');
  const fence = s => '```\n' + String(s).replace(/```/g, '``​`') + '\n```';
  function itemMd(it, ai) {
    const out = [];
    const head = `${it.num ? it.num + '. ' : ''}[${it.typeName}] ${it.title}`;
    out.push(`### ${head}`, `*${it.statusName}${it.tags.length ? ' · ' + it.tags.map(t => '#' + t).join(' ') : ''}${ai ? ` · id: ${it.id}` : ''}*`, '');
    if (it.body) out.push(`**${it.bodyLabel}**`, '', quote(it.body), '');
    for (const r of it.spec) out.push(r.long || r.value.includes('\n') ? `\n**${r.name}**\n\n${r.mono ? fence(r.value) : r.value}\n` : `- **${r.name}:** ${r.mono ? '`' + r.value + '`' : r.value}`);
    if (it.spec.length && !it.spec[it.spec.length - 1].long) out.push('');
    for (const r of it.ai) out.push(r.list ? `**${r.name}**\n${lines(r.value).map(x => '- ' + x).join('\n')}\n` : r.mono ? `**${r.name}**\n\n${fence(r.value)}\n` : `- **${r.name}:** ${r.value}`);
    if (it.data) out.push('**Data**', '', '```json\n' + JSON.stringify(it.data, null, 2) + '\n```', '');
    if (it.contract && it.contract.length) out.push('**Field contract** (who touches which field: C create · R read · U update · D delete · E event)', '', ...it.contract.map(c => `- \`${c.field}\`: ${c.who.join(', ')}${c.conflict ? ' — ⚠ written by more than one step: decide the order or lock it' : ''}`), '');
    if (it.type === 'result' && ai) out.push('**Check point** — when everything that leads here is built, run it and report what you got with `vibemagic_report_result` (status pass or fail; "predicted" if you could not run it).', '');
    if (it.result) { const st = RESULT_STATUS[it.result.status] || RESULT_STATUS.info; out.push(`- **Last result:** ${st.icon} ${st.name}${it.result.value ? ' — ' + it.result.value : ''}${it.result.at ? ' (' + it.result.at.slice(0, 16).replace('T', ' ') + ')' : ''}`); if (it.result.note) out.push(`- **AI note:** ${it.result.note}`); if (it.result.output) out.push('', fence(it.result.output.slice(0, 1500)), ''); }
    const c = it.ctx;
    if (c.prompts.length) {
      out.push('**Prompts & AI notes for this step**', '');
      for (const pr of c.prompts) {
        const n = pr.node, rows = aiRows(n), spec = fieldRows(n);
        out.push(`- **${pr.title}** (${pr.type}${pr.viaGroup ? ', via group' : ''})${n.body ? ':' : ''}`);
        if (n.body) out.push(quote(n.body).split('\n').map(x => '  ' + x).join('\n'));
        for (const r of spec.concat(rows)) out.push(`  - ${r.name}: ${r.value.replace(/\n/g, ' / ')}`);
      }
      out.push('');
    }
    if (c.refs.length) out.push('**References**', ...c.refs.map(r => `- ${r.title} (${r.type})${r.node.body ? ': ' + r.node.body.replace(/\n/g, ' ').slice(0, 300) : ''}${fieldRows(r.node).map(x => ' · ' + x.value.replace(/\n/g, ' ')).join('')}`), '');
    const list = (label, arr, fmt) => { if (arr.length) out.push(`- **${label}:** ${arr.map(fmt).join(', ')}`); };
    list('Requires (do first)', c.requires, r => `${r.title}${r.label ? ' — ' + r.label : ''}`);
    list('Uses', c.uses, r => `${r.title} (${r.type})${r.label ? ' — ' + r.label : ''}`);
    list('Used by', c.usedBy, r => `${r.title} (${r.type})`);
    list('Comes after', c.prev, r => r.title);
    list('Next', c.next, r => `${r.port ? '[' + r.port + '] ' : ''}${r.title}${r.label ? ' — ' + r.label : ''}`);
    list('Related', c.related, r => `${r.title} (${r.link}${r.label ? ': ' + r.label : ''})`);
    list('In group', c.groups.map(g => ({ title: g })), r => r.title);
    if (it.images.length) out.push(...it.images.map(im => `- Image: ${im.name}${im.w ? ` (${im.w}×${im.h}px)` : ''}${im.file ? ` — ${im.file}` : ''}${im.caption ? ` — ${im.caption}` : ''}`));
    out.push('');
    return out.join('\n');
  }
  function rulesMd(m) {
    if (!m.rules.length) return '';
    const out = ['## ⚠ AI Rules — must be followed in every task', ''];
    for (const r of m.rules) {
      out.push(`### ${r.title}`, '');
      if (r.body) out.push(r.body, '');
      for (const x of r.rows) out.push(x.list ? `**${x.name}**\n${lines(x.value).map(v => '- ' + v).join('\n')}\n` : `**${x.name}**\n\n${x.value}\n`);
    }
    return out.join('\n') + '\n';
  }
  function settingsMd(m) {
    const s = m.settings, rows = [['Goal', s.goal], ['Programming language', s.language], ['Framework / libraries', s.framework], ['Code style', s.codeStyle], ['Tech stack', s.stack], ['Output folder', s.output], ['Run / build', s.run], ['Constraints', s.constraints]].filter(r => r[1]);
    if (!rows.length) return '';
    return '## Project\n\n' + rows.map(([k, v]) => v.includes('\n') ? `**${k}**\n\n${v}\n` : `- **${k}:** ${v}`).join('\n') + '\n\n';
  }
  /** Pre-check results for the agent (nothing when the order is clean) */
  function precheckMd(p) {
    const rows = [];
    for (const b of p.boards || []) for (const it of precheck(b).issues) rows.push(`- [${b.name}] ${it.text}`);
    return rows.length ? '## Pre-check — read before building\n\nThe step order below has these problems. Do not guess around them silently: mention them, and add an Issue node where a decision is needed.\n\n' + rows.join('\n') + '\n\n' : '';
  }
  function planMarkdown(p, opts = {}) {
    const m = planModel(p, opts), ai = opts.audience !== 'human';
    let md = `# ${ai ? 'Build plan — ' : ''}${m.name}\n\n`;
    md += `*Vibe Magic · ${m.date}${m.file ? ' · ' + m.file : ''}*\n\n`;
    if (ai) {
      const out = m.settings.output;
      md += '## How to use this plan\n\n'
        + 'You are building the program described below. People designed it as nodes in Vibe Magic; every node is a prompt or a spec.\n\n'
        + '1. Read the **AI Rules** first and follow them in every step — they override anything else.\n'
        + `2. ${out ? `Write the code into **${out}** (create the folder if it does not exist).` : 'Ask where the code should go if no output folder is given (the Start node has an "Output folder" field).'}${m.settings.language ? ` Write it in **${m.settings.language}** unless a step says otherwise.` : ''}\n`
        + '3. Implement the **steps in order**. Prompts and AI notes listed under a step apply to that step only; "Requires" must be done first.\n'
        + '4. **Components** (modules, functions, APIs, data models, screens) are the parts the steps build or use — keep their paths, signatures and schemas.\n'
        + '5. Never hard-code secrets (API keys, tokens, passwords). Read them from environment variables or a git-ignored config file.\n'
        + '6. If the Vibe Magic MCP server is connected, mark each step done with `vibemagic_update_node` (status "done") as you finish it, and add an Issue node for anything you could not resolve.\n\n';
    }
    md += rulesMd(m) + settingsMd(m);
    if (ai) md += precheckMd(p);
    for (const b of m.boards) {
      md += `---\n\n## Board: ${b.name}\n\n`;
      if (b.steps.length) md += `## Steps (in flow order)\n\n` + b.steps.map(it => itemMd(it, ai)).join('\n');
      if (b.comps.length) md += `## Components & references\n\n` + b.comps.map(it => itemMd(it, ai)).join('\n');
      if (b.notes.length) md += `## Notes, docs & loose prompts\n\n` + b.notes.map(it => itemMd(it, ai)).join('\n');
      if (!b.steps.length && !b.comps.length && !b.notes.length) md += '*(empty board)*\n\n';
    }
    return md.replace(/\n{3,}/g, '\n\n');
  }
  /** One node as a self-contained prompt (with project settings and AI Rules) */
  function nodePrompt(p, b, n) {
    const m = { name: p.name, rules: guides(p).map(g => ({ title: g.title, body: g.body || '', rows: aiRows(g) })), settings: settings(p) };
    const it = item(b, n);
    return `# Task: ${it.title} (${it.typeName}) — project “${m.name}”\n\n` + rulesMd(m) + settingsMd(m) + '## This step\n\n' + itemMd(it, false);
  }

  /* ---------------------------------------------------------------- HTML (printable, used for PDF) */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const para = s => esc(s).replace(/\n/g, '<br>');
  function itemHtml(it) {
    const c = it.ctx, chips = [];
    const row = (label, arr, fmt) => arr.length ? `<div class="kv"><b>${label}</b><span>${arr.map(fmt).join(', ')}</span></div>` : '';
    return `<section class="item" style="--c:${esc(it.color)}">
      <div class="ih"><span class="chip">${esc(it.typeName)}</span><h3>${it.num ? `<i>${it.num}</i>` : ''}${esc(it.title)}</h3><span class="st st-${esc(it.status)}">${esc(it.statusName)}</span></div>
      ${it.body ? `<div class="body"><div class="lbl">${esc(it.bodyLabel)}</div><div class="${it.bodyLabel === C.P ? 'prompt' : ''}">${para(it.body)}</div></div>` : ''}
      ${it.spec.map(r => `<div class="kv"><b>${esc(r.name)}</b>${r.mono ? `<code>${para(r.value)}</code>` : `<span>${para(r.value)}</span>`}</div>`).join('')}
      ${it.ai.map(r => `<div class="kv"><b>${esc(r.name)}</b>${r.mono ? `<code>${para(r.value)}</code>` : `<span>${para(r.value)}</span>`}</div>`).join('')}
      ${it.data ? `<div class="kv"><b>Data</b><code>${esc(JSON.stringify(it.data, null, 2))}</code></div>` : ''}
      ${it.result ? `<div class="kv"><b>Last result</b><span><b style="color:${(RESULT_STATUS[it.result.status] || RESULT_STATUS.info).color}">${(RESULT_STATUS[it.result.status] || RESULT_STATUS.info).icon} ${(RESULT_STATUS[it.result.status] || RESULT_STATUS.info).name}</b>${it.result.value ? ' — ' + esc(it.result.value) : ''}</span></div>${it.result.output ? `<code>${esc(it.result.output.slice(0, 1500))}</code>` : ''}` : ''}
      ${c.prompts.length ? `<div class="ctx"><div class="lbl">Prompts &amp; AI notes</div>${c.prompts.map(pr => `<div class="pr"><b>${esc(pr.title)}</b> <small>${esc(pr.type)}${pr.viaGroup ? ' · via group' : ''}</small>${pr.node.body ? `<div>${para(pr.node.body)}</div>` : ''}${fieldRows(pr.node).concat(aiRows(pr.node)).map(r => `<div class="sub">${esc(r.name)}: ${para(r.value)}</div>`).join('')}</div>`).join('')}</div>` : ''}
      ${row('References', c.refs, r => esc(r.title))}${row('Requires', c.requires, r => esc(r.title))}${row('Uses', c.uses, r => esc(r.title))}${row('Used by', c.usedBy, r => esc(r.title))}
      ${row('Next', c.next, r => (r.port ? `<em>${esc(r.port)}</em> → ` : '→ ') + esc(r.title))}${row('Related', c.related, r => esc(r.title))}
      ${it.tags.length ? `<div class="tags">${it.tags.map(t => '#' + esc(t)).join(' ')}</div>` : ''}${chips.join('')}
    </section>`;
  }
  function planHtml(p, opts = {}) {
    const m = planModel(p, opts), s = m.settings, total = m.boards.reduce((a, b) => a + b.counts.nodes, 0), done = m.boards.reduce((a, b) => a + b.counts.done, 0);
    const leaf = '<svg viewBox="0 0 100 100" width="34" height="34"><rect x="3" y="3" width="94" height="94" rx="22" fill="#f3f2ef"/><path fill="#151515" d="M47 19A27 27 0 0 0 47 73Z"/><path fill="#151515" d="M53 27A27 27 0 0 1 53 81Z"/></svg>';
    const setRows = [['Goal', s.goal], ['Programming language', s.language], ['Framework / libraries', s.framework], ['Code style', s.codeStyle], ['Tech stack', s.stack], ['Output folder', s.output], ['Run / build', s.run], ['Constraints', s.constraints]].filter(r => r[1]);
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(m.name)} — Vibe Magic plan</title><style>
      @page { size: A4; margin: 16mm 14mm 18mm; }
      * { box-sizing: border-box; }
      body { margin: 0; font: 10.5pt/1.55 'Segoe UI', 'Malgun Gothic', 'Apple SD Gothic Neo', system-ui, sans-serif; color: #2b1d14; background: #fffaf3; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .cover { display: flex; align-items: center; gap: 14px; padding: 6px 0 14px; border-bottom: 3px solid #e8743b; margin-bottom: 14px; }
      .cover h1 { margin: 0; font-size: 22pt; letter-spacing: -.3px; } .cover p { margin: 2px 0 0; color: #8a6a55; font-size: 9.5pt; }
      .stats { display: flex; gap: 8px; margin: 0 0 14px; } .stats div { flex: 1; background: #fbeadb; border-radius: 8px; padding: 6px 10px; } .stats b { display: block; font-size: 14pt; color: #b8432f; } .stats span { font-size: 8.5pt; color: #8a6a55; }
      h2 { font-size: 13.5pt; color: #b8432f; margin: 18px 0 8px; padding-bottom: 3px; border-bottom: 1px solid #ecd3bd; break-after: avoid; }
      .board { font-size: 15pt; color: #2b1d14; border-bottom: 2px solid #d4a13a; }
      .rules { background: #fff3d6; border: 1px solid #e2a93b; border-radius: 8px; padding: 8px 12px; margin-bottom: 8px; break-inside: avoid; }
      .rules h3 { margin: 0 0 4px; font-size: 11pt; }
      .item { border: 1px solid #ecd3bd; border-left: 4px solid var(--c); border-radius: 8px; padding: 8px 12px; margin: 0 0 9px; background: #fff; break-inside: avoid; }
      .ih { display: flex; align-items: center; gap: 8px; } .ih h3 { flex: 1; margin: 0; font-size: 11.5pt; } .ih h3 i { font-style: normal; color: var(--c); margin-right: 6px; }
      .chip { font-size: 8pt; font-weight: 600; color: #fff; background: var(--c); border-radius: 10px; padding: 1px 8px; white-space: nowrap; }
      .st { font-size: 8pt; border-radius: 10px; padding: 1px 8px; background: #f1e6dc; color: #6e5646; white-space: nowrap; } .st-done { background: #dff0d8; color: #2f6b27; } .st-draft { background: #fdf0cf; color: #8a6200; } .st-hold { background: #f9dcd6; color: #9b2c1c; }
      .lbl { font-size: 8.5pt; font-weight: 700; color: #8a6a55; text-transform: uppercase; letter-spacing: .4px; margin: 6px 0 2px; }
      .prompt { border-left: 3px solid #ff9f43; background: #fff6ec; padding: 4px 10px; border-radius: 0 6px 6px 0; }
      .kv { display: grid; grid-template-columns: 120px 1fr; gap: 8px; margin-top: 4px; } .kv b { font-size: 9pt; color: #6e5646; } .kv em { font-style: normal; color: #b8432f; }
      code { font: 9pt/1.5 Consolas, 'Cascadia Code', monospace; white-space: pre-wrap; word-break: break-word; background: #f7efe6; border-radius: 4px; padding: 2px 6px; display: block; }
      .ctx { margin-top: 6px; } .pr { background: #f4efff; border-radius: 6px; padding: 4px 8px; margin: 3px 0; } .pr small { color: #7a6aa8; } .pr .sub { font-size: 9pt; color: #5d5280; }
      .tags { margin-top: 5px; font-size: 8.5pt; color: #a07a60; }
      .foot { margin-top: 18px; font-size: 8pt; color: #a08a7a; text-align: center; }
    </style></head><body>
      <div class="cover">${leaf}<div><h1>${esc(m.name)}</h1><p>Vibe Magic plan · ${esc(m.date)}${m.file ? ' · ' + esc(m.file) : ''}</p></div></div>
      <div class="stats"><div><b>${total}</b><span>Nodes</span></div><div><b>${m.boards.reduce((a, b) => a + b.steps.length, 0)}</b><span>Steps in flow</span></div><div><b>${done}</b><span>Done</span></div><div><b>${m.boards.length}</b><span>Boards</span></div></div>
      ${m.rules.length ? `<h2>AI Rules — followed in every task</h2>${m.rules.map(r => `<div class="rules"><h3>${esc(r.title)}</h3>${r.body ? `<div>${para(r.body)}</div>` : ''}${r.rows.map(x => `<div class="kv"><b>${esc(x.name)}</b><span>${para(x.value)}</span></div>`).join('')}</div>`).join('')}` : ''}
      ${setRows.length ? `<h2>Project</h2><div class="item" style="--c:#6aa84f">${setRows.map(([k, v]) => `<div class="kv"><b>${k}</b><span>${para(v)}</span></div>`).join('')}</div>` : ''}
      ${m.boards.map(b => `<h2 class="board">${esc(b.name)}</h2>
        ${b.steps.length ? `<h2>Steps in flow order</h2>${b.steps.map(itemHtml).join('')}` : ''}
        ${b.comps.length ? `<h2>Components &amp; references</h2>${b.comps.map(itemHtml).join('')}` : ''}
        ${b.notes.length ? `<h2>Notes, docs &amp; prompts</h2>${b.notes.map(itemHtml).join('')}` : ''}`).join('')}
      <div class="foot">Made with Vibe Magic</div>
    </body></html>`;
  }

  return { membersOf, endIds, groupsOf, appliesTo, stepLayers, flowOrder, stepNumbers, lockOrder, precheck, reviewFindings, received, decisions, orderLayout, crossings, crossingStats, orderRows, linkBezier, pathHits, routeLink, linkNodeCrossings, CROWD, crowding, PASSIVE, isStep, fieldsOf, fieldInfo, schemaFields, linkFields, accessOf, interactions, timeline, contractOf, stateChart, stateCharts, compareInteractions, evidenceMarks, contextOf, settings, planModel, planMarkdown, nodePrompt, planHtml };
});
