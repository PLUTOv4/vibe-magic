// Vibe Magic — a small GIF89a encoder (no dependencies) for the before / after pictures of beginner mode (prompts/07).
//   encodeGif(frames, { delay, hold }) → Buffer
//   frames: [{ w, h, rgba: Uint8Array (r g b a per pixel) }], all the same size · delay / hold in 1/100 s
// One palette for the whole picture (the most used colours, 5 bits per channel — these are flat drawings, not photos),
// frames that repeat are folded into one longer frame, plain LZW, loops forever.
'use strict';

/** The most used colours of all frames → { palette: Uint8Array(256 * 3), lut: Int16Array(32768) (15-bit colour → index) } */
function buildPalette(frames) {
  const count = new Uint32Array(32768), sr = new Float64Array(32768), sg = new Float64Array(32768), sb = new Float64Array(32768);
  for (const f of frames) {
    const d = f.rgba;
    for (let i = 0; i < d.length; i += 4) { const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3); count[k]++; sr[k] += d[i]; sg[k] += d[i + 1]; sb[k] += d[i + 2]; }
  }
  const used = []; for (let k = 0; k < 32768; k++) if (count[k]) used.push(k);
  used.sort((a, b) => count[b] - count[a]);
  const top = used.slice(0, 256), palette = new Uint8Array(768), lut = new Int16Array(32768).fill(-1);
  top.forEach((k, i) => { palette[i * 3] = Math.round(sr[k] / count[k]); palette[i * 3 + 1] = Math.round(sg[k] / count[k]); palette[i * 3 + 2] = Math.round(sb[k] / count[k]); lut[k] = i; });
  const n = Math.max(1, top.length);
  for (const k of used.slice(256)) {   // rarer colours go to the nearest palette colour
    const r = sr[k] / count[k], g = sg[k] / count[k], b = sb[k] / count[k];
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { const dr = r - palette[i * 3], dg = g - palette[i * 3 + 1], db = b - palette[i * 3 + 2], dd = dr * dr * 2 + dg * dg * 4 + db * db; if (dd < bd) { bd = dd; best = i; } }
    lut[k] = best;
  }
  return { palette, lut };
}
function indexFrame(f, lut) {
  const d = f.rgba, out = new Uint8Array(f.w * f.h);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) out[p] = lut[((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3)];
  return out;
}
/** GIF LZW: palette indexes → code stream bytes (minimum code size 8) */
function lzw(indexes, min = 8) {
  const clear = 1 << min, eoi = clear + 1, out = [];
  let size = min + 1, next = eoi + 1, cur = 0, bits = 0, table = new Map();
  const emit = c => { cur |= c << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; } };
  emit(clear);
  let prefix = indexes[0];
  for (let i = 1; i < indexes.length; i++) {
    const k = indexes[i], key = (prefix << 8) | k, v = table.get(key);
    if (v !== undefined) { prefix = v; continue; }
    emit(prefix);
    if (next === 4096) { emit(clear); next = eoi + 1; size = min + 1; table = new Map(); }
    else { if (next >= (1 << size)) size++; table.set(key, next++); }
    prefix = k;
  }
  emit(prefix); emit(eoi);
  if (bits > 0) out.push(cur & 255);
  return out;
}
function encodeGif(frames, opts = {}) {
  if (!frames || !frames.length) throw new Error('no frames');
  const w = frames[0].w, h = frames[0].h, delay = opts.delay || 20, hold = opts.hold || 0;
  const { palette, lut } = buildPalette(frames);
  // identical frames in a row become one frame shown longer
  const list = [];
  for (const f of frames) {
    if (f.w !== w || f.h !== h) throw new Error('frames differ in size');
    const ix = indexFrame(f, lut), last = list[list.length - 1];
    if (last && Buffer.compare(Buffer.from(last.ix.buffer), Buffer.from(ix.buffer)) === 0) last.delay += delay; else list.push({ ix, delay });
  }
  list[list.length - 1].delay += hold;
  const out = [];
  const u16 = v => { out.push(v & 255, (v >> 8) & 255); };
  for (const c of 'GIF89a') out.push(c.charCodeAt(0));
  u16(w); u16(h); out.push(0xf7, 0, 0);                         // global colour table, 256 entries
  for (let i = 0; i < 768; i++) out.push(palette[i]);
  out.push(0x21, 0xff, 11); for (const c of 'NETSCAPE2.0') out.push(c.charCodeAt(0)); out.push(3, 1, 0, 0, 0);   // loop forever
  for (const f of list) {
    out.push(0x21, 0xf9, 4, 0); u16(Math.min(65535, f.delay)); out.push(0, 0);   // graphic control: delay
    out.push(0x2c); u16(0); u16(0); u16(w); u16(h); out.push(0);                  // image descriptor
    out.push(8);
    const data = lzw(f.ix);
    for (let i = 0; i < data.length; i += 255) { const n = Math.min(255, data.length - i); out.push(n); for (let j = 0; j < n; j++) out.push(data[i + j]); }
    out.push(0);
  }
  out.push(0x3b);
  return Buffer.from(out);
}

module.exports = { encodeGif, lzw, buildPalette };
