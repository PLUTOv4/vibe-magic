/* =====================================================================
   Vibe Magic — perspectives on one model (improvements 04 · 05 · 06 · 07 · 10)
   The canvas stays the model. The bar above it switches to views computed from the same data (spec.js):
     Order (steps on topological layers, interactions folded into counts) · Structure (data fields and who touches them)
     Matrix (actors × fields with C/R/U/D, write conflicts) · Time (lanes, messages, joins, replay) · Evidence (code map,
     declared vs found interactions, deviations). A node picked in any view is the selection everywhere.
   ===================================================================== */
'use strict';

const PERSP = [['canvas', 'Canvas', 'grid'], ['order', 'Order', 'layout'], ['structure', 'Structure', 'tData'], ['matrix', 'Matrix', 'blocks'], ['time', 'Time', 'clock'], ['evidence', 'Evidence', 'check']];
const pv = { view: 'canvas', play: null, hint: '', scrolls: {}, scrollBoard: null, rendered: null };
const ACC_NAME = { C: 'Create', R: 'Read', U: 'Update', D: 'Delete', E: 'Event', '·': 'Uses (kind not set)' };

function perspInit() {
  const center = $('#center'); if (!center || $('#persp')) return;
  center.insertAdjacentHTML('beforeend', '<div id="persp"></div><div id="pview" hidden></div>');
  $('#persp').addEventListener('click', e => { const b = e.target.closest('[data-persp]'); if (b) perspSet(b.dataset.persp); });
  $('#pview').addEventListener('click', perspClick);
  perspPanInit($('#pview'));
  if (window.ResizeObserver) new ResizeObserver(() => perspFit()).observe(center);   // window or side panels resized
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => overlayBarsLayout()); for (const id of ['#persp', '#runBar', '#traceBar', '#center']) { const el = $(id); if (el) ro.observe(el); } }
  perspBar();
}
/** The bar: one button per view, and a hint toward the matrix when the canvas is crowded with interactions */
function perspBar() {
  const el = $('#persp'); if (!el) return;
  el.hidden = !S;
  if (!S) return;
  const st = Spec.crossingStats(board()), pct = Math.round(st.interactionShare * 100);
  pv.hint = Spec.crowding(st, Spec.interactions(board()).count);   // 'crowded' · 'interactions' (dot only) · '' (also when the matrix would be empty)
  const why = perspCrowdText(st.canvas.toFixed(2), pct);
  const tip = k => k !== 'matrix' || !pv.hint ? perspTip(k) : pv.hint === 'crowded' ? perspTip(k) + ' — ' + why : perspIxDotText(pct);
  el.innerHTML = PERSP.map(([k, label, icon]) => `<button class="${pv.view === k ? 'on' : ''}" data-persp="${k}" title="${esc(tip(k))}">${ic(icon, 13)}<span>${esc(label)}</span>${k === 'matrix' && pv.hint ? '<i class="pv-dot"></i>' : ''}</button>`).join('')
    + (pv.hint === 'crowded' && pv.view === 'canvas' ? `<span class="pv-hint" title="${esc('Crowded — try the Matrix view')} · ${esc(why)}">${ic('info', 12)}<span class="pv-ht">${esc('Crowded — try the Matrix view')}</span></span>` : '');
  perspFit();
}
/** The replay bar and the trace bar hang under the perspective bar, one under the other, whatever their height
 *  (they wrap to two lines in a narrow window) — so none of the three ever covers another. */
function overlayBarsLayout() {
  const vpEl = $('#viewport'), p = $('#persp'), run = $('#runBar'), tr = $('#traceBar'); if (!vpEl || !p || !run || !tr) return;
  const top0 = vpEl.getBoundingClientRect().top;
  let y = (p.hidden || !p.offsetHeight ? 0 : p.getBoundingClientRect().bottom - top0) + 10;
  run.style.top = y + 'px';
  if (run.offsetHeight) y += run.offsetHeight + 8;
  tr.style.top = y + 'px';
}
/** Keep the bar on one line: when it does not fit, the hint shrinks to its icon (text in the tooltip), then the bar scrolls */
function perspFit() {
  const el = $('#persp'); if (!el || el.hidden) return;
  el.classList.remove('compact');
  if (el.scrollWidth > el.clientWidth + 1) el.classList.add('compact');
}
const perspTip = k => ({ canvas: 'Everything on one canvas (edit here)', order: 'Only the step order, on layers; interactions folded into counts', structure: 'Data fields and who creates, reads, updates or deletes them', matrix: 'Who touches which field — write conflicts stand out', time: 'Lanes, messages and joins in time order; replay step by step', evidence: 'What was really built: code locations, interactions found in the code, deviations' }[k]);
const perspCrowdText = (c, s) => `${c} crossings per link · ${s}% of the links are interactions`;
const perspIxDotText = s => `${s}% of the links are interactions — the Matrix view shows them at a glance`;
function perspSet(v) {
  perspSaveScroll();
  pv.view = v; if (pv.play) { clearInterval(pv.play.t); pv.play = null; }
  const box = $('#pview'); box.hidden = v === 'canvas';
  perspBar();
  if (v !== 'canvas') perspRender();
}
/** Redraw the open view (after edits, selection changes, board switches) */
function perspRender() {
  perspBar();
  const box = $('#pview'); if (!box || box.hidden || !S) return;
  const b = board();
  perspSaveScroll();
  if (pv.scrollBoard !== b.id) { pv.scrollBoard = b.id; pv.scrolls = {}; }   // another board: every view starts at the top left
  box.innerHTML = pv.view === 'order' ? viewOrder(b) : pv.view === 'structure' ? viewStructure(b) : pv.view === 'matrix' ? viewMatrix(b) : pv.view === 'time' ? viewTime(b) : viewEvidence(b);
  pv.rendered = { view: pv.view, board: b.id };
  const sc = box.querySelector('.pv-scroll'), at = pv.scrolls[pv.view];
  if (sc && at) { sc.scrollLeft = at.l; sc.scrollTop = at.t; }
}
/** Remember where each view was scrolled to (per board), before it is redrawn or left */
function perspSaveScroll() {
  const box = $('#pview'), sc = box && box.querySelector('.pv-scroll');
  if (!sc || box.hidden || !pv.rendered || pv.rendered.board !== pv.scrollBoard) return;
  pv.scrolls[pv.rendered.view] = { l: sc.scrollLeft, t: sc.scrollTop };
}

/* ---- drag to move, as on the canvas: middle button or Space + left anywhere; left on empty space, or on a card /
   cell / button after it moved more than 4 px (then that press is not a click). Shift + wheel scrolls sideways. */
function perspPanInit(box) {
  let p = null;
  const end = () => {
    if (!p) return;
    if (p.moved) {   // swallow the click that follows a drag
      const stop = ev => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
    }
    p.sc.classList.remove('panning');
    try { p.sc.releasePointerCapture(p.id); } catch (_) {}
    p = null;
  };
  box.addEventListener('pointerdown', e => {
    const sc = e.target.closest('.pv-scroll'); if (!sc || p) return;
    const mid = e.button === 1, now = mid || (e.button === 0 && ui.space);
    if (!now && e.button !== 0) return;
    if (!mid && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;   // typing / picking keeps its own drag
    if (mid) e.preventDefault();   // no auto-scroll circle
    p = { sc, id: e.pointerId, x: e.clientX, y: e.clientY, l: sc.scrollLeft, t: sc.scrollTop, moved: false, now };
    if (now) { sc.classList.add('panning'); try { sc.setPointerCapture(e.pointerId); } catch (_) {} }
  });
  window.addEventListener('pointermove', e => {
    if (!p || e.pointerId !== p.id) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) > 4) {
      p.moved = true; p.sc.classList.add('panning');
      try { p.sc.setPointerCapture(p.id); } catch (_) {}
      const s = window.getSelection && window.getSelection(); if (s) s.removeAllRanges();
    }
    if (p.moved || p.now) { p.sc.scrollLeft = p.l - dx; p.sc.scrollTop = p.t - dy; }
  });
  window.addEventListener('pointerup', e => { if (p && e.pointerId === p.id) end(); });
  window.addEventListener('pointercancel', e => { if (p && e.pointerId === p.id) end(); });
  window.addEventListener('blur', end);
  box.addEventListener('wheel', e => {
    const sc = e.target.closest('.pv-scroll'); if (!sc || !e.shiftKey || e.deltaX) return;
    sc.scrollLeft += e.deltaY; e.preventDefault();
  }, { passive: false });
}
const selCls = id => ui.sel.has(id) ? ' sel' : '';
const nodeChip = (id, extra = '') => { const n = nodeById(id); if (!n) return ''; return `<span class="pv-node${selCls(id)}" data-pid="${id}" style="--c:${colorOf(n)}">${ic(typeOf(n).icon, 12)}${esc(n.title || 'Untitled')}${extra}</span>`; };

/* ---- 04 Order: layers left → right, step links only, interaction count chips */
function viewOrder(b) {
  // Top to bottom: one row per layer of the plan, so a long chain scrolls down instead of running far to the right
  const o = Spec.orderLayout(b), nums = Spec.stepNumbers(b), W = 230, H = 44, CX = 262, RY = 96, X0 = 70, Y0 = 14;
  if (!o.layers.length) return `<div class="pv-empty">${esc('No steps yet — link nodes with Flow, Triggers or Requires.')}</div>`;
  const P = {}; o.rows.forEach((L, i) => L.forEach((id, j) => { P[id] = { x: X0 + j * CX, y: Y0 + i * RY }; }));
  const w = X0 + Math.max(...o.rows.map(L => L.length)) * CX + 20, h = Y0 + o.rows.length * RY;
  const paths = o.edges.map(e => { const a = P[e.from], c = P[e.to]; if (!a || !c) return '';
    const x1 = a.x + W / 2, y1 = a.y + H, x2 = c.x + W / 2, y2 = c.y - 3, my = (y1 + y2) / 2;
    return `<path class="${ui.sel.has(e.from) || ui.sel.has(e.to) ? 'hl' : ''}" marker-end="url(#pvArr)" d="M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}"/>`; }).join('');
  const rowsHTML = o.rows.map((L, i) => `<div class="pv-layer" style="top:${Y0 + i * RY}px;height:${H}px" title="${esc(L.length > 1 ? 'Steps on one row do not depend on each other' : '')}">${i + 1}</div>`).join('');
  const cards = Object.entries(P).map(([id, p]) => { const n = nodeById(id); if (!n) return ''; const k = o.interact[id] || 0;
    const side = (o.beside[id] || []).map(d => nodeChip(d)).join('');
    return `<div class="pv-card${selCls(id)}" data-pid="${id}" style="left:${p.x}px;top:${p.y}px;width:${W}px;--c:${colorOf(n)}"><span class="n-num">${nums.get(id) || ''}</span>${ic(typeOf(n).icon, 13)}<span class="t" title="${esc(n.title || '')}">${esc(n.title || 'Untitled')}</span>${k ? `<span class="pv-ix" title="${esc(perspIxText(k))}">⇄ ${k}</span>` : ''}</div>`
      + (side ? `<div class="pv-beside" style="left:${p.x}px;top:${p.y + H + 4}px;width:${W}px" title="${esc('Data this step is linked to — data is not a step, so it has no number')}">${side}</div>` : ''); }).join('');
  const st = Spec.crossingStats(b);
  return `<div class="pv-head"><span>${esc(perspOrderHead(o.layers.length, st.canvas.toFixed(2), st.order.toFixed(2)))}</span><span class="pv-sub">${esc('Read from top to bottom. The number on the left is the layer; steps on one row do not depend on each other.')}</span></div>`
    + `<div class="pv-scroll"><div class="pv-stage" style="width:${w}px;height:${h}px">${rowsHTML}<svg class="pv-edges" width="${w}" height="${h}"><defs><marker id="pvArr" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="context-stroke" stroke="none"/></marker></defs>${paths}</svg>${cards}</div></div>`;
}
const perspIxText = k => `${k} interaction link(s) (uses · relation · conflict · ref) — see Matrix or Structure`;
const perspOrderHead = (n, a, c) => `${n} layers · crossings per link: canvas ${a} → order view ${c}`;

/* ---- 05 Structure: each Data Model as a list of fields, with who touches each field */
function viewStructure(b) {
  const m = Spec.interactions(b), datas = b.nodes.filter(n => n.type === 'data');
  if (!datas.length) return `<div class="pv-empty">${esc('No Data Model nodes on this board. Add one and list its fields in Schema (name: type) or Data.')}</div>`;
  // what the page shows, in words, and what the letters mean
  const legend = `<div class="pv-legend"><span class="pv-lg-t">${esc('One card per Data Model. Each row is a field; on the right, the nodes that touch it and how.')}</span>`
    + ['C', 'R', 'U', 'D'].map(k => `<span class="pv-lg"><span class="acc acc-${k}">${k}</span>${esc(ACC_NAME[k])}</span>`).join('') + `<span class="pv-lg"><span class="acc acc-x">·</span>${esc('Uses (kind not set)')}</span></div>`;
  const cards = datas.map(d => {
    const info = Spec.fieldInfo(d), cols = m.cols.filter(c => c.data === d.id), names = [...new Set([...info.map(f => f.name), ...cols.map(c => c.field).filter(Boolean)])];
    const typeOfField = f => (info.find(x => x.name === f) || {}).type || '';
    const row = f => {
      const who = cols.some(c => c.field === f) ? m.rows.map(r => ({ r, c: m.cells[r + '|' + d.id + '|' + f] })).filter(x => x.c) : [];
      const conflict = m.conflicts.find(k => k.data === d.id && k.field === f);
      return `<div class="pv-fr${conflict ? ' bad' : ''}"><div class="pv-fn"><code>${esc(f || 'Whole record (no field set)')}</code>${conflict ? `<span class="pv-warn" title="${esc('More than one node writes this field — decide the order or a lock in the Matrix view')}">${ic('info', 11)}${esc(perspWriters(conflict.writers.length))}</span>` : ''}</div>`
        + `<div class="pv-ft">${esc(typeOfField(f))}</div><div class="pv-who">${who.map(x => `<span class="pv-use">${accBadges(x.c.access)}${nodeChip(x.r)}</span>`).join('') || `<i>${esc('Nobody yet')}</i>`}</div></div>`;
    };
    const rows = [...names, ...(cols.some(c => !c.field) ? [''] : [])];
    return `<div class="pv-data${selCls(d.id)}"><div class="pv-dh" data-pid="${d.id}">${ic('tData', 14)}<b>${esc(d.title || 'Untitled')}</b><span>${esc(perspFieldCount(info.length))}</span></div>`
      + (rows.length ? `<div class="pv-fr head"><div>${esc('Field')}</div><div>${esc('Type')}</div><div>${esc('Touched by')}</div></div>${rows.map(row).join('')}` : `<div class="hint" style="padding:8px 10px">${esc('No fields yet — write them in Schema as “name: type”.')}</div>`)
      + (rows.length && !cols.length ? `<div class="hint" style="padding:6px 10px 2px">${esc('Nothing is linked to this Data Model yet — draw a Uses link from a function or module to it.')}</div>` : '') + '</div>';
  }).join('');
  return `<div class="pv-scroll pv-pad">${legend}<div class="pv-grid">${cards}</div><div class="hint" style="margin-top:10px">${esc('Set how a link touches data on the link itself (inspector: Access and Field) or in its label (reads gold, writes gold). The build plan lists the same field contracts.')}</div></div>`;
}
const perspWriters = n => `${n} writers`;
const perspFieldCount = n => `${n} field(s)`;
const accBadges = a => [...String(a || '·')].map(ch => `<span class="acc acc-${ch === '·' ? 'x' : ch}" title="${esc(ACC_NAME[ch] || '')}">${ch}</span>`).join('');

/* ---- 06 Matrix: actors × fields; a column with two writers is a conflict */
function viewMatrix(b) {
  const m = Spec.interactions(b);
  const leftOut = perspLeftHTML(m);
  if (!m.rows.length) return `<div class="pv-empty">${esc('No Uses / Triggers links between steps and Data Models yet.')}${leftOut}</div>`;
  const colName = c => { const d = nodeById(c.data); return (d ? d.title : '?') + (c.field ? '.' + c.field : ''); };
  const bad = c => m.conflicts.some(k => k.data === c.data && k.field === c.field);
  const head = `<tr><th></th>${m.cols.map(c => `<th class="${bad(c) ? 'bad' : ''}" data-pid="${c.data}"><span>${esc(colName(c))}</span></th>`).join('')}</tr>`;
  const rows = m.rows.map(r => `<tr><th class="rh">${nodeChip(r)}</th>${m.cols.map(c => { const cell = m.cells[r + '|' + c.data + '|' + c.field]; return `<td class="${bad(c) ? 'bad' : ''}${cell && /[CUD]/.test(cell.access) ? ' w' : ''}"${cell ? ` data-link="${cell.links[0]}"` : ''}>${cell ? accBadges(cell.access) : ''}</td>`; }).join('')}</tr>`).join('');
  const conf = m.conflicts.map((k, i) => `<div class="pv-conf"><b>${esc(perspConflictText(colName(k)))}</b><span>${k.writers.map(w => nodeChip(w)).join(' ')}</span><span class="sp"></span><button class="btn" data-mx="order" data-i="${i}" title="${esc('Add a Requires link: the first writer goes before the second')}">${ic('link', 11)}${esc('Set order')}</button><button class="btn" data-mx="lock" data-i="${i}" title="${esc('Add an Issue node that says this field needs a lock')}">${ic('info', 11)}${esc('Mark lock')}</button></div>`).join('');
  return `<div class="pv-scroll pv-pad">${conf ? `<div class="pv-confs">${conf}</div>` : `<div class="hint" style="margin-bottom:8px">${esc('No write conflicts: every field has at most one writer.')}</div>`}<table class="pv-mx">${head}${rows}</table><div class="hint" style="margin-top:8px">${esc('Click a cell to see that link on the canvas.')}</div>${leftOut}</div>`;
}
/** Interaction links the matrix does not show, with the reason (its columns are Data Models and their fields only) */
function perspLeftHTML(m) {
  const a = m.left.nodata.length, c = m.left.fromdata.length;
  if (!a && !c) return '';
  return `<div class="pv-left">${ic('info', 12)}<span>${[a ? esc(perspLeftNoData(a)) : '', c ? esc(perspLeftFromData(c)) : ''].filter(Boolean).join(' · ')}</span></div>`;
}
const perspLeftNoData = n => `Not in the matrix: ${n} interaction link(s) with no Data Model at either end`;
const perspLeftFromData = n => `${n} link(s) that start at a Data Model (they say what the data depends on, not who touches it)`;
const perspConflictText = c => `Write conflict on ${c}`;

/* ---- 07 Time: one lane per actor, messages (Triggers) in time order, joins as sync bars, replay */
function viewTime(b) {
  const t = Spec.timeline(b), charts = Spec.stateCharts(b), chartsHTML = charts.length ? `<div class="pv-states">${charts.map(stateChartHTML).join('')}</div>` : '';
  if (!t.lanes.length && !t.joins.length) return charts.length ? `<div class="pv-scroll pv-pad"><div class="pv-left" style="margin:0 0 12px">${ic('info', 12)}<span>${esc('No Triggers links or joins yet. Link events and steps with Triggers to see them on lanes.')}</span></div>${chartsHTML}</div>` : `<div class="pv-empty">${esc('No Triggers links or joins yet. Link events and steps with Triggers to see them on lanes.')}<div class="pv-left">${ic('info', 12)}<span>${esc('State chart: write the states of a Data Model in its Schema as “state: idle | combat | dead”, and label the Triggers links into it “idle → combat”.')}</span></div></div>`;
  const LH = 56, X0 = 180, DX = 120, steps = Math.max(1, t.layers.length), w = X0 + steps * DX + 60, h = Math.max(1, t.lanes.length) * LH + 40;
  const y = id => t.lanes.indexOf(id) * LH + 30, x = tt => X0 + (tt + 0.5) * DX;
  const cur = pv.play ? pv.play.k : -1;
  const lanes = t.lanes.map(id => { const n = nodeById(id); return `<div class="pv-lane${selCls(id)}" style="top:${y(id) - 14}px" data-pid="${id}"><span style="--c:${n ? colorOf(n) : '#888'}">${esc(n ? n.title : '?')}</span></div>`; }).join('');
  const msgs = t.messages.map(m => { const x1 = x(m.t), y1 = y(m.from), y2 = y(m.to), on = cur >= Math.ceil(m.t); return `<g class="pv-msg${on ? ' on' : ''}"><line x1="${x1}" y1="${y1}" x2="${x1 + 30}" y2="${y2}"/><circle cx="${x1}" cy="${y1}" r="3"/>${m.label ? `<text x="${x1 + 4}" y="${(y1 + y2) / 2 - 4}">${esc(m.label)}</text>` : ''}</g>`; }).join('');
  const bars = t.joins.map(j => { const xx = x(j.layer) - DX / 2; return `<g class="pv-sync" data-pid="${j.node}"><rect x="${xx - 3}" y="10" width="6" height="${h - 20}" rx="3"/><text x="${xx + 8}" y="${h - 10}">${esc(perspJoinText((nodeById(j.node) || {}).title || '?', j.waits.length))}</text></g>`; }).join('');
  const cursor = cur >= 0 ? `<rect class="pv-cursor" x="${x(cur) - DX / 2}" y="0" width="${DX}" height="${h}"/>` : '';
  const noLanes = t.lanes.length ? '' : `<div class="pv-left" style="margin:0 16px 8px">${ic('info', 12)}<span>${esc('No lanes: this board has no Triggers (cause) links or Event nodes. Only the joins of the step order are shown.')}</span></div>`;
  return noLanes + `<div class="pv-head">${pv.play ? `<button class="btn" data-tl="stop">${ic('stop', 11)}${esc('Stop')}</button>` : `<button class="btn primary" data-tl="play">${ic('play', 11)}${esc('Replay in time order')}</button>`}<span>${esc(perspTimeHead(t.lanes.length, t.messages.length, t.joins.length))}</span></div>`
    + `<div class="pv-scroll"><div class="pv-stage" style="width:${w}px;height:${h}px">${lanes}<svg width="${w}" height="${h}" class="pv-tsvg">${cursor}${t.lanes.map(id => `<line class="pv-lline" x1="${X0}" y1="${y(id)}" x2="${w - 20}" y2="${y(id)}"/>`).join('')}${bars}${msgs}</svg></div>${chartsHTML ? `<div class="pv-pad">${chartsHTML}</div>` : ''}</div>`
    + `<div class="hint" style="padding:0 14px 10px">${esc('A sync bar waits until every step leading into it is done.')} ${charts.length ? '' : esc('State chart: write the states of a Data Model in its Schema as “state: idle | combat | dead”, and label the Triggers links into it “idle → combat”.')}</div>`;
}
/** State chart of one Data Model: its states top to bottom, transitions as arrows on the right with what triggers them */
function stateChartHTML(c) {
  const d = nodeById(c.node), PH = 30, GAP = 26, W = 150, y = i => i * (PH + GAP), idx = s => c.states.indexOf(s);
  const h = c.states.length * (PH + GAP) - GAP, entered = new Set(c.transitions.map(t => t.to));
  const pills = c.states.map((s, i) => `<div class="pv-state${entered.has(s) ? ' in' : ''}" style="top:${y(i)}px;width:${W}px;height:${PH}px">${esc(s)}</div>`).join('');
  let lane = 0;
  const arrows = c.transitions.map(t => {
    const by = nodeById(t.by), who = by ? by.title : '?', b2 = idx(t.to);
    if (!t.from) { const yy = y(b2) + PH / 2; return `<g class="pv-tr any" data-pid="${t.by}"><path d="M${W + 150},${yy} L${W + 9},${yy}"/><path class="hd" d="M${W + 9},${yy} l8,-4.5 l0,9 z"/><text x="${W + 156}" y="${yy + 4}">${esc(perspAnyState(who))}</text></g>`; }
    const a = idx(t.from), y1 = y(a) + PH / 2 + (a < b2 ? 6 : -6), y2 = y(b2) + PH / 2 + (a < b2 ? -6 : 6), bow = 34 + (lane++ % 3) * 22 + Math.abs(b2 - a) * 10;
    return `<g class="pv-tr" data-pid="${t.by}"><path d="M${W + 2},${y1} C${W + bow},${y1} ${W + bow},${y2} ${W + 9},${y2}"/><path class="hd" d="M${W + 9},${y2} l8,-4.5 l0,9 z"/><text x="${W + bow * 0.75 + 8}" y="${(y1 + y2) / 2 + 4}">${esc('ϟ ' + who)}</text></g>`;
  }).join('');
  const sw = W + 330;
  return `<div class="pv-sc${selCls(c.node)}"><div class="pv-dh" data-pid="${c.node}">${ic('tData', 14)}<b>${esc(perspStateTitle(d ? d.title : '?'))}</b><span>${esc(c.field)}</span></div>`
    + `<div class="pv-sc-b" style="height:${h}px;width:${sw}px">${pills}<svg width="${sw}" height="${h}">${arrows}</svg></div>`
    + (c.transitions.length ? '' : `<div class="hint" style="padding:0 10px 6px">${esc('No transitions yet — label the Triggers links into this Data Model like “idle → combat”.')}</div>`) + '</div>';
}
const perspStateTitle = n => `${n} · state chart`;
const perspAnyState = n => `ϟ ${n} (from any state)`;
const perspJoinText = (n, k) => `${n} waits for all ${k}`;
const perspTimeHead = (l, m, j) => `${l} lane(s) · ${m} message(s) · ${j} join(s)`;

/* ---- 10 Evidence: code locations, declared vs found interactions, deviations by kind */
function viewEvidence(b) {
  const steps = Spec.flowOrder(b).flow.filter(n => n.type !== 'start'), mapped = steps.filter(n => Array.isArray(n.code) && n.code.length);
  const c = Spec.compareInteractions(b), t = id => nodeChip(id);
  const dev = b.nodes.filter(n => n.type === 'bug' && (n.tags || []).includes('deviation'));
  const byKind = {}; for (const n of dev) { const k = ((n.tags || []).find(x => x.startsWith('deviation:')) || 'deviation:other').slice(10); (byKind[k] = byKind[k] || []).push(n); }
  const affected = n => allLinks(b).filter(l => l.from.node === n.id).map(l => l.to.node).filter(Boolean);
  const onCanvas = c.reported ? `<div class="pv-head"><button class="btn" data-ev="canvas" title="${esc('Draw ✓ ✗ ◇ over the links and nodes of the canvas')}">${ic('grid', 11)}${esc('Show on the canvas')}</button><span>${esc(perspEvHead(c.match.length, c.declaredOnly.length, c.codeOnly.length))}</span></div>` : '';
  return onCanvas + `<div class="pv-scroll pv-pad"><div class="pv-ev">`
    + `<section><h4>${esc(perspMapText(mapped.length, steps.length))}</h4>${steps.map(n => `<div class="pv-er">${nodeChip(n.id)}${(n.code || []).map(x => `<code class="codechip">${esc(x.path + (x.line ? ':' + x.line : ''))}</code>`).join('') || `<i>${esc('not mapped')}</i>`}</div>`).join('') || '<i>—</i>'}</section>`
    + `<section><h4>${esc('Declared interactions vs the code')}</h4>${c.reported ? '' : `<div class="hint">${esc('No report yet — an agent sends one with vibemagic_report_interactions after building.')}</div>`}`
    + c.match.map(x => `<div class="pv-er ok">✓ ${t(x.from)} → ${t(x.to)}</div>`).join('') + (c.reported ? c.declaredOnly.map(x => `<div class="pv-er bad">✗ ${t(x.from)} → ${t(x.to)} <i>${esc('declared only')}</i></div>`).join('') : '')
    + c.codeOnly.map(x => `<div class="pv-er warn">◇ ${t(x.from)} → ${t(x.to)} <i>${esc(x.where || 'in the code only')}</i></div>`).join('') + '</section>'
    + `<section><h4>${esc(perspDevText(dev.length))}</h4>${Object.entries(byKind).map(([k, list]) => `<div class="pv-dk"><b>${esc(k)}</b>${list.map(n => `<div class="pv-er">${nodeChip(n.id)}<span class="pv-arrow">→</span>${affected(n).map(id => nodeChip(id)).join('') || '<i>—</i>'}</div>`).join('')}</div>`).join('') || `<div class="hint">${esc('No deviations reported (vibemagic_diff_plan).')}</div>`}</section>`
    + '</div></div>';
}
const perspEvHead = (a, x, c) => `✓ ${a} · ✗ ${x} · ◇ ${c}`;
const perspMapText = (a, k) => `Code locations · ${a} of ${k} steps mapped`;
const perspDevText = k => `Deviations from the plan · ${k}`;

/* ---- clicks inside a view */
function perspClick(e) {
  const tl = e.target.closest('[data-tl]');
  if (tl) { if (tl.dataset.tl === 'play') timePlay(); else { clearInterval(pv.play.t); pv.play = null; perspRender(); } return; }
  if (e.target.closest('[data-ev="canvas"]')) { CMD.evidence(true); perspSet('canvas'); return; }
  const mx = e.target.closest('[data-mx]');
  if (mx) return matrixAction(mx.dataset.mx, +mx.dataset.i);
  const cell = e.target.closest('[data-link]');
  if (cell) { perspSet('canvas'); clearSel(); ui.selLink = cell.dataset.link; updateSelectionUI(); return; }
  const n = e.target.closest('[data-pid]');
  if (n) { selectOnly(n.dataset.pid); updateSelectionUI(); perspRender(); }
}
function timePlay() {
  const t = Spec.timeline(board());
  pv.play = { k: 0, t: setInterval(() => { if (!pv.play) return; pv.play.k++; if (pv.play.k >= t.layers.length) { clearInterval(pv.play.t); pv.play = null; } perspRender(); }, 900) };
  perspRender();
}
/** Conflict actions: decide the order (Requires link) or mark that the field needs a lock (Issue node) */
function matrixAction(kind, i) {
  const b = board(), k = Spec.interactions(b).conflicts[i]; if (!k) return;
  const [a, c] = k.writers.map(id => nodeById(id)), d = nodeById(k.data);
  pushHistory();
  if (kind === 'order' && a && c) {
    const l = addLinkRaw(a.id, a.outputs[0] && a.outputs[0].id, c.id, 'require');
    if (l) { l.type = 'require'; l.label = l.label || (d ? d.title : '') + (k.field ? '.' + k.field : ''); toast(matrixOrderText(a.title, c.title)); } else { H.undo.pop(); toast('Already linked'); }
  } else if (kind === 'lock' && d) {
    const pos = { x: d.x + (d.w || 250) + 60, y: d.y };
    const n = makeNode('bug', pos.x, pos.y, { title: matrixLockTitle(d.title + (k.field ? '.' + k.field : '')), body: k.writers.map(id => (nodeById(id) || {}).title).join(', '), w: 260 });
    n.tags = ['lock']; b.nodes.push(n);
    b.links.push({ id: uid('l'), from: { node: n.id, port: n.outputs[0].id }, to: { node: d.id }, type: 'ref', label: '' });
    toast('Lock marked with an Issue node');
  }
  changed(); perspRender();
}
const matrixOrderText = (a, c) => `${a} now goes before ${c}`;
const matrixLockTitle = f => `Lock: ${f}`;

// keep the open view in step with the canvas
(function () {
  const orig = updateSelectionUI;
  updateSelectionUI = function () { orig(); if (pv.view !== 'canvas') perspRender(); };
  const origAll = renderAll;
  renderAll = function () { origAll(); perspBar(); if (pv.view !== 'canvas') perspRender(); };
})();
perspInit();
