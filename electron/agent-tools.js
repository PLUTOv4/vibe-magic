// Vibe Magic — tools for the built-in Claude API chat (no Electron here, so scripts can test it with plain Node)
//   apiTool(t)              → a Claude API tool definition from an MCP tool (name · description · input_schema)
//   createFsTools(opts)     → fs_list · fs_read · fs_write · fs_edit · run_command, limited to the project's output folder
//   runTool(tool, input)    → { text, isError } — the same text the MCP server (mcp/rpc.js) would send back
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

/** MCP tool → Claude API tool. The MCP definitions in mcp/tools.js are reused as they are. */
const apiTool = t => ({ name: t.name, description: t.description, input_schema: t.inputSchema });

/** Run one tool like mcp/rpc.js does: text out, "Error: …" with isError on failure */
async function runTool(tool, input) {
  try {
    const out = await tool.run(input || {});
    if (out && typeof out === 'object' && Array.isArray(out.content)) return { text: out.content.filter(c => c.type === 'text').map(c => c.text).join('\n'), isError: !!out.isError };
    return { text: String(out), isError: false };
  } catch (e) { return { text: 'Error: ' + e.message, isError: true }; }
}

/* ---------------------------------------------------------------- scope */
const norm = p => path.resolve(p).toLowerCase();
/** Is abs equal to base or inside it? (Windows: case-insensitive) */
function within(base, abs) { const r = path.relative(norm(base), norm(abs)); return r === '' || (!!r && !r.startsWith('..') && !path.isAbsolute(r)); }
/** Real path of p, or of its nearest existing parent with the rest appended (for files that don't exist yet) */
function realish(p) {
  let cur = path.resolve(p), rest = [];
  for (let i = 0; i < 200; i++) {
    try { return path.join(fs.realpathSync.native(cur), ...rest); } catch (_) {}
    const up = path.dirname(cur); if (up === cur) break;
    rest.unshift(path.basename(cur)); cur = up;
  }
  return path.resolve(p);
}
/** "~/x" and "%VAR%\x" → absolute (same rules as the Start node's Output folder field in main.js) */
function expandPath(p) {
  let s = String(p || '').trim().replace(/^["']|["']$/g, '');
  s = s.replace(/%([^%]+)%/g, (m, k) => process.env[k] ?? m);
  if (/^~(?=$|[\\/])/.test(s)) s = path.join(os.homedir(), s.slice(1));
  return s;
}

/**
 * The output folder the file tools may use, or an Error explaining why there is none.
 *   output: the Start node's "output" spec value · projectFile: the .vibemagic.json (relative output folders are next to it)
 *   forbidden: folders that must never be written (Vibe Magic's own folders, %APPDATA%\VibeMagic …)
 */
function resolveRoot(output, projectFile, forbidden = []) {
  if (!String(output || '').trim()) return new Error('This project has no output folder yet. Ask the user to set "Output folder" on the Start node (or set it with vibemagic_update_node, spec.output) before writing code.');
  let abs = expandPath(output);
  if (!path.isAbsolute(abs)) abs = path.resolve(projectFile ? path.dirname(projectFile) : process.cwd(), abs);
  abs = realish(abs);
  if (norm(path.parse(abs).root) === norm(abs)) return new Error(`The output folder is a drive root (${abs}). Ask the user to pick a project folder.`);
  if (norm(abs) === norm(os.homedir())) return new Error(`The output folder is the whole user folder (${abs}). Ask the user to pick a project folder.`);
  for (const f of forbidden) if (f && (within(f, abs) || within(abs, f))) return new Error(`The output folder (${abs}) is inside or around one of Vibe Magic's own folders (${f}). Ask the user to pick another folder.`);
  return abs;
}

/** A path from the AI → an absolute path inside root, or throw. Absolute paths, "..", and links that lead outside are refused. */
function scoped(root, rel, forbidden = []) {
  const s = String(rel == null ? '.' : rel).trim() || '.';
  if (path.isAbsolute(s) || /^[a-zA-Z]:/.test(s) || /^[\\/]/.test(s)) throw new Error(`Absolute paths are not allowed: "${s}". Use a path relative to the output folder (${root}).`);
  const abs = path.resolve(root, s);
  if (!within(root, abs)) throw new Error(`"${s}" is outside the output folder (${root}). Only files inside it can be used.`);
  const real = realish(abs), realRoot = realish(root);
  if (!within(realRoot, real)) throw new Error(`"${s}" leads outside the output folder through a link (${real}).`);
  for (const f of forbidden) if (f && within(f, real)) throw new Error(`"${s}" is inside one of Vibe Magic's own folders (${f}).`);
  return abs;
}

/* ---------------------------------------------------------------- tools */
const MAX_READ = 256 * 1024, MAX_OUT = 30000, SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next']);
const clip = (s, n = MAX_OUT) => s.length <= n ? s : s.slice(0, n * 0.4) + `\n… (${s.length - n} characters cut) …\n` + s.slice(-n * 0.6);
/** Env without secrets for commands the AI runs */
function cleanEnv(extraSecrets = []) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDE_API|OPENAI_API_KEY$)/i.test(k) || /API_KEY$|AUTH_TOKEN$/i.test(k)) delete env[k];
  for (const k of ['ELECTRON_RUN_AS_NODE', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']) delete env[k];
  for (const s of extraSecrets) if (s) for (const k of Object.keys(env)) if (String(env[k]).includes(s)) delete env[k];
  return env;
}
function killTree(child) {
  try { if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }); else child.kill('SIGKILL'); } catch (_) {}
}

/**
 * opts: {
 *   root(): string | Error            — the output folder (resolveRoot), asked on every call
 *   forbidden: string[]               — folders never to touch
 *   approve(command, cwd): Promise<boolean>   — asks the user before run_command
 *   onFile(info)                      — told about every file written / edited ({ action, path })
 *   signal: AbortSignal               — the chat's Stop button (kills a running command)
 *   secrets: string[]                 — values removed from the command environment (the API key)
 *   timeoutMs: number                 — default 5 min
 * }
 */
function createFsTools(opts) {
  const forbidden = opts.forbidden || [];
  const root = () => { const r = opts.root(); if (r instanceof Error) throw r; return r; };
  const at = p => scoped(root(), p, forbidden);
  const rel = abs => path.relative(root(), abs).replace(/\\/g, '/') || '.';
  const pathProp = { type: 'string', description: 'Path relative to the output folder, e.g. "src/index.js". Absolute paths and ".." are refused.' };
  return [
    {
      name: 'fs_list',
      description: 'List files and folders in the project\'s output folder (the Start node\'s "output" spec). Folders such as node_modules and .git are not expanded.',
      inputSchema: { type: 'object', properties: { path: pathProp, depth: { type: 'integer', description: 'How many levels deep (1-6, default 3)' } } },
      run: ({ path: p, depth }) => {
        const base = at(p || '.'), max = Math.max(1, Math.min(6, +depth || 3)), out = [];
        if (!fs.existsSync(base)) return `${rel(base)} does not exist yet (output folder: ${root()})`;
        const walk = (dir, d, pre) => {
          let es; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { out.push(pre + '(cannot read: ' + e.code + ')'); return; }
          es.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
          for (const e of es) {
            if (out.length >= 500) return;
            if (e.isDirectory()) { out.push(pre + e.name + '/'); if (d < max && !SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), d + 1, pre + '  '); }
            else { let sz = ''; try { sz = ' (' + fs.statSync(path.join(dir, e.name)).size + ' B)'; } catch (_) {} out.push(pre + e.name + sz); }
          }
        };
        walk(base, 1, '');
        return `Output folder: ${root()}\n${rel(base)}/\n` + (out.length ? out.join('\n') + (out.length >= 500 ? '\n… (more not shown)' : '') : '(empty)');
      },
    },
    {
      name: 'fs_read',
      description: 'Read a text file in the output folder. Lines are numbered. Use offset/limit (line numbers) for long files.',
      inputSchema: { type: 'object', properties: { path: pathProp, offset: { type: 'integer', description: 'First line (1-based)' }, limit: { type: 'integer', description: 'Number of lines (default 2000)' } }, required: ['path'] },
      run: ({ path: p, offset, limit }) => {
        const abs = at(p);
        if (!fs.existsSync(abs)) throw new Error('File not found: ' + rel(abs));
        if (fs.statSync(abs).isDirectory()) throw new Error(rel(abs) + ' is a folder — use fs_list');
        const buf = fs.readFileSync(abs);
        if (buf.subarray(0, 8000).includes(0)) return `${rel(abs)} is a binary file (${buf.length} bytes)`;
        const lines = buf.subarray(0, MAX_READ).toString('utf8').split(/\r?\n/), a = Math.max(1, +offset || 1), n = Math.max(1, +limit || 2000);
        const part = lines.slice(a - 1, a - 1 + n).map((l, i) => `${String(a + i).padStart(5)}\t${l}`).join('\n');
        return part + (buf.length > MAX_READ ? `\n… (file is ${buf.length} bytes; only the first ${MAX_READ} were read)` : a - 1 + n < lines.length ? `\n… (${lines.length - (a - 1 + n)} more lines)` : '');
      },
    },
    {
      name: 'fs_write',
      description: 'Create or overwrite a text file in the output folder (parent folders are created). Use fs_edit for small changes to an existing file.',
      inputSchema: { type: 'object', properties: { path: pathProp, content: { type: 'string', description: 'The whole file content' } }, required: ['path', 'content'] },
      run: ({ path: p, content }) => {
        if (typeof content !== 'string') throw new Error('"content" must be a string');
        const abs = at(p), existed = fs.existsSync(abs);
        if (existed && fs.statSync(abs).isDirectory()) throw new Error(rel(abs) + ' is a folder');
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf8');
        opts.onFile && opts.onFile({ action: existed ? 'write' : 'create', path: abs, rel: rel(abs) });
        return `${existed ? 'Overwrote' : 'Created'} ${rel(abs)} (${Buffer.byteLength(content)} bytes)`;
      },
    },
    {
      name: 'fs_edit',
      description: 'Replace text in a file in the output folder. old_string must match exactly (including spaces) and only once, unless replace_all is true.',
      inputSchema: { type: 'object', properties: { path: pathProp, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' } }, required: ['path', 'old_string', 'new_string'] },
      run: ({ path: p, old_string: a, new_string: b, replace_all: all }) => {
        const abs = at(p);
        if (!fs.existsSync(abs)) throw new Error('File not found: ' + rel(abs));
        if (!a) throw new Error('old_string is empty — use fs_write to create a file');
        const text = fs.readFileSync(abs, 'utf8'), n = text.split(a).length - 1;
        if (!n) throw new Error('old_string was not found in ' + rel(abs));
        if (n > 1 && !all) throw new Error(`old_string occurs ${n} times in ${rel(abs)} — add more context or set replace_all`);
        fs.writeFileSync(abs, all ? text.split(a).join(b) : text.replace(a, () => b), 'utf8');
        opts.onFile && opts.onFile({ action: 'edit', path: abs, rel: rel(abs) });
        return `Edited ${rel(abs)} (${all ? n : 1} replacement${(all ? n : 1) === 1 ? '' : 's'})`;
      },
    },
    {
      name: 'run_command',
      description: 'Run a shell command (Windows: cmd.exe) in the output folder, e.g. to install packages, build or run tests. The user must approve each command first. Output is cut when long; the time limit is 5 minutes by default.',
      inputSchema: { type: 'object', properties: { command: { type: 'string' }, timeout_sec: { type: 'integer', description: 'Time limit in seconds (max 600, default 300)' } }, required: ['command'] },
      run: async ({ command, timeout_sec }) => {
        const cmd = String(command || '').trim();
        if (!cmd) throw new Error('"command" is empty');
        const cwd = root();
        fs.mkdirSync(cwd, { recursive: true });
        if (opts.signal && opts.signal.aborted) throw new Error('Stopped by the user');
        const ok = await opts.approve(cmd, cwd);
        if (!ok) return { content: [{ type: 'text', text: 'The user declined to run this command. Do not run it again; ask the user or continue another way.' }], isError: true };
        const limit = Math.min(600, Math.max(1, +timeout_sec || 0)) * 1000 || opts.timeoutMs || 300000;
        return new Promise(resolve => {
          const win = process.platform === 'win32';
          const child = spawn(win ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh', win ? ['/d', '/s', '/c', cmd] : ['-c', cmd], { cwd, env: cleanEnv(opts.secrets), windowsHide: true, windowsVerbatimArguments: win });
          let out = '', done = false;
          const add = d => { if (out.length < 4e6) out += d; };
          child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
          child.stdout.on('data', add); child.stderr.on('data', add);
          const finish = (code, why) => {
            if (done) return; done = true; clearTimeout(t); if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
            const head = why || `Exit code ${code}`;
            resolve({ content: [{ type: 'text', text: `$ ${cmd}\n(cwd: ${cwd})\n${head}\n${clip(out.trim()) || '(no output)'}` }], isError: why ? true : code !== 0 });
          };
          const onAbort = () => { killTree(child); finish(null, 'Stopped by the user'); };
          const t = setTimeout(() => { killTree(child); finish(null, `Timed out after ${limit / 1000} s and was stopped`); }, limit);
          if (opts.signal) opts.signal.addEventListener('abort', onAbort);
          child.on('error', e => finish(null, 'Could not start: ' + e.message));
          child.on('close', code => finish(code));
          child.stdin.end();
        });
      },
    },
  ];
}

/**
 * Check a tool input against the tool's JSON schema (the subset the Vibe Magic tools use: type, properties, required, enum,
 * items, additionalProperties). With eager input streaming the API does not validate inputs, so the chat does it here.
 * Returns null when valid, else a short reason.
 */
function validate(schema, v, at = 'input') {
  if (!schema || typeof schema !== 'object') return null;
  const t = schema.type;
  const typeOk = !t ? true
    : t === 'object' ? v !== null && typeof v === 'object' && !Array.isArray(v)
    : t === 'array' ? Array.isArray(v)
    : t === 'integer' ? Number.isInteger(v)
    : t === 'number' ? typeof v === 'number' && isFinite(v)
    : t === 'string' ? typeof v === 'string'
    : t === 'boolean' ? typeof v === 'boolean'
    : true;
  if (!typeOk) return `${at} must be ${/^[aeiou]/.test(t) ? 'an' : 'a'} ${t}`;
  if (schema.enum && !schema.enum.includes(v)) return `${at} must be one of: ${schema.enum.join(', ')}`;
  if (t === 'array' && schema.items) for (let i = 0; i < v.length; i++) { const e = validate(schema.items, v[i], `${at}[${i}]`); if (e) return e; }
  if (t === 'object') {
    for (const k of schema.required || []) if (v[k] === undefined) return `${at}.${k} is required`;
    const props = schema.properties || {};
    for (const [k, val] of Object.entries(v)) {
      if (props[k]) { const e = validate(props[k], val, `${at}.${k}`); if (e) return e; }
      else if (schema.additionalProperties === false) return `${at}.${k} is not allowed`;
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') { const e = validate(schema.additionalProperties, val, `${at}.${k}`); if (e) return e; }
    }
  }
  return null;
}

module.exports = { apiTool, runTool, createFsTools, resolveRoot, scoped, within, expandPath, cleanEnv, validate };
