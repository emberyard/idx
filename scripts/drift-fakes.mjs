#!/usr/bin/env node
// IDX-730: `pnpm drift:fakes`. Runs each fake CLI (scripts/live, packages/adapter-gemini/src/fixtures) through a short scripted session,
// reduces every message it sends to a shape (paths, JSON types, enum values), and compares that with the newest REAL capture fixture of
// the same CLI. It fails with a readable list when the fake sends a field the real CLI never did, never sends one the capture shows,
// uses another type, or uses another enum value. Known, explained gaps live in scripts/drift-fakes.allow.json; an entry that no longer
// matches anything is reported as stale and fails too, so the list can only shrink. No network, no real CLI, no login: it only spawns
// the fakes with `node`. How to refresh a capture: docs/DEVELOPING.md "Fake CLI drift check".
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { applyAllow, badAllowEntries, collect, compareBuckets, messageKey, serverMessages } from './drift-fakes-lib.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const at = (p) => join(ROOT, p);
const FX = {
  grok: at('packages/adapter-grok/src/fixtures/grok-1.0.67-acp.jsonl'),
  grokTool: at('packages/adapter-grok/src/fixtures/grok-1.0.67-tool-acp.jsonl'),
  gemini: at('packages/adapter-gemini/src/fixtures/gemini-0.64.0-acp.jsonl'),
  cursorIn: at('packages/adapter-cursor/src/fixtures/cursor-2026.01.23-signed-in-acp.jsonl'),
  cursorOut: at('packages/adapter-cursor/src/fixtures/cursor-2026.01.23-signed-out-acp.jsonl'),
  cursorNew: at('packages/adapter-cursor/src/fixtures/cursor-2026.10.22-session-new.json'),
  claude: at('packages/adapter-claude/test/fixtures/claude-2.1.295-result-usage.json'),
};

/** Drive an ACP fake: send each step, answer what the server asks of the client, collect every server message. */
async function driveAcp({ script, args, env = {}, steps, timeoutMs = 20000 }) {
  const cwd = mkdtempSync(join(tmpdir(), 'idx-drift-'));
  const child = spawn(process.execPath, [script, ...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, FAKE_CLI_MB: '1', ...env } });
  const got = []; const ids = new Map(); const waiting = new Map();
  let nextId = 0; let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const write = (o) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  createInterface({ input: child.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    got.push({ msg: m, methodOfId: (id) => ids.get(id) });
    if (m.method !== undefined && m.id !== undefined) { // a request to us: answer it the way a client says yes
      if (m.method === 'session/request_permission') {
        const o = m.params?.options ?? []; const pick = o.find((x) => x.kind === 'allow_once') ?? o[0];
        write({ id: m.id, result: { outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } } });
      } else write({ id: m.id, result: null });
    } else if (m.id !== undefined && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  });
  const ctx = { cwd, results: {} };
  const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
  try {
    for (const step of steps) {
      const { method, params } = step(ctx);
      const id = ++nextId; ids.set(id, method);
      const reply = new Promise((resolve, reject) => { waiting.set(id, resolve); child.once('exit', () => reject(new Error(`${script} exited during ${method}\n${stderr}`))); });
      write({ id, method, params });
      const answer = await reply;
      ctx.results[method] = answer.result ?? answer.error;
      if (method === 'session/new' && answer.result?.sessionId) ctx.sessionId = answer.result.sessionId;
      await new Promise((r) => setTimeout(r, 80)); // let trailing notifications land
    }
  } finally { clearTimeout(timer); child.kill('SIGKILL'); rmSync(cwd, { recursive: true, force: true }); }
  return got;
}

const bucketsOf = (messages, dynamicKeys) => {
  const b = new Map();
  for (const { msg, methodOfId } of messages) { const k = messageKey(msg, methodOfId); if (k) collect(b, k.key, k.body, dynamicKeys); }
  return b;
};
const fromCapture = (files, opts = {}) => bucketsOf(files.flatMap((f) => serverMessages(readFileSync(f, 'utf8'), opts)), opts.dynamicKeys);
const sid = (c) => c.sessionId;
const acpPrompt = (text) => (c) => ({ method: 'session/prompt', params: { sessionId: sid(c), prompt: [{ type: 'text', text }] } });
const acpInit = (extra = {}) => () => ({ method: 'initialize', params: { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } }, ...extra } });
const acpNew = () => (c) => ({ method: 'session/new', params: { cwd: c.cwd, mcpServers: [] } });

// One entry per CLI. `capture` buckets come from the newest real fixtures, `fake` buckets from running the fake. `scope` limits the paths compared.
const CLIS = [
  {
    cli: 'grok', version: '1.0.67',
    capture: () => fromCapture([FX.grok, FX.grokTool]),
    fake: async () => bucketsOf(await driveAcp({
      script: at('scripts/live/fake-grok.mjs'), args: ['agent', '--no-leader', 'stdio'],
      steps: [acpInit(), acpNew(), (c) => ({ method: 'session/set_mode', params: { sessionId: sid(c), modeId: 'plan' } }),
        (c) => ({ method: 'session/set_config_option', params: { sessionId: sid(c), configId: 'reasoning_effort', value: 'low' } }),
        acpPrompt('hi'), acpPrompt('!edit'), acpPrompt('!permission ls')],
    })),
  },
  {
    cli: 'gemini', version: '0.64.0',
    capture: () => fromCapture([FX.gemini]),
    fake: async () => bucketsOf(await driveAcp({
      script: at('scripts/live/fake-gemini-acp.mjs'), args: ['--acp'],
      steps: [acpInit({ clientInfo: { name: 'idx', title: 'IDX', version: '0.0.0' } }), acpNew(),
        (c) => ({ method: 'session/set_model', params: { sessionId: sid(c), modelId: 'fake-gemini-pro' } }),
        (c) => ({ method: 'session/set_mode', params: { sessionId: sid(c), modeId: 'plan' } }),
        acpPrompt('hi'), acpPrompt('!permission ls'),
        (c) => ({ method: 'session/load', params: { sessionId: sid(c), cwd: c.cwd, mcpServers: [] } })],
    })),
  },
  {
    cli: 'cursor', version: '2026.01.23 (old shape)',
    capture: () => fromCapture([FX.cursorIn], { rawMethodOfId: { 1: 'initialize', 2: 'session/new', 3: 'session/set_mode' } }),
    fake: async () => bucketsOf(await driveAcp({
      script: at('scripts/live/fake-cursor-acp.mjs'), args: ['acp'], env: { FAKE_CURSOR_STATE: 'signed_in', FAKE_CURSOR_SHAPE: 'old' },
      steps: [acpInit(), acpNew(), (c) => ({ method: 'session/set_mode', params: { sessionId: sid(c), modeId: 'default' } })],
    })),
  },
  {
    cli: 'cursor-signed-out', version: '2026.01.23',
    capture: () => fromCapture([FX.cursorOut], { rawMethodOfId: { 1: 'initialize', 2: 'session/new' } }),
    fake: async () => {
      const got = await driveAcp({ script: at('scripts/live/fake-cursor-acp.mjs'), args: ['acp'], env: { FAKE_CURSOR_STATE: 'signed_out' }, steps: [acpInit(), acpNew()] }).catch(() => []);
      return bucketsOf(got);
    },
  },
  {
    cli: 'cursor-new', version: '2026.10.22 (new shape)',
    capture: () => fromCapture([FX.cursorNew], { rawMethodOfId: { 2: 'session/new' } }),
    fake: async () => bucketsOf(await driveAcp({
      script: at('scripts/live/fake-cursor-acp.mjs'), args: ['acp'], env: { FAKE_CURSOR_STATE: 'signed_in', FAKE_CURSOR_SHAPE: 'new' },
      steps: [acpInit(), acpNew()],
    })),
    kinds: ['session/new#result'], // the fixture holds this one answer only
  },
];

/** Claude: the fixture is the `result` message's usage block of one `claude -p --output-format json` run (the other fields were not kept). */
async function claudeBuckets() {
  const cwd = mkdtempSync(join(tmpdir(), 'idx-drift-'));
  const child = spawn(process.execPath, [at('scripts/live/fake-claude-sdk.mjs'), '--input-format', 'stream-json', '--output-format', 'stream-json'], { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, CLAUDE_CONFIG_DIR: join(cwd, 'cfg'), FAKE_CLI_MB: '1' } });
  const got = [];
  const done = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('fake claude sent no result')), 15000);
    createInterface({ input: child.stdout }).on('line', (l) => { try { const m = JSON.parse(l); got.push(m); if (m.type === 'result') { clearTimeout(t); resolve(); } } catch { /* not JSON */ } });
  });
  child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } }) + '\n');
  try { await done; } finally { child.kill('SIGKILL'); rmSync(cwd, { recursive: true, force: true }); }
  const b = new Map();
  for (const m of got) if (m.type === 'result') collect(b, 'result', m, ['modelUsage']);
  return b;
}
function claudeCapture() {
  const j = JSON.parse(readFileSync(FX.claude, 'utf8'));
  const b = new Map();
  collect(b, 'result', { usage: j.usage, modelUsage: j.modelUsage, total_cost_usd: j.total_cost_usd, num_turns: j.num_turns }, ['modelUsage']);
  return b;
}
CLIS.push({ cli: 'claude', version: '2.1.295 (result usage only)', capture: claudeCapture, fake: claudeBuckets, scope: ['usage', 'modelUsage', 'total_cost_usd', 'num_turns'] });

// ---- run ----
const allow = JSON.parse(readFileSync(at('scripts/drift-fakes.allow.json'), 'utf8')).entries;
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const verbose = process.argv.includes('--verbose');
const bad = badAllowEntries(allow);
let failed = bad.length > 0;
for (const a of bad) console.error(`allow list: entry needs an id and a reason of at least 12 characters: ${JSON.stringify(a)}`);

const usedAllow = new Set();
for (const c of CLIS) {
  if (only.length && !only.includes(c.cli.split('-')[0]) && !only.includes(c.cli)) continue;
  let findings;
  try { findings = compareBuckets(c.capture(), await c.fake(), { scope: c.scope, kinds: c.kinds }); } catch (e) { console.log(`FAIL ${c.cli}: could not run (${e.message})`); failed = true; continue; }
  const mine = allow.filter((a) => a.id.startsWith(`${c.cli}|`)).map((a) => ({ ...a, id: a.id.slice(c.cli.length + 1) }));
  const { failing, allowed, stale } = applyAllow(findings, mine);
  for (const a of mine) if (!stale.includes(a)) usedAllow.add(`${c.cli}|${a.id}`);
  const status = failing.length || stale.length ? 'FAIL' : 'ok  ';
  console.log(`${status} ${c.cli} ${c.version}: ${failing.length} drift, ${allowed.length} allowed, ${stale.length} stale allow entries`);
  for (const f of failing) console.log(`     drift  ${f.text}\n            id: ${c.cli}|${f.id}`);
  for (const s of stale) console.log(`     stale  allow entry matches nothing any more: ${c.cli}|${s.id}`);
  if (verbose) for (const a of allowed) console.log(`     allowed ${a.text}  (${a.reason})`);
  if (failing.length || stale.length) failed = true;
}
if (failed) {
  console.log('\nFix the fake (scripts/live/fake-*.mjs) so it speaks what the capture shows, or, if the capture is the old one, refresh it (docs/DEVELOPING.md "Fake CLI drift check").');
  console.log('A gap that is on purpose goes into scripts/drift-fakes.allow.json with a reason.');
  process.exit(1);
}
console.log('fake CLIs match their newest captures');
