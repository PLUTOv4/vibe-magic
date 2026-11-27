// Vibe Magic — built-in Claude API chat (main process only; the API key never leaves this process)
// The chat replaces the MCP round trip: Claude calls the same 24 tools from mcp/tools.js directly inside the app,
// plus file / command tools that work only in the project's output folder (agent-tools.js).
//   createChat(o) → { status, connect, disconnect, send, stop, answer, sessions, load, remove, ask }
// Events to the window: start · routing · model · text · tool (prep → input → run → done) · file · command · approve ·
//   approved · progress · proposals · card · notice · error · done
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { apiTool, runTool, createFsTools, resolveRoot, validate } = require('./agent-tools');
const Pricing = require('./pricing');

const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const ROUTER = 'claude-haiku-5-5', FALLBACK = 'claude-sonnet-5-5';
// Depth is set with effort only: these models reject thinking: disabled / budget_tokens, and tool_choice any/tool.
// "Auto" effort follows this table; a level picked in the panel wins over it.
const EFFORT = { 'claude-opus-5-5': 'high', 'claude-sonnet-5-5': 'medium', 'claude-haiku-5-5': 'low' };
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const APPROVE = ['ask', 'session', 'always'];
const MAX_TURNS = 60;
// Output limit of the main chat loop (thinking counts too) — just under the models' 128K maximum. Other calls keep theirs.
const MAX_OUTPUT = 127000;
// When an answer is cut off at MAX_OUTPUT: how many times one request continues by itself, by approval mode
const CONTINUE_LIMIT = { ask: 0, session: 3, always: 10 };
const CONTINUE_TEXT = 'Your answer was cut off at the length limit. Continue from where you stopped. The cut-off file write was NOT run — write that file again in smaller pieces (fs_write up to about 20 KB, then fs_edit to append the rest).';
/** Tools that change a project file (the app reloads it right after) */
const EDITS = new Set(['vibemagic_add_nodes', 'vibemagic_update_node', 'vibemagic_link', 'vibemagic_delete', 'vibemagic_set_data', 'vibemagic_define_object', 'vibemagic_add_image', 'vibemagic_report_result', 'vibemagic_add_board', 'vibemagic_group', 'vibemagic_update_group', 'vibemagic_duplicate_group']);
/** Tools that only read (the "find thin spots" analysis gets nothing else, so it cannot change the board) */
const READ_TOOLS = ['vibemagic_status', 'vibemagic_ai_rules', 'vibemagic_build_plan', 'vibemagic_read_board', 'vibemagic_search', 'vibemagic_list_projects'];
/** What applying approved fixes may use (each checked against the approved nodes) */
const APPLY_TOOLS = ['vibemagic_update_node', 'vibemagic_set_data', 'vibemagic_link', 'vibemagic_add_nodes'];
// Preserved thinking: a thinking block is bound to the system prompt, the tool set and every earlier message of the
// conversation it was made in. So every request of a session sends the SAME system and the SAME full tool list;
// what a step may use is enforced in code when a tool is run (gate), and changing context goes into the user message.
const BINDING_BETA = 'thinking-binding-controls-2026-08-01';
// Adaptive is what opus / sonnet / haiku 5.5 already do when thinking is omitted; drop_block is only a safety net —
// a block that fails the conversation check is dropped (and logged) instead of failing the request with a 400.
const THINKING = { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } };
const DENY_READ = 'Not run: only the read tools can be used in this step (thin-spot analysis), so nothing on the board or on disk can change. Use vibemagic_status, vibemagic_ai_rules, vibemagic_build_plan, vibemagic_read_board, vibemagic_search or vibemagic_list_projects.';
const DENY_APPLY = 'Not run: applying approved fixes may only use the read tools and vibemagic_update_node / vibemagic_set_data / vibemagic_link / vibemagic_add_nodes on the approved nodes. Do not write files or run commands in this step.';
const DENY_REVIEW = 'Not run: the board is in review mode (not trusted), so writing files and running commands are locked. The person can press [Trust] on the board to unlock them.';
const PRUNED_TEXT = '(This response was cut off before any visible text.)';

const CHAT_RULES = [
  '',
  'You are the chat assistant built into the Vibe Magic app. The person is looking at the board while you work: every vibemagic_* edit shows up on the canvas immediately.',
  'Reply in the language the person writes in. Keep replies short; say what you changed.',
  'When "file" is omitted, the tools use the project that is open in the app — usually what the person means.',
  'Writing code (BUILD): follow the build order above (vibemagic_status → vibemagic_build_plan → implement each step → vibemagic_update_node status "done" → vibemagic_report_result on the Result nodes, by "Claude API"). '
    + 'Use fs_list / fs_read / fs_write / fs_edit for files and run_command for commands. They work only inside the Start node\'s output folder; paths are relative to it. '
    + 'If there is no output folder, ask the person to set one first (Start node → Output folder) instead of guessing.',
  'run_command needs the person\'s approval unless they turned on automatic approval. If they decline, do not retry the same command.',
  'Write big files in pieces: at most about 20 KB per fs_write call, then append the rest with fs_edit. Long single tool inputs can be cut off at the length limit.',
  'Do big tasks step by step: do not try to design everything in one go before acting — implement a part, leave the result (files, node status), then go on.',
  'When you finish a task, end with one clear sentence that it is done, and name what is left (for example the Issue nodes you added, by title) — or say that nothing is left.',
  'Notes from the app (the project open in the app, review mode) come at the start of a user message, in [App note] lines. The latest note is what holds now.',
  'A tool call the current step does not allow comes back as an error that starts with "Not run:" — do not retry it in this step.',
].join('\n');

const BUILD_PROMPT = [
  'Implement this project now, from its nodes. Do not ask me anything before you start.',
  'Follow the BUILD order exactly: vibemagic_status → vibemagic_build_plan → implement the steps one by one, in order, in the output folder (fs_write / fs_edit / run_command) → after each step, vibemagic_update_node with status "done" and evidence (what you ran or produced: tests, output, file) → when the steps linked into a Result node are built, vibemagic_report_result on it (by "Claude API").',
  'If the build plan starts with a Pre-check section, mention those problems in your answer and add an Issue node where a decision is needed.',
  'When the steps are built, report back before you finish: vibemagic_map_code for each built step (where it is in the code), vibemagic_report_interactions for the calls / reads / writes in the code, and vibemagic_diff_plan for every way the code departs from the plan.',
  'Use only what the nodes, specs, prompts and AI Rules say. If a step lacks information you would need, do not guess or invent it: add an Issue node (type "bug", after that step) that says exactly what is missing, leave that step not done, and go on with the next step.',
  'Work step by step: write one file at a time rather than many files in one call.',
  'At the end, say clearly that the build is finished, how many steps are done, and which Issue nodes are left.',
].join('\n');
const REINFORCE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['node', 'problem', 'proposal'],
        properties: {
          node: { type: 'string', description: 'The node title exactly as on the board (or its id)' },
          problem: { type: 'string', description: 'What is missing or too thin, one sentence' },
          proposal: { type: 'string', description: 'The concrete change to make (text to add, spec field and value, link to add), one or two sentences' },
        },
      },
    },
  },
};
const reinforcePrompt = lang => [
  'Review the whole project for thin spots before it is built. Read it with the tools (vibemagic_status, vibemagic_read_board for every board, vibemagic_build_plan). You cannot change anything in this step.',
  'Look for: nodes whose body is empty or too short to build from; empty required spec fields (for example a Function without a signature, an API without a method/path, a Data Model without fields, a Start node without an output folder or stack); nodes that are not linked to anything although they should be part of the flow; Result nodes without an expected result; steps whose inputs or outputs are unclear.',
  'For each finding give the node, the problem, and a concrete proposal (the actual text / value / link to add). At most 12 findings, the most important first. Ignore notes, docs and AI Rules nodes. If nothing is thin, return an empty list.',
  `Write "problem" and "proposal" in ${lang === 'ko' ? 'Korean' : 'English'}. Reply with only the JSON object.`,
].join('\n');
const applyPrompt = items => [
  'Apply exactly these approved changes to the board, and nothing else:',
  ...items.map((x, i) => `${i + 1}. Node "${x.node}": ${x.proposal}`),
  'Use vibemagic_update_node / vibemagic_set_data, or vibemagic_link / vibemagic_add_nodes when a change asks for a link or a new node next to the approved one. Do not touch any other node. Do not write files or run commands.',
  'Finish with one sentence that the changes are applied.',
].join('\n');

const ROUTE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['level', 'reason'],
  properties: { level: { type: 'string', enum: ['simple', 'normal', 'complex'] }, reason: { type: 'string', description: 'One short sentence in the language of the request' } },
};
const ROUTE_PROMPT = 'Classify how hard this request to an assistant inside a node-based planning app is.\n'
  + '- simple: a lookup, a short question, reading the board, a tiny one-node change\n'
  + '- normal: ordinary node editing (add / update / link / delete a few nodes, groups, data)\n'
  + '- complex: planning a whole program or story, architecture / design, many steps, writing code (build), or several tools in sequence\n'
  + 'Request:\n';
const LEVEL_MODEL = { simple: 'claude-haiku-5-5', normal: 'claude-sonnet-5-5', complex: 'claude-opus-5-5' };

const safeName = s => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 80) || 'project';
const isId = s => /^[a-z0-9-]{6,64}$/i.test(String(s || ''));
/** A finished string value of one of these keys in a partial JSON text (to show "Writing file: src/a.js" while it streams) */
function peek(buf) {
  const m = /"(path|command|node|title|name)"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(buf);
  if (!m) return null;
  try { return { key: m[1], value: JSON.parse('"' + m[2] + '"').slice(0, 160) }; } catch (_) { return null; }
}
/** Steps of a build plan (vibemagic_build_plan text): "### 3. [Function] greet" + "*… · id: n123*" */
function planSteps(md) {
  const out = [], re = /^### (\d+)\. \[[^\]\n]*\] ([^\n]*)\n\*[^\n]*· id: ([\w-]+)\*/gm;
  let m; while ((m = re.exec(md))) out.push({ title: m[2].trim(), id: m[3] });
  return out;
}
/** The person's own text of a user message: the string, or the last text block after [App note] blocks (null for tool results) */
function userText(m) {
  if (!m || m.role !== 'user') return null;
  if (typeof m.content === 'string') return m.content;
  if (!Array.isArray(m.content) || m.content.some(b => b.type === 'tool_result')) return null;
  const t = m.content.filter(b => b.type === 'text');
  return t.length ? t[t.length - 1].text : null;
}
/** Hash of what a thinking block is bound to besides the messages: the system string and the tool set (sorted by name) */
function fingerprint(system, tools) {
  const sorted = [...tools].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return crypto.createHash('sha256').update(JSON.stringify([system, sorted])).digest('hex').slice(0, 32);
}
/** Remove every thinking / redacted_thinking block (text, tool calls and results stay). An assistant message left empty
 *  gets a short text block so the user / assistant order stays valid. → how many blocks were removed */
function pruneThinking(messages) {
  let n = 0;
  for (const m of messages) {
    if (m.role !== 'assistant' || !Array.isArray(m.content)) continue;
    const kept = m.content.filter(b => b.type !== 'thinking' && b.type !== 'redacted_thinking');
    if (kept.length === m.content.length) continue;
    n += m.content.length - kept.length;
    m.content = kept.length ? kept : [{ type: 'text', text: PRUNED_TEXT }];
  }
  return n;
}

/**
 * o = {
 *   Anthropic        — the SDK module (@anthropic-ai/sdk)
 *   M, mcp           — mcp/model.js and createTools(M) ({ TOOLS, instructions })
 *   workflow()       — the WorkFlow folder (chats are saved in WorkFlow\chats)
 *   currentFile()    — the project open in the app (or null)
 *   forbidden        — folders the file tools must never touch
 *   key              — { get(), set(key) → persisted?, clear() }
 *   emit(ev)         — event to the window ({ sid, type, … })
 *   afterEdit(name)  — a tool changed a project file (the app reloads it)
 *   openProject(f)   — vibemagic_new_project / vibemagic_open picked another project
 * }
 */
function createChat(o) {
  const SDK = o.Anthropic.default || o.Anthropic;
  const running = new Map();     // session id → { ctrl, approvals: Map }
  let client = null, clientKey = null;
  const api = () => {
    const k = o.key.get();
    if (!k) { const e = new Error('Not connected — enter an API key first'); e.kind = 'nokey'; throw e; }
    if (k !== clientKey) { client = new SDK({ apiKey: k, maxRetries: 2, timeout: 10 * 60 * 1000 }); clientKey = k; }
    return client;
  };

  /* ---------------------------------------------------------------- key */
  const status = () => ({ connected: !!o.key.get(), persisted: o.key.persisted ? o.key.persisted() : true });
  /** Check the key with a light real call (list one model), then keep it */
  async function connect(key) {
    key = String(key || '').trim();
    if (!key) return { ok: false, error: 'empty', message: 'Enter an API key' };
    try {
      const c = new SDK({ apiKey: key, maxRetries: 1, timeout: 20000 });
      await c.models.list({ limit: 1 });
      const persisted = o.key.set(key);
      client = c; clientKey = key;
      return { ok: true, persisted };
    } catch (e) { return { ok: false, ...describe(e, key) }; }
  }
  function disconnect() { for (const id of [...running.keys()]) stop(id); o.key.clear(); client = null; clientKey = null; return true; }

  /** An error → { error: kind, message } without any key in it */
  function describe(e, extraKey) {
    let msg = String((e && e.message) || e);
    for (const k of [clientKey, o.key.get(), extraKey]) if (k) msg = msg.split(k).join('***');
    msg = msg.slice(0, 400);
    if (e && e.kind === 'nokey') return { error: 'nokey', message: msg };
    if (e instanceof SDK.APIUserAbortError || (e && e.name === 'AbortError')) return { error: 'stopped', message: 'Stopped' };
    if (e instanceof SDK.AuthenticationError) return { error: 'auth', message: 'The API key was rejected (401). Check the key and connect again.' };
    if (e instanceof SDK.PermissionDeniedError) return { error: 'auth', message: 'This API key has no access to that model (403).' };
    if (e instanceof SDK.RateLimitError) return { error: 'ratelimit', message: 'Rate limit reached (429). Wait a moment and try again.' };
    if (e instanceof SDK.APIConnectionError) return { error: 'network', message: 'Could not reach the Claude API. Check the internet connection.' };
    if (e instanceof SDK.BadRequestError) return { error: 'bad', message: 'The API refused the request (400): ' + msg };
    if (e instanceof SDK.APIError) return { error: 'api', message: `API error ${e.status || ''}: ${msg}` };
    return { error: 'other', message: msg };
  }

  /* ---------------------------------------------------------------- sessions (WorkFlow\chats\<project>\<id>.json) */
  const chatsDir = () => path.join(o.workflow(), 'chats');
  const projectKey = f => safeName(path.basename(String(f || 'no-project')).replace(/\.vibemagic\.json$|\.json$/i, ''));
  const sessionPath = (f, id) => path.join(chatsDir(), projectKey(f), id + '.json');
  function writeSession(s) {
    const p = sessionPath(s.project, s.id);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = p + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ app: 'vibemagic-chat', format: 1, id: s.id, title: s.title, project: s.project, created: s.created, updated: Date.now(), fingerprint: s.fingerprint, context: s.context, meta: s.meta, labels: s.labels, cards: s.cards, usage: s.usage, messages: s.messages }, null, 1), 'utf8');
    try { fs.renameSync(tmp, p); } catch (_) { fs.writeFileSync(p, fs.readFileSync(tmp)); fs.rmSync(tmp, { force: true }); }
  }
  function readSession(f, id) {
    if (!isId(id)) throw new Error('Bad session id');
    const s = JSON.parse(fs.readFileSync(sessionPath(f, id), 'utf8'));
    if (!s || !Array.isArray(s.messages)) throw new Error('Not a chat session');
    s.meta = s.meta || {}; s.labels = s.labels || {}; s.cards = s.cards || {}; s.usage = s.usage || {};
    return s;
  }
  function sessions(f) {
    const dir = path.join(chatsDir(), projectKey(f || o.currentFile()));
    try {
      return fs.readdirSync(dir).filter(n => /\.json$/i.test(n) && !/\.tmp-/.test(n)).map(n => {
        try { const s = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); return { id: s.id, title: s.title || '', updated: s.updated || 0, count: (s.messages || []).filter((m, i) => userText(m) != null && !((s.labels || {})[i] && (s.labels || {})[i].action === 'continue')).length, usage: Pricing.summary(s.usage) }; } catch (_) { return null; }
      }).filter(Boolean).sort((a, b) => b.updated - a.updated);
    } catch (_) { return []; }
  }
  /** Per-model usage of every saved chat of a project (the files that are there now), optionally without one chat */
  function usageFiles(f, exceptId) {
    const dir = path.join(chatsDir(), projectKey(f || o.currentFile())), out = [];
    let names = []; try { names = fs.readdirSync(dir); } catch (_) {}
    for (const n of names) {
      if (!/\.json$/i.test(n) || /\.tmp-/.test(n)) continue;
      try { const s = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); if (s && s.id !== exceptId && Array.isArray(s.messages)) out.push(s.usage || {}); } catch (_) {}
    }
    return out;
  }
  /** Usage of the project outside chats (beginner mode, prompts/07): per-model totals, counted in the project total */
  const extraUsage = f => { try { return (o.extraUsage ? o.extraUsage(f || o.currentFile()) : []).filter(x => x && typeof x === 'object'); } catch (_) { return []; } };
  /** The project total: every chat plus beginner mode. "chats" counts chat files only; "extra" is the beginner part. */
  function projectTotal(chats, extra) { return { ...Pricing.total([...chats, ...extra]), chats: chats.length, extra: Pricing.summary(Pricing.merge(extra)) }; }
  /** Tokens and cost of all chats of the open project (chats from before usage was recorded count as 0) */
  function usage(f) { return projectTotal(usageFiles(f), extraUsage(f)); }
  function load(id, f) { const s = readSession(f || o.currentFile(), id); return { id: s.id, title: s.title, meta: s.meta, labels: s.labels, cards: s.cards, usage: Pricing.summary(s.usage), messages: s.messages, running: running.has(s.id) }; }
  function remove(id, f) { if (!isId(id)) return false; stop(id); fs.rmSync(sessionPath(f || o.currentFile(), id), { force: true }); return true; }

  /* ---------------------------------------------------------------- model choice */
  async function route(text, signal, track) {
    try {
      const r = await api().messages.create({
        model: ROUTER, max_tokens: 400, output_config: { effort: 'low', format: { type: 'json_schema', schema: ROUTE_SCHEMA } },
        messages: [{ role: 'user', content: ROUTE_PROMPT + String(text).slice(0, 4000) }],
      }, { signal, timeout: 20000, maxRetries: 1 });
      if (track) track(ROUTER, r.usage);
      const t = r.content.find(b => b.type === 'text');
      const j = JSON.parse(t ? t.text : '');
      if (!LEVEL_MODEL[j.level]) throw new Error('no level');
      return { model: LEVEL_MODEL[j.level], reason: String(j.reason || '').slice(0, 200), level: j.level };
    } catch (e) {
      if (signal && signal.aborted) throw e;
      if (e instanceof SDK.AuthenticationError) throw e;
      return { model: FALLBACK, reason: '', level: 'fallback' };
    }
  }

  /* ---------------------------------------------------------------- approvals / stop */
  function approve(sid, command, cwd, auto) {
    if (auto) { o.emit({ sid, type: 'command', command, cwd, auto: true }); return Promise.resolve(true); }
    const run = running.get(sid); if (!run) return Promise.resolve(false);
    const reqId = crypto.randomUUID();
    return new Promise(resolve => {
      run.approvals.set(reqId, ok => { if (ok) o.emit({ sid, type: 'command', command, cwd, auto: false }); resolve(ok); });
      o.emit({ sid, type: 'approve', reqId, command, cwd });
    });
  }
  function answer(sid, reqId, ok) {
    const run = running.get(sid), r = run && run.approvals.get(reqId);
    if (!r) return false;
    run.approvals.delete(reqId);
    o.emit({ sid, type: 'approved', reqId, ok: !!ok });
    r(!!ok);
    return true;
  }
  function stop(sid) {
    const run = running.get(sid); if (!run) return false;
    run.ctrl.abort();
    for (const r of run.approvals.values()) r(false);
    run.approvals.clear();
    return true;
  }

  /* ---------------------------------------------------------------- the conversation loop */
  /** A turn that ended on tool_use without results (stopped, cut off) gets "not run" results so the history stays valid */
  function closeOpenTools(messages) {
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant' || !Array.isArray(last.content)) return;
    const uses = last.content.filter(b => b.type === 'tool_use');
    if (uses.length) messages.push({ role: 'user', content: uses.map(u => ({ type: 'tool_result', tool_use_id: u.id, content: 'Not run: the request was stopped before this tool ran.', is_error: true })) });
  }
  // Fixed for the whole app version: no project path or other changing state in here (that goes into [App note] lines)
  const system = () => o.mcp.instructions + '\n' + CHAT_RULES;
  /** input_transformations of a response → %APPDATA%\VibeMagic\logs\chat-debug.log (time, session, model, type, reason, path only —
   *  never the key or message content). model_binding_mismatch is normal here (the model is picked per message);
   *  prefix_binding_mismatch means a request changed system / tools / earlier messages and should not happen. */
  function logTransformations(ctx, msg) {
    const list = msg && Array.isArray(msg.input_transformations) ? msg.input_transformations : [];
    if (!list.length || !o.logDir) return;
    const str = v => String(v == null ? '' : v).slice(0, 80);
    const lines = list.map(t => JSON.stringify({ time: new Date().toISOString(), session: str(ctx.s.id), model: str(msg.model || ctx.model), type: str(t && t.type), reason: str(t && t.reason), path: str(t && t.path) }));
    try { fs.mkdirSync(o.logDir, { recursive: true }); fs.appendFileSync(path.join(o.logDir, 'chat-debug.log'), lines.join('\n') + '\n', 'utf8'); } catch (_) {}
  }
  /** The output folder of the project in use, or an Error that says why there is none */
  function outputRoot() {
    let out = '', f = o.currentFile();
    try { f = o.M.resolveFile(); out = o.M.Spec.settings(o.M.load(f)).output; } catch (e) { return e; }
    return resolveRoot(out, f, o.forbidden);
  }
  /** Node refs (titles / ids) → the ids of those nodes on every board */
  function idsOf(refs) {
    const ids = new Set();
    let p; try { p = o.M.load(o.M.resolveFile()); } catch (_) { return ids; }
    for (const r of refs) for (const b of p.boards) { try { ids.add(o.M.findNode(b, r).id); } catch (_) {} }
    return ids;
  }
  /** The apply step may only touch the approved nodes: each edit tool is wrapped with a check */
  function guardApply(tools, ok) {
    const allowed = ref => { if (ref == null) return false; const s = idsOf([ref]); return [...s].some(id => ok.has(id)); };
    const deny = what => { throw new Error(`${what} is not one of the approved nodes — only the approved changes may be made`); };
    return tools.map(t => ({
      ...t,
      run: a => {
        if (t.name === 'vibemagic_update_node' || t.name === 'vibemagic_set_data') { if (!allowed(a.node)) deny(`"${a.node}"`); }
        else if (t.name === 'vibemagic_link') { if (!allowed(a.from) && !allowed(a.to)) deny(`Neither "${a.from}" nor "${a.to}"`); }
        else if (t.name === 'vibemagic_add_nodes') { for (const n of a.nodes || []) if (!allowed(n.after)) deny(`New node "${n.title}" must follow an approved node (after); "${n.after || ''}"`); }
        return t.run(a);
      },
    }));
  }

  /**
   * Stream turns until Claude is done. ctx = { s, sid, emit, ctrl, model, effort, tools, registry, gate, format, progress }
   * tools (the API definitions) are the same on every request of a session; gate(name) refuses what this step may not run.
   * → { reason: 'end' | 'refusal' | 'max_tokens' | 'turns' | 'stopped', text }
   */
  async function loop(ctx) {
    const { s, emit, ctrl, tools } = ctx;
    const sys = system();
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      // The app was updated (system / tools differ from what this session's thinking blocks were made with), or the
      // session is older than this check: old thinking cannot be sent back, so remove all of it before sending.
      const fp = fingerprint(sys, tools);
      if (s.fingerprint !== fp) {
        const n = pruneThinking(s.messages);
        s.fingerprint = fp;
        writeSession(s);
        if (n) emit({ type: 'pruned', blocks: n });
      }
      const output_config = { effort: ctx.effort };
      if (ctx.format) output_config.format = ctx.format;
      const stream = api().beta.messages.stream({
        model: ctx.model, max_tokens: MAX_OUTPUT, system: sys, tools, tool_choice: { type: 'auto' }, thinking: THINKING,
        output_config, cache_control: { type: 'ephemeral' }, messages: s.messages, betas: [BINDING_BETA],
      }, { signal: ctrl.signal });
      // Tool calls are shown the moment they start, and their input size grows while it streams
      const raw = new Map();   // content index → { id, name, buf, t }
      const inputEvent = r => emit({ type: 'tool', id: r.id, name: r.name, state: 'input', bytes: Buffer.byteLength(r.buf), peek: peek(r.buf) });
      stream.on('streamEvent', ev => {
        if (ev.type === 'content_block_start' && ev.content_block && ev.content_block.type === 'tool_use') {
          raw.set(ev.index, { id: ev.content_block.id, name: ev.content_block.name, buf: '', t: 0 });
          emit({ type: 'tool', id: ev.content_block.id, name: ev.content_block.name, state: 'prep' });
        } else if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'input_json_delta') {
          const r = raw.get(ev.index); if (!r) return;
          r.buf += ev.delta.partial_json;
          const now = Date.now(); if (now - r.t >= 200) { r.t = now; inputEvent(r); }
        } else if (ev.type === 'content_block_stop') {
          const r = raw.get(ev.index); if (r && r.buf) inputEvent(r);
        }
      });
      stream.on('text', d => emit({ type: 'text', text: d }));
      const msg = await stream.finalMessage();
      logTransformations(ctx, msg);
      s.messages.push({ role: 'assistant', content: msg.content });
      writeSession(s);
      const uses = msg.content.filter(b => b.type === 'tool_use');
      ctx.track(ctx.model, msg.usage);
      emit({ type: 'turn', stop: msg.stop_reason, usage: Pricing.tokensOf(msg.usage) });
      if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') {
        // a cut-off tool input is never run
        for (const u of uses) emit({ type: 'tool', id: u.id, name: u.name, state: 'done', isError: true, text: 'Not run: the answer was cut off (' + msg.stop_reason + ')' });
        const closed = uses.map(u => ({ type: 'tool_result', tool_use_id: u.id, content: 'Not run: the answer was cut off at the length limit before this tool input was complete.', is_error: true }));
        if (msg.stop_reason === 'max_tokens') {
          const limit = CONTINUE_LIMIT[ctx.mode] || 0;
          if (ctx.cont < limit && !ctrl.signal.aborted) {   // continue by itself: same request, same loop
            ctx.cont++;
            s.messages.push({ role: 'user', content: [...closed, { type: 'text', text: CONTINUE_TEXT }] });
            s.labels[s.messages.length - 1] = { action: 'continue', n: ctx.cont, max: limit };
            writeSession(s);
            emit({ type: 'continue', n: ctx.cont, max: limit });
            continue;
          }
          if (closed.length) s.messages.push({ role: 'user', content: closed });
          writeSession(s);
          emit({ type: 'cutoff', used: ctx.cont, limit });   // ask the person: continue or stop here
          return { reason: 'max_tokens' };
        }
        if (closed.length) s.messages.push({ role: 'user', content: closed });
        writeSession(s);
        emit({ type: 'notice', kind: msg.stop_reason, category: msg.stop_details && msg.stop_details.category });
        return { reason: msg.stop_reason };
      }
      if (msg.stop_reason === 'pause_turn') continue;
      if (!uses.length) return { reason: 'end', text: msg.content.filter(b => b.type === 'text').map(b => b.text).join('\n') };
      const results = [], byId = new Map([...raw.values()].map(r => [r.id, r]));
      for (const u of uses) {
        if (ctrl.signal.aborted) { results.push({ type: 'tool_result', tool_use_id: u.id, content: 'Not run: stopped by the user.', is_error: true }); continue; }
        const r = await runOne(ctx, u, byId.get(u.id));
        results.push(r.isError ? { type: 'tool_result', tool_use_id: u.id, content: r.text, is_error: true } : { type: 'tool_result', tool_use_id: u.id, content: r.text });
      }
      s.messages.push({ role: 'user', content: results });   // every result of this turn in ONE user message
      writeSession(s);
      if (ctrl.signal.aborted) return { reason: 'stopped' };
    }
    emit({ type: 'notice', kind: 'turns' });
    return { reason: 'turns' };
  }
  /** Check one streamed tool call (strict JSON + the tool's schema), run it, report it */
  async function runOne(ctx, u, streamed) {
    const { emit, registry } = ctx;
    const tool = registry.get(u.name);
    let input = u.input, r;
    const denied = tool && ctx.gate ? ctx.gate(u.name) : null;   // checked when the tool would run (trust may change meanwhile)
    if (!tool) r = { text: 'Error: Unknown tool: ' + u.name, isError: true };
    else if (denied) r = { text: 'Error: ' + denied, isError: true };
    else if (streamed && streamed.buf) {
      try { input = JSON.parse(streamed.buf); } catch (_) { r = { text: 'Error: the tool input was not complete, valid JSON (it may have been cut off while streaming), so the tool was not run. Send the call again.', isError: true }; }
    }
    if (!r) { const bad = validate(tool.inputSchema, input); if (bad) r = { text: `Error: invalid input — ${bad}. The tool was not run.`, isError: true }; }
    if (!r) {
      emit({ type: 'tool', id: u.id, name: u.name, input, state: 'run' });
      r = await runTool(tool, input);
    }
    emit({ type: 'tool', id: u.id, name: u.name, input, state: 'done', isError: r.isError, text: r.text.slice(0, 600) });
    if (!r.isError && EDITS.has(u.name)) o.afterEdit(u.name, input);
    if (!r.isError && (u.name === 'vibemagic_new_project' || u.name === 'vibemagic_open')) o.openProject && o.openProject();
    if (!r.isError && ctx.progress) {
      if (u.name === 'vibemagic_build_plan') { ctx.progress.steps = planSteps(r.text); emitProgress(ctx); }
      else if (ctx.progress.steps && (u.name === 'vibemagic_update_node' || u.name === 'vibemagic_report_result' || u.name === 'vibemagic_add_nodes')) emitProgress(ctx);
    }
    return r;
  }
  /** Build progress: steps of the plan · how many are "done" in the project file · the first one that is not */
  function emitProgress(ctx) {
    let p = null; try { p = o.M.load(o.M.resolveFile()); } catch (_) {}
    const nodes = new Map(); if (p) for (const b of p.boards) for (const n of b.nodes) nodes.set(n.id, n);
    const steps = (ctx.progress.steps || []).filter(st => (nodes.get(st.id) || {}).type !== 'start');   // the Start node is the project itself, not a step to build
    if (!steps.length) return;
    const isDone = st => (nodes.get(st.id) || {}).status === 'done';
    const cur = steps.find(st => !isDone(st));
    ctx.emit({ type: 'progress', total: steps.length, done: steps.filter(isDone).length, current: cur ? { id: cur.id, title: (nodes.get(cur.id) || cur).title } : null });
  }

  /**
   * One request → stream the answer, run tools, loop until Claude is done. Resolves when finished.
   * { sid, text, model ('auto' | id), effort ('auto' | level), approve ('ask' | 'session' | 'always'), lang,
   *   action: undefined | 'build' | 'reinforce' | 'reinforce-apply' | 'reinforce-cancel', card, picks }
   */
  async function send(req) {
    const { sid, model, lang } = req;
    const action = req.action || '';
    if (!isId(sid)) throw new Error('Bad session id');
    if (running.has(sid)) return { ok: false, error: 'busy' };
    const file = o.currentFile();
    let s;
    try { s = readSession(file, sid); } catch (_) { s = { id: sid, title: '', project: file, created: Date.now(), meta: {}, labels: {}, cards: {}, usage: {}, messages: [] }; }
    s.project = file;
    if (file) o.M.setTarget(file);   // tools without "file" use the project open in the app
    const emit = ev => o.emit({ sid, ...ev });

    // "Cancel" on a proposal card: nothing is sent and nothing changes
    if (action === 'reinforce-cancel') {
      const c = s.cards[req.card]; if (!c) return { ok: false, error: 'card' };
      c.state = 'cancelled'; writeSession(s);
      emit({ type: 'card', card: { id: req.card, ...c } });
      return { ok: true };
    }
    let text = String(req.text || '').trim(), label = null, picked = null;
    const trusted = o.trusted ? o.trusted() : true;   // review mode (improvement 12): no build, no file or command tools
    if (action === 'build' && !trusted) {
      emit({ type: 'start' }); emit({ type: 'done', ok: false, reason: 'review' });
      return { ok: false, error: 'review' };
    }
    if (action === 'build') {
      const root = outputRoot();
      if (root instanceof Error) {   // no output folder: explain, do not start
        emit({ type: 'start' }); emit({ type: 'notice', kind: 'nooutput', message: root.message }); emit({ type: 'done', ok: false, reason: 'nooutput' });
        return { ok: false, error: 'nooutput' };
      }
      text = BUILD_PROMPT; label = { action };
    } else if (action === 'reinforce') { text = reinforcePrompt(lang); label = { action }; }
    else if (action === 'continue') { text = CONTINUE_TEXT; label = { action, manual: true }; }
    else if (action === 'reinforce-apply') {
      const c = s.cards[req.card]; if (!c || c.state !== 'pending') return { ok: false, error: 'card' };
      const picks = (Array.isArray(req.picks) ? req.picks : []).map(Number).filter(i => c.items[i]);
      if (!picks.length) return { ok: false, error: 'empty' };
      picked = picks.map(i => c.items[i]);
      c.state = 'applied'; c.picks = picks;
      text = applyPrompt(picked); label = { action, count: picks.length };
      emit({ type: 'card', card: { id: req.card, ...c } });
    }
    if (!text) return { ok: false, error: 'empty' };
    if (!s.title) s.title = (label ? { build: 'Implement from nodes', reinforce: 'Fill thin spots', 'reinforce-apply': 'Apply fixes', continue: 'Continue' }[action] : text).replace(/\s+/g, ' ').slice(0, 60);
    closeOpenTools(s.messages);
    // What the model should know about the app right now goes in front of the person's text (system stays fixed):
    // the open project on the first request and whenever it changed, review mode while it is on (and once when it ends)
    const notes = [], was = s.context || null, now = { project: file || '', review: !trusted };
    if (!was || was.project !== now.project) notes.push(file ? `[App note] Project open in the app now: ${file}` : '[App note] No project is open in the app right now.');
    if (now.review) notes.push('[App note] Review mode: this board is not trusted, so the file tools (fs_*) and run_command are locked. Read and plan with the vibemagic_* tools only.');
    else if (was && was.review) notes.push('[App note] Review mode is off now: the file tools and run_command work again.');
    s.context = now;
    s.messages.push({ role: 'user', content: notes.length ? [{ type: 'text', text: notes.join('\n') }, { type: 'text', text }] : text });
    if (label) s.labels[s.messages.length - 1] = label;
    writeSession(s);
    const ctrl = new AbortController(), run = { ctrl, approvals: new Map() };
    running.set(sid, run);
    emit({ type: 'start', action });
    let result = { ok: true, reason: 'end' };
    // every API call of this chat is counted: route, the main loop, the thin-spot analysis and its apply step
    const others = usageFiles(file, sid), extra = extraUsage(file);   // the other chats of this project (+ beginner mode): the project total moves with this chat
    const usageEvent = () => emit({ type: 'usage', usage: Pricing.summary(s.usage), project: projectTotal([...others, s.usage], extra) });
    const track = (m, usage) => { if (!usage) return; Pricing.add(s.usage, m, usage); usageEvent(); };
    usageEvent();
    try {
      api();
      let pick, effort, effortAuto;
      const prev = action === 'continue' ? Object.keys(s.meta).map(Number).sort((a, b) => b - a).map(k => s.meta[k]).find(Boolean) : null;
      if (prev) { pick = { model: prev.model, reason: prev.reason, auto: prev.auto, level: prev.level }; effort = prev.effort || EFFORT[prev.model]; effortAuto = prev.effortAuto; }   // "Continue" goes on with the same model and effort
      else {
        if (MODELS.includes(model)) pick = { model, reason: '', auto: false };
        else { emit({ type: 'routing' }); pick = { ...(await route(text, ctrl.signal, track)), auto: true }; }
        effort = EFFORTS.includes(req.effort) ? req.effort : EFFORT[pick.model];
        effortAuto = !EFFORTS.includes(req.effort);
      }
      s.meta[s.messages.length] = { model: pick.model, reason: pick.reason, auto: pick.auto, level: pick.level, effort, effortAuto };
      emit({ type: 'model', model: pick.model, reason: pick.reason, auto: pick.auto, level: pick.level, effort, effortAuto });
      const mode = APPROVE.includes(req.approve) ? req.approve : req.autoApprove === true ? 'always' : 'ask';
      const fsTools = createFsTools({
        root: outputRoot, forbidden: o.forbidden, signal: ctrl.signal, secrets: [o.key.get()],
        approve: (cmd, cwd) => approve(sid, cmd, cwd, mode !== 'ask'),
        onFile: info => emit({ type: 'file', action: info.action, path: info.path, rel: info.rel }),
      });
      // Every request sends ALL tools (same definitions, same order); each step's limits are checked when a tool runs
      const all = [...o.mcp.TOOLS, ...fsTools];
      const tools = all.map(t => ({ ...apiTool(t), eager_input_streaming: true }));
      const registry = new Map(all.map(t => [t.name, t]));
      const fsNames = new Set(fsTools.map(t => t.name));
      let format = null, stage = null;
      if (action === 'reinforce') {   // analysis: read only — the board and the disk cannot change
        format = { type: 'json_schema', schema: REINFORCE_SCHEMA };
        stage = n => (READ_TOOLS.includes(n) ? null : DENY_READ);
      }
      if (action === 'reinforce-apply') {   // apply: read + the edit tools, each edit checked against the approved nodes
        for (const t of guardApply(APPLY_TOOLS.map(n => registry.get(n)), idsOf(picked.map(x => x.node)))) registry.set(t.name, t);
        stage = n => (READ_TOOLS.includes(n) || APPLY_TOOLS.includes(n) ? null : DENY_APPLY);
      }
      const gate = n => (stage && stage(n)) || (fsNames.has(n) && !(o.trusted ? o.trusted() : true) ? DENY_REVIEW : null);
      const r = await loop({ s, sid, emit, ctrl, model: pick.model, effort, tools, registry, gate, format, mode, cont: 0, track, progress: action === 'reinforce' ? null : {} });
      if (r.reason === 'end' && action === 'reinforce') {
        let items = null;
        try { const j = JSON.parse(String(r.text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); if (Array.isArray(j.items)) items = j.items; } catch (_) {}
        if (!items) result = { ok: false, reason: 'error', error: 'format', message: 'The analysis did not come back in the expected format.' };
        else {
          const id = 'k' + crypto.randomBytes(5).toString('hex');
          s.cards[id] = { items: items.slice(0, 20).map(x => ({ node: String(x.node || ''), problem: String(x.problem || ''), proposal: String(x.proposal || '') })), state: 'pending', msg: s.messages.length - 1 };
          writeSession(s);
          emit({ type: 'proposals', card: { id, ...s.cards[id] } });
        }
      }
      if (ctrl.signal.aborted) result = { ok: false, reason: 'stopped', error: 'stopped' };
      else if (r.reason !== 'end' && result.ok) result = { ok: false, reason: r.reason, error: r.reason };
    } catch (e) {
      const d = describe(e);
      result = { ok: false, reason: d.error, ...d };
      if (d.error !== 'stopped') emit({ type: 'error', error: d.error, message: d.message });
    } finally {
      running.delete(sid);
      if (action === 'reinforce-apply' && !result.ok && s.cards[req.card]) { s.cards[req.card].state = 'pending'; delete s.cards[req.card].picks; emit({ type: 'card', card: { id: req.card, ...s.cards[req.card] } }); }   // failed: can be applied again
      try { closeOpenTools(s.messages); writeSession(s); } catch (_) {}
      emit({ type: 'done', ok: result.ok, reason: result.reason, error: result.error, message: result.message });
    }
    return result;
  }

  /** Result node "Ask the AI": one question, plain text back (the renderer parses the JSON as for the CLI tools) */
  async function ask(prompt, signal) {
    try {
      const stream = api().messages.stream({ model: FALLBACK, max_tokens: 8000, output_config: { effort: 'medium' }, messages: [{ role: 'user', content: String(prompt) }] }, { signal });
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') return { ok: false, error: 'The model declined to answer' };
      return { ok: true, text: msg.content.filter(b => b.type === 'text').map(b => b.text).join('\n') };
    } catch (e) { const d = describe(e); return { ok: false, error: d.error === 'stopped' ? 'cancelled' : d.message }; }
  }

  return { status, connect, disconnect, send, stop, answer, sessions, usage, load, remove, ask, MODELS, EFFORTS };
}

module.exports = { createChat, MODELS, EFFORTS, planSteps, peek, userText, fingerprint, pruneThinking, MAX_OUTPUT, CONTINUE_LIMIT, BINDING_BETA, THINKING };
