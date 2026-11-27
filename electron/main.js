// Vibe Magic — Electron main process
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, protocol, safeStorage, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

app.setName('VibeMagic');
app.setAppUserModelId('io.github.vibemagic');

const ROOT = path.join(__dirname, '..');                       // the app folder: src/ electron/ mcp/
/** Vibe Magic's home = the folder with VibeMagic.exe and WorkFlow.
 *  Packaged: <home>\app\VibeMagic.exe → <home>.  From source: the folder above the source folder.  VIBEMAGIC_HOME overrides. */
const HOME = process.env.VIBEMAGIC_HOME ? path.resolve(process.env.VIBEMAGIC_HOME)
  : app.isPackaged ? path.resolve(path.dirname(process.execPath), '..') : path.resolve(ROOT, '..');
const WORKFLOW = path.join(HOME, 'WorkFlow');                  // every project is a .vibemagic.json file in here
const USER = app.getPath('userData');                          // %APPDATA%\VibeMagic
const STATE_FILE = path.join(USER, 'state.json');              // also read by the MCP server
const RECOVERY_FILE = path.join(USER, 'recovery.vibemagic.json');
const MCP_SERVER = path.join(ROOT, 'mcp', 'server.js');
const Trust = require(path.join(ROOT, 'mcp', 'trust.js'));   // which boards are trusted (%APPDATA%\VibeMagic\trust.json)
const KEY_FILE = path.join(USER, 'claude-api.key');              // Claude API key, encrypted with safeStorage (never in WorkFlow or state.json)
/** Default UI language of this build (the build writes "vibemagicLang" into package.json; English otherwise) */
const DEFAULT_LANG = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).vibemagicLang || 'en'; } catch (_) { return 'en'; } })();
const FILTERS = () => [{ name: T('Vibe Magic project', 'Vibe Magic 프로젝트'), extensions: ['json'] }];
const ASSET_DIR = 'vibemagic-assets';                             // original image files, next to the project file
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif' };

// vibemagicasset://img/<relative path> → a file inside the current project's folder. Must be registered before ready.
// vibemagicrun://app/ → the last program made in beginner mode, from memory, only inside its own sandboxed window (prompts/07).
// standard + secure gives the page a normal origin (localStorage works) in an in-memory session that is gone on quit.
protocol.registerSchemesAsPrivileged([
  { scheme: 'vibemagicasset', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'vibemagicrun', privileges: { standard: true, secure: true } },
]);

const argVal = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : ''; };
const captureArg = argVal('capture');                          // dev: screenshot to this PNG and quit
const captureEval = argVal('capture-eval') || (argVal('capture-eval-file') ? fs.readFileSync(argVal('capture-eval-file'), 'utf8') : '');
const captureDelay = +argVal('capture-delay') || 1500;
// dev: window size of a capture (WxH), and a page zoom to lay the UI out as a window wider than the screen allows
const captureSize = (argVal('capture-size').match(/^(\d+)x(\d+)$/) || []).slice(1).map(Number), captureZoom = +argVal('capture-zoom') || 0;
const pdfArg = argVal('export-pdf'), pdfOut = argVal('out');   // headless: project → PDF (used by the MCP server)
if (pdfArg) app.setPath('userData', path.join(os.tmpdir(), 'vibemagic-headless'));   // never share the profile with a running Vibe Magic window

/* ---------------------------------------------------------------- state */
function loadState() {
  const def = { recent: [], lastFile: null, currentFile: null, settings: {}, bounds: null };
  try { return Object.assign(def, JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))); } catch (_) { return def; }
}
let state = loadState();
/** UI language: the user's choice, else the build default. Korean needs the generated src-ko folder. */
function uiLang() { const l = process.env.VIBEMAGIC_LANG || state.lang || DEFAULT_LANG; return l === 'ko' && fs.existsSync(path.join(ROOT, 'src-ko', 'index.html')) ? 'ko' : 'en'; }
const uiDir = () => path.join(ROOT, uiLang() === 'ko' ? 'src-ko' : 'src');
const T = (en, ko) => uiLang() === 'ko' ? ko : en;
function saveState() {
  if (captureArg) return;   // screenshots for docs/tests must not touch the user's settings
  try {
    Object.assign(state, { home: HOME, workflow: WORKFLOW, server: MCP_SERVER, exe: process.execPath, uiLang: uiLang() });
    fs.mkdirSync(USER, { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  } catch (e) { console.error(e); }
}

/* ---------------------------------------------------------------- file helpers */
let win = null, current = null, lastWritten = null, allowClose = false, watchedPath = null;

function writeAtomic(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, text, 'utf8');
  try { fs.renameSync(tmp, p); } catch (_) { fs.writeFileSync(p, text, 'utf8'); try { fs.unlinkSync(tmp); } catch (__) {} }
}
function ensureExt(p) { return /\.json$/i.test(p) ? p : p + '.vibemagic.json'; }
function ensureWorkflow() { try { fs.mkdirSync(WORKFLOW, { recursive: true }); } catch (_) {} }
const safeName = s => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 80) || 'project';
function setCurrent(p) {
  current = p ? path.resolve(p) : null;
  state.currentFile = current;
  if (current) {
    state.lastFile = current;
    state.recent = [current, ...state.recent.filter(x => x.toLowerCase() !== current.toLowerCase())].slice(0, 12);
  }
  saveState();
  watch(current);
}
/** Changes made by other programs (the MCP server, an editor…) are sent to the window, which reloads them live */
function watch(p) {
  if (watchedPath) { fs.unwatchFile(watchedPath); watchedPath = null; }
  if (!p) return;
  watchedPath = p;
  fs.watchFile(p, { interval: 500 }, (cur, prev) => {
    if (cur.mtimeMs === prev.mtimeMs) return;
    let text; try { text = fs.readFileSync(p, 'utf8'); } catch (_) { return; }
    if (text === lastWritten || !text.trim()) return;
    try { JSON.parse(text); } catch (_) { return; }   // half-written; the next tick gets the full file
    lastWritten = text;
    if (win && !win.isDestroyed()) { win.webContents.send('external-change', text); win.webContents.send('trust-change'); }
  });
}
/** Is abs inside base (safe for case and slash differences on Windows)? */
function inside(base, abs) { const r = path.relative(base, abs); return !!r && !r.startsWith('..') && !path.isAbsolute(r); }
/** Copy the images referenced by a project to another folder (Save as to a different folder) */
function copyAssets(text, from, to) {
  from = path.resolve(from); to = path.resolve(to);
  try {
    const pj = JSON.parse(text);
    for (const b of pj.boards || []) for (const nd of b.nodes || []) for (const im of nd.images || []) {
      if (!im.file) continue;
      const a = path.resolve(from, im.file), c = path.resolve(to, im.file);
      if (!inside(from, a) || !inside(to, c)) continue;
      if (fs.existsSync(a) && !fs.existsSync(c)) { fs.mkdirSync(path.dirname(c), { recursive: true }); fs.copyFileSync(a, c); }
    }
  } catch (_) {}
}
function registerAssetProtocol() {
  protocol.handle('vibemagicasset', async req => {
    try {
      if (!current) return new Response('no project', { status: 404 });
      const rel = decodeURIComponent(new URL(req.url).pathname.replace(/^\/+/, ''));
      const base = path.dirname(current), abs = path.resolve(base, rel);
      if (!inside(base, abs)) return new Response('forbidden', { status: 403 });
      const data = await fs.promises.readFile(abs);
      return new Response(data, { headers: { 'content-type': MIME[path.extname(abs).slice(1).toLowerCase()] || 'application/octet-stream', 'access-control-allow-origin': '*', 'cache-control': 'no-cache' } });
    } catch (_) { return new Response('not found', { status: 404 }); }
  });
}
function readProject(p) {
  p = path.resolve(p);
  const text = fs.readFileSync(p, 'utf8');
  lastWritten = text;
  setCurrent(p);
  return { path: p, text };
}
function fileArg(argv) {
  return argv.slice(1).find(a => !a.startsWith('-') && /\.json$/i.test(a) && fs.existsSync(a)) || null;
}
function findVSCode() {
  const cands = [
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft VS Code', 'Code.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft VS Code', 'Code.exe'),
  ];
  return cands.find(c => fs.existsSync(c)) || null;
}
/** "~/x" and "%VAR%\x" → absolute paths (the Output folder field of a Start node may use them) */
function expandPath(p) {
  let s = String(p || '').trim().replace(/^["']|["']$/g, '');
  s = s.replace(/%([^%]+)%/g, (m, k) => process.env[k] ?? m);
  if (/^~(?=$|[\\/])/.test(s)) s = path.join(os.homedir(), s.slice(1));
  return s;
}
let nodeOnPath = null;
function hasNode() {
  if (nodeOnPath === null) { try { nodeOnPath = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['node'], { encoding: 'utf8', windowsHide: true }).status === 0; } catch (_) { nodeOnPath = false; } }
  return nodeOnPath;
}

/* ---------------------------------------------------------------- PDF */
/** Render an HTML document to PDF in a hidden window (the plan HTML comes from src/spec.js) */
async function renderPdf(html) {
  const tmp = path.join(os.tmpdir(), `vibemagic-pdf-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  const w = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { javascript: false, sandbox: true, contextIsolation: true } });
  try {
    await w.loadFile(tmp);
    return await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: 'A4' });
  } finally { w.destroy(); fs.rmSync(tmp, { force: true }); }
}
function planHtmlFor(file) {
  const Spec = require(path.join(uiDir(), 'spec.js'));
  return Spec.planHtml(JSON.parse(fs.readFileSync(file, 'utf8')), { file });
}

/* ---------------------------------------------------------------- window */
function createWindow() {
  // capture mode (dev screenshots): a fixed-size window placed off-screen — hidden windows stop painting
  const b = captureArg ? { width: captureSize[0] || 1480, height: captureSize[1] || 920, x: -20000, y: -20000 } : state.bounds || {};
  win = new BrowserWindow({
    width: b.width || 1480, height: b.height || 920, x: b.x, y: b.y,
    minWidth: 960, minHeight: 600, skipTaskbar: !!captureArg,
    backgroundColor: '#141619', title: 'Vibe Magic', show: false,
    icon: path.join(ROOT, 'src', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: !captureArg },
  });
  if (b.maximized && !captureArg) win.maximize();
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(uiDir(), 'index.html'));
  win.once('ready-to-show', () => { if (!captureArg) win.show(); else { win.showInactive(); win.setPosition(-20000, -20000); } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))) { win.webContents.toggleDevTools(); e.preventDefault(); }
  });
  win.on('close', e => {
    if (!win.isMinimized()) state.bounds = { ...win.getNormalBounds(), maximized: win.isMaximized() };
    saveState();
    if (allowClose) return;
    e.preventDefault();
    win.webContents.send('before-close');
    setTimeout(() => { allowClose = true; if (win && !win.isDestroyed()) win.close(); }, 2500);
  });
  win.on('focus', () => { try { win.flashFrame(false); } catch (_) {} });
  win.on('closed', () => { win = null; });

  if (captureArg) {
    const log = [];
    win.webContents.on('console-message', e => { if (e.level === 'error' || e.level === 'warning') log.push(`${e.level}: ${e.message} (${path.basename(e.sourceId || '')}:${e.lineNumber})`); });
    app.on('before-quit', () => { if (log.length) fs.writeFileSync(captureArg + '.log', log.join('\n')); });
    win.webContents.once('did-finish-load', () => {
      if (captureZoom) win.webContents.setZoomFactor(captureZoom);
      setTimeout(async () => {
        let out = '';
        // dev: show a given HTML file in the beginner-mode run window without asking the API (--capture-run-html=<file>)
        if (argVal('capture-run-html')) { try { await showRun(fs.readFileSync(argVal('capture-run-html'), 'utf8'), 'test'); } catch (e) { console.error(e); } }
        try { if (captureEval) out = await win.webContents.executeJavaScript(captureEval); } catch (e) { out = 'ERROR ' + e.message; }
        setTimeout(async () => {
          win.webContents.invalidate(); await new Promise(r => setTimeout(r, 120));
          const img = await win.webContents.capturePage();
          fs.writeFileSync(captureArg, img.toPNG());
          // dev: what a page inside the run window can reach (--capture-run-eval-file=<js> → <png>.run.txt)
          if (argVal('capture-run-eval-file') && runWin && !runWin.isDestroyed()) { let r; try { r = await runWin.webContents.executeJavaScript(fs.readFileSync(argVal('capture-run-eval-file'), 'utf8')); } catch (e) { r = 'ERROR ' + e.message; } fs.writeFileSync(captureArg + '.run.txt', typeof r === 'string' ? r : JSON.stringify(r, null, 2)); }
          // dev: also a picture of the beginner-mode run window (--capture-run=<png>)
          if (argVal('capture-run') && runWin && !runWin.isDestroyed()) { try { fs.writeFileSync(argVal('capture-run'), (await runWin.webContents.capturePage()).toPNG()); } catch (_) {} }
          if (out !== undefined && out !== '') fs.writeFileSync(captureArg + '.txt', typeof out === 'string' ? out : JSON.stringify(out, null, 2));
          if (captureZoom) win.webContents.setZoomFactor(1);   // Chromium keeps a zoom per origin: never leave one behind
          allowClose = true; app.quit();
        }, captureDelay);
      }, 800);
    });
  }
}

/* ---------------------------------------------------------------- IPC */
const h = (ch, fn) => ipcMain.handle(ch, (e, ...a) => fn(...a));
h('init', () => {
  ensureWorkflow();
  let file = null, recovery = null;
  const arg = fileArg(process.argv);
  const candidate = arg || (state.settings.reopenLast !== false && !captureArg ? state.lastFile : null);
  if (candidate && fs.existsSync(candidate)) { try { file = readProject(candidate); } catch (_) {} }
  if (!file && !captureArg) { try { recovery = fs.readFileSync(RECOVERY_FILE, 'utf8'); } catch (_) {} }
  saveState();
  return { settings: captureArg ? {} : state.settings, recent: state.recent.filter(p => fs.existsSync(p)), file, recovery, version: app.getVersion(), workflow: WORKFLOW, lang: uiLang() };
});
h('open-dialog', async () => {
  ensureWorkflow();
  const r = await dialog.showOpenDialog(win, { title: T('Open project', '프로젝트 열기'), filters: FILTERS(), properties: ['openFile'], defaultPath: WORKFLOW });
  if (r.canceled || !r.filePaths[0]) return null;
  return readProject(r.filePaths[0]);
});
h('open-path', p => readProject(p));
h('save', (p, text) => { if (fs.existsSync(p) && Trust.wasTrusted(p)) Trust.carry(p, text); writeAtomic(p, text); lastWritten = text; if (p !== current) setCurrent(p); return true; });
h('save-as', async (name, text) => {
  ensureWorkflow();
  const r = await dialog.showSaveDialog(win, { title: T('Save project', '프로젝트 저장'), filters: FILTERS(), defaultPath: path.join(current ? path.dirname(current) : WORKFLOW, name) });
  if (r.canceled || !r.filePath) return null;
  const p = ensureExt(r.filePath), oldDir = current ? path.dirname(current) : null;
  const wasOk = !current || Trust.wasTrusted(current);   // save-as keeps the trust of what it copies
  writeAtomic(p, text); lastWritten = text;
  if (wasOk) Trust.trust(p, text, current ? Trust.state(current).excluded : []);
  if (oldDir && path.dirname(p) !== oldDir) copyAssets(text, oldDir, path.dirname(p));
  setCurrent(p); return p;
});
/** New project straight into WorkFlow\<name>.vibemagic.json (a number is added if the name is taken) */
h('create-project', (name, text) => {
  ensureWorkflow();
  const base = safeName(name);
  let p = path.join(WORKFLOW, base + '.vibemagic.json'), i = 2;
  while (fs.existsSync(p)) p = path.join(WORKFLOW, `${base} (${i++}).vibemagic.json`);
  writeAtomic(p, text); lastWritten = text; Trust.trust(p, text); setCurrent(p);   // made here: trusted
  return p;
});
h('list-workflow', () => {
  ensureWorkflow();
  let items = [];
  try {
    items = fs.readdirSync(WORKFLOW, { withFileTypes: true }).filter(e => e.isFile() && /\.json$/i.test(e.name) && !/\.tmp-/.test(e.name))
      .map(e => { const p = path.join(WORKFLOW, e.name), st = fs.statSync(p); return { path: p, mtime: st.mtimeMs, size: st.size }; })
      .sort((a, b) => b.mtime - a.mtime);
  } catch (_) {}
  return { dir: WORKFLOW, items };
});
h('open-workflow', () => { ensureWorkflow(); shell.openPath(WORKFLOW); return true; });
// Original image bytes are stored as vibemagic-assets/<sha1, 16 chars>.<ext> next to the project (each image once)
h('asset-put', (b64, ext) => {
  if (!current) throw new Error('Save the project to a file first');
  const buf = Buffer.from(b64, 'base64');
  const safe = String(ext || 'png').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'png';
  const name = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '.' + safe;
  const dir = path.join(path.dirname(current), ASSET_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const abs = path.join(dir, name);
  if (!fs.existsSync(abs)) fs.writeFileSync(abs, buf);
  return ASSET_DIR + '/' + name;
});
h('save-recovery', text => {
  if (captureArg) return true;
  try { if (text == null) fs.rmSync(RECOVERY_FILE, { force: true }); else { fs.mkdirSync(USER, { recursive: true }); fs.writeFileSync(RECOVERY_FILE, text); } } catch (_) {}
  return true;
});
h('set-settings', s => { if (!captureArg) { state.settings = s; saveState(); } return true; });
h('get-recent', () => state.recent.filter(p => fs.existsSync(p)));
h('remove-recent', p => { state.recent = state.recent.filter(x => x !== p); saveState(); return true; });
h('set-current', p => { setCurrent(p); return true; });
h('reveal', p => { shell.showItemInFolder(p); return true; });
/** Open a file or folder in VS Code (falls back to the default app / Explorer). Folders that don't exist yet are created. */
h('open-in-code', p => {
  const abs = expandPath(p);
  if (!path.isAbsolute(abs)) return false;
  if (!fs.existsSync(abs) && !path.extname(abs)) fs.mkdirSync(abs, { recursive: true });
  const code = findVSCode();
  if (!code) { shell.openPath(abs); return false; }
  spawn(code, [abs], { detached: true, stdio: 'ignore' }).unref();
  return true;
});
h('export-file', async (name, data, enc) => {
  const ext = path.extname(name).slice(1) || 'txt';
  const r = await dialog.showSaveDialog(win, { title: T('Export', '내보내기'), defaultPath: path.join(current ? path.dirname(current) : WORKFLOW, name), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, Buffer.from(data, enc === 'base64' ? 'base64' : 'utf8'));
  return r.filePath;
});
h('export-pdf', async (name, html) => {
  const r = await dialog.showSaveDialog(win, { title: T('Save as PDF', 'PDF로 저장'), defaultPath: path.join(current ? path.dirname(current) : WORKFLOW, name), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, await renderPdf(html));
  shell.openPath(r.filePath);
  return r.filePath;
});
/** Switch the UI language: remembered, then the window reloads in the other language (the renderer saves first) */
h('set-lang', l => { state.lang = l === 'ko' ? 'ko' : 'en'; saveState(); if (win) win.loadFile(path.join(uiDir(), 'index.html')); return uiLang(); });
/* ---------------------------------------------------------------- local AI tools (Result node: "Ask the AI for this result") */
// MCP calls only go from the AI to Vibe Magic, so Vibe Magic cannot hand a question to an AI that is chatting in a terminal.
// Instead it runs the same AI tool once in its non-interactive mode: the question goes in on stdin, the answer comes back
// as text. The tool uses its own login — Vibe Magic stores no keys — and gets no tools, so it only reads and answers.
const ASK_LINE = 'Follow the instructions in the input exactly and reply with only the JSON object.';
const AI_CLIS = [
  { id: 'claude', name: 'Claude Code', cmd: 'claude', args: () => ['-p', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'text', ASK_LINE] },
  { id: 'codex', name: 'Codex', cmd: 'codex', args: out => ['exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '--color', 'never', '-o', out, '-'], lastMessage: true },
  { id: 'gemini', name: 'Gemini CLI', cmd: 'gemini', args: () => ['-p', ASK_LINE] },
];
let aiCliCache = null;
function findAiClis() {
  if (aiCliCache) return aiCliCache;
  aiCliCache = [];
  for (const c of AI_CLIS) {
    const r = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [c.cmd], { encoding: 'utf8', windowsHide: true });
    const found = String(r.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const exe = found.find(p => /\.exe$/i.test(p)) || found.find(p => /\.(cmd|bat)$/i.test(p)) || (process.platform !== 'win32' && found[0]);
    if (exe) aiCliCache.push({ ...c, path: exe });
  }
  return aiCliCache;
}
const aiAsks = new Map();   // request id → { cancel }
function killTree(child) {
  try { if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }); else child.kill(); } catch (_) {}
}
function askAi(id, cliId, prompt) {
  const c = findAiClis().find(x => x.id === cliId);
  if (!c) return Promise.resolve({ ok: false, error: 'not-found' });
  const dir = path.join(os.tmpdir(), 'vibemagic-ask');
  fs.mkdirSync(dir, { recursive: true });
  const outFile = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
  const args = c.args(outFile);
  const env = { ...process.env };
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'ELECTRON_RUN_AS_NODE']) delete env[k];   // a plain, top-level run of the tool
  const q = a => a === '' ? '""' : /[\s"&|<>^()%!]/.test(a) ? '"' + a.replace(/"/g, '""') + '"' : a;
  const child = /\.(cmd|bat)$/i.test(c.path)   // npm shims: run through cmd (the arguments are fixed; the question only goes in on stdin)
    ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + [c.path, ...args].map(q).join(' ') + '"'], { cwd: dir, env, windowsHide: true, windowsVerbatimArguments: true })
    : spawn(c.path, args, { cwd: dir, env, windowsHide: true });
  return new Promise(resolve => {
    let out = '', err = '', done = false;
    const finish = r => {
      if (done) return; done = true; clearTimeout(timer); aiAsks.delete(id);
      try { if (r.ok && c.lastMessage && fs.existsSync(outFile)) r.text = fs.readFileSync(outFile, 'utf8') || r.text; fs.rmSync(outFile, { force: true }); } catch (_) {}
      resolve({ ...r, cli: c.name });
    };
    const timer = setTimeout(() => { killTree(child); finish({ ok: false, error: 'timeout' }); }, 5 * 60 * 1000);
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { if (out.length < 2e6) out += d; });
    child.stderr.on('data', d => { if (err.length < 2e5) err += d; });
    child.on('error', e => finish({ ok: false, error: e.message }));
    child.on('close', code => finish(code === 0 ? { ok: true, text: out } : { ok: false, error: (err || out).trim().split(/\r?\n/).filter(Boolean).slice(-4).join('\n') || 'exit code ' + code }));
    child.stdin.on('error', () => {});
    child.stdin.end(prompt, 'utf8');
    aiAsks.set(id, { cancel: () => { killTree(child); finish({ ok: false, error: 'cancelled' }); } });
  });
}
h('ai-clis', refresh => { if (refresh) aiCliCache = null; return findAiClis().map(({ id, name }) => ({ id, name })); });
/** "Claude API" in a Result node's picker: the same question, sent with the chat's key */
async function askApi(id, prompt) {
  const c = getChat(); if (!c || !c.status().connected) return { ok: false, error: T('Claude API is not connected — connect it in the chat panel', 'Claude API가 연결되지 않았습니다 — 채팅 패널에서 연결하세요'), cli: 'Claude API' };
  const ctrl = new AbortController();
  aiAsks.set(id, { cancel: () => ctrl.abort() });
  try { return { ...(await c.ask(prompt, ctrl.signal)), cli: 'Claude API' }; } finally { aiAsks.delete(id); }
}
h('ai-ask', (id, cli, prompt) => !isTrusted() ? { ok: false, error: REVIEW_LOCK(), cli: String(cli) === 'api' ? 'Claude API' : String(cli) } : String(cli) === 'api' ? askApi(String(id), String(prompt || '').slice(0, 200000)) : askAi(String(id), String(cli), String(prompt || '').slice(0, 200000)));
h('ai-cancel', id => { const a = aiAsks.get(String(id)); if (a) a.cancel(); return true; });
app.on('will-quit', () => { for (const a of [...aiAsks.values()]) a.cancel(); });

/* ---------------------------------------------------------------- Claude API chat (right panel) */
// The key is entered in the chat panel, checked with a real call, encrypted with safeStorage into %APPDATA%\VibeMagic
// and only ever used here in the main process — the window gets "connected" / "not connected", never the key.
let apiKey = null, keyPersisted = true;
const keyStore = {
  get() {
    if (apiKey) return apiKey;
    try { if (fs.existsSync(KEY_FILE) && safeStorage.isEncryptionAvailable()) apiKey = safeStorage.decryptString(fs.readFileSync(KEY_FILE)) || null; } catch (_) { apiKey = null; }
    return apiKey;
  },
  set(k) {
    apiKey = k;
    try { if (!captureArg && safeStorage.isEncryptionAvailable()) { fs.mkdirSync(USER, { recursive: true }); fs.writeFileSync(KEY_FILE, safeStorage.encryptString(k)); keyPersisted = true; return true; } } catch (_) {}
    keyPersisted = false; return false;   // no OS encryption: kept in memory for this run only
  },
  clear() { apiKey = null; try { fs.rmSync(KEY_FILE, { force: true }); } catch (_) {} },
  persisted: () => keyPersisted,
};
/** The project file changed on disk (a chat tool wrote it) → send it to the window now instead of waiting for the file watcher */
function pushProject() {
  if (!current) return;
  let text; try { text = fs.readFileSync(current, 'utf8'); } catch (_) { return; }
  if (text === lastWritten || !text.trim()) return;
  try { JSON.parse(text); } catch (_) { return; }
  lastWritten = text;
  if (win && !win.isDestroyed()) win.webContents.send('external-change', text);
}
let chat = null, chatError = null, chatM = null;
function getChat() {
  if (chat || chatError) return chat;
  try {
    chatM = require(path.join(ROOT, 'mcp', 'model.js'));
    const mcp = require(path.join(ROOT, 'mcp', 'tools.js'))(chatM);
    chat = require('./chat').createChat({
      Anthropic: require('@anthropic-ai/sdk'), M: chatM, mcp, key: keyStore,
      workflow: () => WORKFLOW, currentFile: () => current, trusted: isTrusted, logDir: path.join(USER, 'logs'),
      extraUsage: f => { const b = getBeginner(); return b ? [b.usageAcc(f)] : []; },   // beginner mode is counted in the project total
      forbidden: [ROOT, path.join(HOME, 'Source'), path.join(HOME, 'app'), WORKFLOW, USER],
      emit: ev => {
        if (!win || win.isDestroyed()) return;
        win.webContents.send('chat-event', ev);
        if ((ev.type === 'done' || ev.type === 'approve') && !win.isFocused()) win.flashFrame(true);   // finished / needs an answer: flash the taskbar
      },
      afterEdit: () => pushProject(),
      openProject: () => {   // vibemagic_new_project / vibemagic_open: show that project in the app, then follow the app again
        try { const f = chatM.resolveFile(); if (f && fs.existsSync(f) && (!current || path.resolve(f).toLowerCase() !== current.toLowerCase()) && win) win.webContents.send('open-file', readProject(f)); } catch (_) {}
        chatM.setTarget(current);
      },
    });
  } catch (e) { chatError = e.message; console.error('chat unavailable:', e); }
  return chat;
}
const needChat = () => { const c = getChat(); if (!c) throw new Error('Claude API chat is not available: ' + chatError); return c; };
h('chat-status', () => { const c = getChat(); return c ? { available: true, ...c.status(), models: c.MODELS } : { available: false, error: chatError, connected: false }; });
h('chat-connect', key => needChat().connect(key));
h('chat-disconnect', () => needChat().disconnect());
h('chat-send', opts => needChat().send(opts || {}));
h('chat-stop', sid => needChat().stop(String(sid)));
h('chat-answer', (sid, reqId, ok) => needChat().answer(String(sid), String(reqId), !!ok));
h('chat-sessions', () => needChat().sessions());
h('chat-usage', () => needChat().usage());
h('chat-load', id => needChat().load(String(id)));
h('chat-delete', id => needChat().remove(String(id)));
app.on('will-quit', () => { if (chat) for (const s of chat.sessions()) chat.stop(s.id); });

/* ---------------------------------------------------------------- beginner mode (prompts/07) */
// Same key as the chat, every call here in the main process. The program it makes is untrusted code: it runs only in
// its own window — no Node, no preload, sandboxed, its own in-memory session — loaded from memory (vibemagicrun://app/),
// never written to a file unless the person presses [Save to file].
const Beginner = require('./beginner');
let beginner = null, runWin = null, runDoc = null, runSeq = 0, runSession = null;
function getBeginner() {
  if (beginner) return beginner;
  try {
    beginner = Beginner.createBeginner({
      Anthropic: require('@anthropic-ai/sdk'), key: keyStore, workflow: () => WORKFLOW, currentFile: () => current, trusted: isTrusted,
      Spec: require(path.join(ROOT, 'mcp', 'model.js')).Spec, Trust,
      emit: ev => { if (win && !win.isDestroyed()) win.webContents.send('beginner-event', ev); },
    });
  } catch (e) { console.error('beginner mode unavailable:', e); }
  return beginner;
}
const needBeginner = () => { const b = getBeginner(); if (!b) throw new Error('Beginner mode is not available'); return b; };
/** The session of the run window: serves only the in-memory document, refuses every permission, download and network request */
function runSess() {
  if (runSession) return runSession;
  const ses = session.fromPartition(Beginner.RUN_PARTITION);
  ses.protocol.handle(Beginner.RUN_SCHEME, req => {
    const u = new URL(req.url);
    const pic = /^\/pic\/([0-9a-f]{16})$/.exec(u.pathname), doc = pic ? picDocs.get(pic[1]) : u.pathname === '/' ? runDoc : null;
    if (u.host !== 'app' || doc == null) return new Response('not found', { status: 404 });
    return new Response(doc, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': Beginner.RUN_CSP, 'cache-control': 'no-store' } });
  });
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', e => e.preventDefault());
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(vibemagicrun:|data:|blob:|about:blank)/i.test(d.url) }));
  return (runSession = ses);
}
/** A window that shows AI-made pages stays on them: no new windows (not even in the browser), no other address, no webview */
function lockDown(wc) {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, url) => { if (!String(url).startsWith(Beginner.RUN_URL)) e.preventDefault(); });
  wc.on('will-redirect', (e, url) => { if (!String(url).startsWith(Beginner.RUN_URL)) e.preventDefault(); });
  wc.on('will-attach-webview', e => e.preventDefault());
}
function runWindowOptions(name) {
  const b = state.runBounds || {};
  return {
    width: b.width || 900, height: b.height || 680, x: b.x, y: b.y, minWidth: 320, minHeight: 240,
    title: T(`${name} · running`, `${name} · 실행 중`), backgroundColor: '#ffffff', autoHideMenuBar: true, show: false,
    icon: path.join(ROOT, 'src', 'icon.png'),
    webPreferences: { ...Beginner.RUN_WEB_PREFERENCES },
  };
}
/** Show the program: the same window reloads (like Live Server); position and size are remembered */
async function showRun(html, name) {
  runDoc = html; runSess();
  if (!runWin || runWin.isDestroyed()) {
    runWin = new BrowserWindow({ ...runWindowOptions(name), ...(captureArg ? { x: -20000, y: -20000, skipTaskbar: true } : {}) });
    runWin.setMenu(null);
    const wc = runWin.webContents;
    lockDown(wc);
    runWin.on('page-title-updated', e => e.preventDefault());
    const keep = () => { if (runWin && !runWin.isDestroyed() && !runWin.isMinimized() && !runWin.isMaximized()) { state.runBounds = runWin.getBounds(); } };
    runWin.on('moved', keep); runWin.on('resized', keep);
    runWin.on('close', () => { keep(); saveState(); });
    runWin.on('closed', () => { runWin = null; });
    runWin.once('ready-to-show', () => { if (captureArg) { runWin.showInactive(); } else runWin.show(); });
  } else runWin.setTitle(T(`${name} · running`, `${name} · 실행 중`));
  await runWin.loadURL(Beginner.RUN_URL + '?v=' + (++runSeq));
  if (!runWin.isVisible()) { if (captureArg) runWin.showInactive(); else runWin.show(); }
  else if (!captureArg) runWin.focus();
  // a small picture of the page for the note on the node (the only thing kept after Vibe Magic closes)
  await new Promise(r => setTimeout(r, 900));
  try {
    if (!runWin || runWin.isDestroyed()) return null;
    const img = await runWin.webContents.capturePage();
    const small = img.resize({ width: Math.min(360, img.getSize().width || 360) });
    return getBeginner().saveShot('data:image/jpeg;base64,' + small.toJPEG(72).toString('base64'));
  } catch (_) { return null; }
}
h('beginner-state', () => needBeginner().state());
h('beginner-easy', req => needBeginner().easy(req || {}));
h('beginner-remember', (node, title, body) => needBeginner().remember(node || {}, title, body));
h('beginner-edit', req => needBeginner().edit(req || {}));
h('beginner-explain', req => needBeginner().explain(req || {}));
h('beginner-stop', kind => needBeginner().stop(String(kind)));
h('beginner-usage', () => needBeginner().usage());
h('beginner-run', async req => {
  if (!isTrusted()) return { ok: false, error: 'review', message: REVIEW_LOCK() };
  const b = needBeginner();
  if (!keyStore.get()) return { ok: false, error: 'nokey' };
  const r = await b.run(req || {});
  if (!r.ok) return r;
  const name = current ? path.basename(current).replace(/\.vibemagic\.json$|\.json$/i, '') : 'Vibe Magic';
  const shot = await showRun(r.html, String((req && req.name) || name));
  return { ok: true, bytes: r.bytes, shot };
});
/* ---- before / after pictures of a change (beginner mode): the scene the AI drew is untrusted code too, so it is
   rendered in the same sandbox as a program (no Node, no preload, in-memory session, no network), off screen, in a
   window that is never shown and is destroyed as soon as the frames are taken. Still picture → PNG, a sequence → GIF. */
const picDocs = new Map();   // token → HTML, only while it is being rendered
const wait = ms => new Promise(r => setTimeout(r, ms));
/** NativeImage → { w, h, rgba } at the picture size */
function frameOf(image) {
  const P = Beginner.PICTURE;
  const img = image.getSize().width === P.w ? image : image.resize({ width: P.w, height: P.h });
  const { width: w, height: h } = img.getSize(), b = img.toBitmap(), rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = b[i + 2]; rgba[i + 1] = b[i + 1]; rgba[i + 2] = b[i]; rgba[i + 3] = 255; }   // toBitmap is BGRA
  return { w, h, rgba };
}
/** One scene → { url (PNG, or GIF when it plays), frames } */
async function renderScene(html, animated) {
  const P = Beginner.PICTURE, token = crypto.randomBytes(8).toString('hex');
  picDocs.set(token, html); runSess();
  const w = new BrowserWindow({ width: P.w, height: P.h, useContentSize: true, show: false, frame: false, skipTaskbar: true, focusable: false, webPreferences: { ...Beginner.RUN_WEB_PREFERENCES, offscreen: true } });
  const wc = w.webContents;
  lockDown(wc);
  let last = null; wc.on('paint', (e, dirty, image) => { last = image; });
  try {
    wc.setFrameRate(20);
    await wc.loadURL(`${Beginner.RUN_URL}pic/${token}`);
    if (!animated) {
      await wait(P.settle);
      const img = last || await wc.capturePage();
      return { url: 'data:image/png;base64,' + (img.getSize().width === P.w ? img : img.resize({ width: P.w, height: P.h })).toPNG().toString('base64'), frames: [frameOf(img)] };
    }
    const frames = [];
    for (let i = 0; i < P.frames; i++) { await wait(P.every); if (last) frames.push(frameOf(last)); }
    if (!frames.length) frames.push(frameOf(await wc.capturePage()));
    return { url: 'data:image/gif;base64,' + require('./gif').encodeGif(frames, { delay: Math.round(P.every / 10), hold: P.hold }).toString('base64'), frames };
  } finally { picDocs.delete(token); if (!w.isDestroyed()) w.destroy(); }
}
/** The two scenes, at the same time → { kind: 'png' | 'gif', before, after, diff } — diff: the largest share of pixels
 *  that differ between the two at the same moment (0 = they show the same thing, which is of no use to anyone) */
async function renderPicture(beforeHtml, afterHtml, animated) {
  const [a, b] = await Promise.all([renderScene(beforeHtml, animated), renderScene(afterHtml, animated)]);
  let diff = 0;
  for (let i = 0; i < Math.max(a.frames.length, b.frames.length); i++) diff = Math.max(diff, Beginner.frameDiff(a.frames[Math.min(i, a.frames.length - 1)], b.frames[Math.min(i, b.frames.length - 1)]));
  return { kind: animated ? 'gif' : 'png', before: a.url, after: b.url, diff };
}
h('beginner-picture', async req => {
  if (!isTrusted()) return { ok: false, error: 'review' };
  const b = needBeginner(), id = String((req && req.id) || '');
  // Pictures that come out the same are never shown: one more try (stronger model, told what went wrong), then give up
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await b.picture({ ...(req || {}), retry: attempt > 0 });
    if (!r.ok && r.error !== 'same') return r;
    if (r.ok) {
      let pic; try { pic = await renderPicture(r.before, r.after, r.animated); } catch (e) { return { ok: false, error: 'render', message: String(e.message || e).slice(0, 200) }; }
      if (pic.diff >= Beginner.PICTURE.minDiff) { const out = { kind: pic.kind, before: pic.before, after: pic.after }; b.holdPicture(id, out); return { ok: true, ...out, tries: attempt + 1 }; }
    }
  }
  return { ok: false, error: 'same' };
});
h('beginner-picture-keep', id => needBeginner().keepPicture(String(id)));
h('beginner-picture-drop', id => needBeginner().dropPicture(String(id)));
h('beginner-picture-get', id => needBeginner().getPicture(String(id)));
h('beginner-focus-run', () => { if (!runWin || runWin.isDestroyed()) return false; if (runWin.isMinimized()) runWin.restore(); runWin.show(); runWin.focus(); return true; });
h('beginner-save-run', async () => {
  const d = getBeginner() && getBeginner().lastDoc(); if (!d) return null;
  const base = (current ? path.basename(current).replace(/\.vibemagic\.json$|\.json$/i, '') : 'program') + '.html';
  const r = await dialog.showSaveDialog(win, { title: T('Save the program as a file', '프로그램을 파일로 저장'), defaultPath: path.join(app.getPath('documents'), base), filters: [{ name: 'HTML', extensions: ['html'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, d.html, 'utf8');
  return r.filePath;
});
app.on('will-quit', () => { if (beginner) for (const k of ['easy', 'edit', 'run']) beginner.stop(k); runDoc = null; });

/* ---------------------------------------------------------------- review mode (improvement 12) */
/** Trust of the project open in the app: trusted · changed (outside Vibe Magic: these nodes) · external (made elsewhere) */
const trustNow = () => current ? Trust.state(current) : { state: 'none', changed: [], excluded: [] };
const isTrusted = () => !current || Trust.state(current).state === 'trusted';
h('trust-state', () => ({ ...trustNow(), file: current }));
/** The person reviewed the board: trust it all, or all but these nodes (they are left out of every plan) */
h('trust-set', (mode, excluded) => {
  if (!current) return trustNow();
  Trust.trust(current, fs.readFileSync(current, 'utf8'), mode === 'except' ? (Array.isArray(excluded) ? excluded.map(String) : []) : []);
  return trustNow();
});
const REVIEW_LOCK = () => T('Review mode: this board was made elsewhere or changed outside Vibe Magic. Review it and choose Trust before an AI works on it.', '검토 모드: 다른 곳에서 만들었거나 Vibe Magic 밖에서 바뀐 보드입니다. AI에게 맡기기 전에 검토하고 [신뢰]를 고르세요.');
h('mcp-info', () => ({ lang: uiLang(), server: MCP_SERVER, exe: app.isPackaged ? process.execPath : null, node: hasNode(), workflow: WORKFLOW, state: STATE_FILE, current }));
h('close-now', () => { allowClose = true; if (win) win.close(); return true; });
h('quit', () => { if (win) win.close(); return true; });

/* ---------------------------------------------------------------- lifecycle */
if (pdfArg) {
  // Headless: VibeMagic.exe --export-pdf=<project.json> --out=<file.pdf>
  app.whenReady().then(async () => {
    try { fs.writeFileSync(pdfOut || pdfArg.replace(/(\.vibemagic)?\.json$/i, '') + '.pdf', await renderPdf(planHtmlFor(path.resolve(pdfArg)))); app.exit(0); }
    catch (e) { console.error(e.message); app.exit(1); }
  });
} else if (!captureArg && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const f = fileArg(argv);
    if (f) { try { win.webContents.send('open-file', readProject(f)); } catch (_) {} }
  });
  app.whenReady().then(() => { ensureWorkflow(); registerAssetProtocol(); createWindow(); });
  app.on('window-all-closed', () => app.quit());
}
