#!/usr/bin/env node
// IDX-750: record a real ACP exchange for the version gate.
//   pnpm record:acp --cli=gemini
// Spawns `gemini --acp` the way packages/adapter-gemini does (same args, same initialize and session/new),
// in a scratch folder, with the smoke env (GEMINI_CLI_TRUST_WORKSPACE, login-shell PATH). One short prompt.
// Writes packages/adapter-gemini/src/fixtures/gemini-<version>-acp.jsonl. Never writes under ~/.gemini.
// Refuses to run when CI is set (real login, a few cents). Run it as `env -u CI pnpm record:acp --cli=gemini`.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MARK = '__IDX_SMOKE_START__';
const PROMPT = 'reply with the word ok';
const CWD_PLACEHOLDER = '/tmp/idx-acp-fixture/proj';
const SESSION_PLACEHOLDER = '93445f22-a130-497a-9f6b-a774484c5818';
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EXTRA_UUIDS = [
  'b7c1d2e3-f4a5-4678-9abc-def012345678',
  'c8d2e3f4-a5b6-4789-abcd-ef0123456789',
  'd9e3f4a5-b6c7-4890-bcde-f01234567890',
  'e0f4a5b6-c7d8-4901-cdef-012345678901',
  'f1a5b6c7-d8e9-4012-def0-123456789012',
];

if (process.env.CI) {
  console.error('record:acp talks to a real CLI with a real login. It does not run in CI. Run it as: env -u CI pnpm record:acp --cli=gemini');
  process.exit(2);
}
const cli = process.argv.find((a) => a.startsWith('--cli='))?.slice(6);
if (cli !== 'gemini') {
  console.error('usage: pnpm record:acp --cli=gemini');
  process.exit(2);
}

function loginShell(script) {
  const out = execFileSync('/bin/zsh', ['-ilc', `printf '%s\\n' ${MARK}; ${script}`], { encoding: 'utf8' });
  const i = out.indexOf(MARK);
  return (i < 0 ? out : out.slice(i + MARK.length)).replace(/^\r?\n/, '').trim();
}

const bin = loginShell('command -v gemini').split('\n').filter(Boolean).at(-1);
if (!bin) { console.error('gemini is not on the login-shell PATH'); process.exit(1); }
const versionText = execFileSync(bin, ['--version'], { encoding: 'utf8' });
const version = /\d+\.\d+\.\d+/.exec(versionText)?.[0];
if (!version) { console.error(`gemini --version did not parse: ${versionText.trim()}`); process.exit(1); }

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'idx-acp-record-')));
const home = realpathSync(homedir());
const lines = [];
const t0 = Date.now();
const record = (dir, msg) => { lines.push({ t: Date.now() - t0, proc: 'A', dir, msg }); };

const env = { ...process.env, GEMINI_CLI_TRUST_WORKSPACE: 'true', NO_COLOR: '1', TERM: 'dumb' };
env.PATH = [dirname(bin), env.PATH].filter((x) => x !== undefined && x !== '').join(':');
delete env.CI;

const child = spawn(bin, ['--acp'], { cwd: scratch, env, stdio: ['pipe', 'pipe', 'pipe'] });
let stderr = '';
child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
let buf = '';
const pending = new Map();
let nextId = 1;
let finished = false;

function send(method, params) {
  const id = nextId++;
  const msg = { jsonrpc: '2.0', id, method, params };
  record('out', msg);
  child.stdin.write(`${JSON.stringify(msg)}\n`);
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); });
}

function reply(id, result) {
  const msg = { jsonrpc: '2.0', id, result };
  record('out', msg);
  child.stdin.write(`${JSON.stringify(msg)}\n`);
}

function onMessage(msg) {
  record('in', msg);
  if (typeof msg.method === 'string' && msg.id !== undefined) {
    if (msg.method === 'session/request_permission') {
      const options = msg.params?.options ?? [];
      const allow = options.find((o) => o.kind === 'allow_once') ?? options.find((o) => o.kind === 'allow_always') ?? options[0];
      reply(msg.id, allow ? { outcome: { outcome: 'selected', optionId: allow.optionId } } : { outcome: { outcome: 'cancelled' } });
    } else if (msg.method === 'fs/write_text_file' || msg.method === 'fs/read_text_file') {
      reply(msg.id, msg.method === 'fs/read_text_file' ? { content: '' } : null);
    } else {
      reply(msg.id, { outcome: { outcome: 'cancelled' } });
    }
    return;
  }
  const waiter = msg.id !== undefined ? pending.get(msg.id) : undefined;
  if (!waiter) return;
  pending.delete(msg.id);
  if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)));
  else waiter.resolve(msg.result ?? {});
}

child.stdout.on('data', (d) => {
  buf += d.toString('utf8');
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    try { onMessage(JSON.parse(line)); } catch { /* a non-JSON banner is not a JSON-RPC line */ }
  }
});

const timer = setTimeout(() => {
  finished = true;
  for (const waiter of pending.values()) waiter.reject(new Error('no answer in 90 s'));
  pending.clear();
  stopChild();
}, 90_000);
child.on('error', (e) => { if (!finished) { finished = true; clearTimeout(timer); throw e; } });
child.on('close', () => { finished = true; clearTimeout(timer); });

function stopChild() {
  try { child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy(); } catch { /* already closed */ }
  if (child.pid && child.exitCode === null) {
    try { process.kill(child.pid, 'SIGTERM'); } catch { /* already gone */ }
    const kill = setTimeout(() => { try { if (child.exitCode === null && child.pid) process.kill(child.pid, 'SIGKILL'); } catch { /* gone */ } }, 500);
    kill.unref();
  }
  child.unref();
}

try {
  const init = await send('initialize', {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: true }, terminal: false },
    clientInfo: { name: 'idx', title: 'IDX', version: '0' },
  });
  const agentVersion = init?.agentInfo?.version ?? '';
  if (agentVersion !== version) console.error(`note: --version ${version} and agentInfo.version ${agentVersion} differ`);
  const setup = await send('session/new', { cwd: scratch, mcpServers: [] });
  const sessionId = setup?.sessionId;
  if (typeof sessionId !== 'string') throw new Error('session/new returned no session id');
  const current = setup?.modes?.currentModeId;
  if (current !== undefined && current !== 'default') {
    await send('session/set_mode', { sessionId, modeId: 'default' });
  }
  const result = await send('session/prompt', { sessionId, prompt: [{ type: 'text', text: PROMPT }] });
  finished = true;
  clearTimeout(timer);
  await new Promise((r) => setTimeout(r, 400));
  stopChild();
  const text = lines.filter((l) => l.dir === 'in').map((l) => JSON.stringify(l.msg)).join('\n');
  if (!/ok/i.test(text) && result?.stopReason === 'refusal') throw new Error(`model refused: ${JSON.stringify(result)}`);
  const redacted = redact(lines, { scratch, home, sessionId });
  const header = {
    fixture: 'gemini --acp: reply with the word ok',
    version,
    captured: new Date().toISOString().slice(0, 10),
    note: 'Real gemini --acp (initialize, session/new, one prompt). Scrubbed: home and scratch paths, session and other ids, emails, account ids, tokens. stderr dropped. Drift still compares the fake with gemini-0.64.0-acp.jsonl (the scripted tool exchange).',
  };
  const outPath = join(ROOT, 'packages/adapter-gemini/src/fixtures', `gemini-${version}-acp.jsonl`);
  writeFileSync(outPath, `${JSON.stringify(header)}\n${redacted.map((l) => JSON.stringify(l)).join('\n')}\n`);
  console.log(`recorded ${version} (${redacted.length} lines) ${outPath}`);
  console.log(`stopReason ${result?.stopReason ?? 'none'}`);
} catch (err) {
  stopChild();
  console.error(err instanceof Error ? err.message : String(err));
  if (stderr.trim()) console.error(stderr.slice(0, 2000));
  process.exit(1);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

function redact(rows, ctx) {
  const uuidMap = new Map();
  if (ctx.sessionId) uuidMap.set(ctx.sessionId.toLowerCase(), SESSION_PLACEHOLDER);
  let extra = 0;
  const mapUuid = (id) => {
    const k = id.toLowerCase();
    if (uuidMap.has(k)) return uuidMap.get(k);
    const next = EXTRA_UUIDS[extra++] ?? `00000000-0000-4000-8000-${String(extra).padStart(12, '0')}`;
    uuidMap.set(k, next);
    return next;
  };
  const scratchForms = [...new Set([ctx.scratch, ctx.scratch.replace(/^\/private/, ''), ctx.scratch.replace(/^\/tmp/, '/private/tmp')])];
  const homeForms = [...new Set([ctx.home, ctx.home.replace(/^\/private/, '')])];
  const walk = (v, key) => {
    if (typeof v === 'string') return redactString(v, key);
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, val] of Object.entries(v)) o[k] = walk(val, k);
      return o;
    }
    return v;
  };
  const redactString = (s, key) => {
    if (/token|secret|authorization|password|api[-_]?key|refresh/i.test(key ?? '') && s.length > 0) return 'REDACTED';
    if (/^(email|account|accountId|account_id|userId|user_id|sub)$/i.test(key ?? '')) {
      if (s.includes('@')) return 'user@example.com';
      if (/^\d{6,}$/.test(s)) return '0';
    }
    let out = s;
    for (const p of scratchForms) out = out.split(p).join(CWD_PLACEHOLDER);
    for (const p of homeForms) out = out.split(p).join('/home/user');
    out = out.replace(/\/Users\/[^/"'\s]+/g, '/home/user');
    out = out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, 'user@example.com');
    out = out.replace(/\bya29\.[A-Za-z0-9._-]+\b/g, 'REDACTED');
    out = out.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, 'REDACTED');
    out = out.replace(UUID_RE, (id) => mapUuid(id));
    return out;
  };
  return rows.map((row) => ({ t: row.t, proc: row.proc, dir: row.dir, msg: walk(row.msg, '') }));
}
