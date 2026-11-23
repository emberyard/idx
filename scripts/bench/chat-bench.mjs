#!/usr/bin/env node
// IDX-254 `pnpm bench:chat`: how much time does IDX itself add between "send" and "first words", compared with the plain Claude Code CLI?
//
//   pnpm bench:chat                      FAKE mode ($0, no model, safe for CI). Runs the real host + real Claude driver + Agent SDK against a
//                                        fake `claude` (scripts/bench/fake-claude-stream.mjs) that stamps when it receives a message and when
//                                        it writes the first delta. IDX overhead = what is left after subtracting that known CLI part.
//                                        --check compares with docs/perf/chat-bench-baseline.json and exits 1 on a regression.
//   pnpm bench:chat --real --yes-spend-tokens [--turns 8]
//                                        REAL mode, OPT-IN. SPENDS TOKENS on your own Claude subscription: `--turns` real model turns (default 8,
//                                        hard cap 60) split between a bare CLI chat and an IDX host chat, interleaved, model = --model (default
//                                        `haiku`, check your CLI's model list). Each fresh chat can load tens of thousands of cached input tokens
//                                        from your hooks/plugins/MCP. Prompt: "Reply with the single word OK".
// Needs `pnpm build` first. Options: --n <fake turns, 30> --warmup <3> --model <alias> --out <json file> --update-baseline
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const REAL = flag('real');
const HARD_CAP_TURNS = 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.timeOrigin + performance.now();
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); if (s.length === 0) return null; const i = (s.length - 1) * p; const lo = Math.floor(i); const hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
const stat = (a) => ({ n: a.length, median: q(a, 0.5), p90: q(a, 0.9), min: q(a, 0), max: q(a, 1) });
const fmt = (v) => (v == null ? '-' : (Math.round(v * 10) / 10).toString());

if (flag('gemini-plan')) {
  // Gemini is a PAID API (billed per token on an API key): never run from here without the owner's approval. Same method, other CLI.
  console.log(`Gemini plan (NOT run): IDX gemini chat over ACP (session.create kind:'gemini', profileId:'gemini') vs \`gemini -p "<prompt>" --output-format stream-json\`,
interleaved, prompt "Reply with the single word OK", 1 cold + 6 warm turns per arm = 14 turns, plus 3 resume turns per arm = 20 turns.
Cost estimate: ~15-25k input tokens per turn (CLI system prompt + tools) x 20 turns = ~0.5M input + ~1k output tokens. At the cheapest listed
Flash-Lite rates (ai.google.dev/gemini-api/docs/pricing, fetched 2026-10-15: 3.5 Flash-Lite $0.30 in / $2.50 out per 1M; 3.1 Flash-Lite $0.25 / $1.50)
that is about $0.15 (upper bound under $1 even on a $0.75/1M Flash). Confirm the model id in the gemini CLI's own list first.`);
  process.exit(0);
}
if (!existsSync(join(ROOT, 'apps/host/dist/main.js'))) { console.error('Build first: pnpm build'); process.exit(2); }
if (REAL) {
  const turns = Number(opt('turns', 8));
  if (!flag('yes-spend-tokens')) {
    console.error('bench:chat --real SPENDS TOKENS on your Claude subscription (real model turns, plus the cached context your hooks/plugins load for each fresh chat).');
    console.error(`It would run ${turns} turns (hard cap ${HARD_CAP_TURNS}). Re-run with --yes-spend-tokens to proceed.`);
    process.exit(2);
  }
  if (!Number.isInteger(turns) || turns < 4 || turns > HARD_CAP_TURNS) { console.error(`--turns must be an integer from 4 to ${HARD_CAP_TURNS}`); process.exit(2); }
}

/** The real host (node apps/host/dist/main.js) in a scratch data dir, and a JSON-RPC client that stamps every notification. */
async function startHost(env) {
  const dir = mkdtempSync(join(tmpdir(), 'idx-bench-chat-'));
  mkdirSync(join(dir, 'data'));
  // IDX-1334: the host's full token is handed over on stdin (it is never in host.json).
  const token = randomBytes(32).toString('hex');
  const host = spawn(process.execPath, [join(ROOT, 'apps/host/dist/main.js')], { env: { PATH: process.env.PATH, USER: process.env.USER ?? 'idx', IDX_DATA_DIR: join(dir, 'data'), IDX_PHONE_DEFAULT_OFF: '1', IDX_INSECURE_SECRETS: '1', IDX_BUILD_FLAVOR: 'dev', IDX_HOST_TOKEN_STDIN: '1', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  host.stdin.end(`${token}\n`);
  let out = '';
  host.stdout.on('data', (d) => { out += d; }); host.stderr.on('data', (d) => { out += d; });
  let lock;
  for (let i = 0; i < 150 && !lock; i++) { try { lock = JSON.parse(readFileSync(join(dir, 'data', 'host.json'), 'utf8')); } catch { await sleep(100); } }
  if (!lock) throw new Error(`host did not start: ${out.slice(-500)}`);
  const ws = new WebSocket(`ws://127.0.0.1:${lock.port}/?token=${encodeURIComponent(token)}`);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let n = 0; const wait = new Map(); const subs = new Set();
  ws.onmessage = (m) => { const t = now(); const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } else if (d.method) for (const f of subs) f(d, t); };
  const call = (method, params = {}) => new Promise((r, j) => { const id = ++n; wait.set(id, (d) => (d.error ? j(new Error(`${method}: ${d.error.message}`)) : r(d.result))); ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params })); });
  await sleep(1500);
  const close = async () => { try { ws.close(); } catch { /* gone */ } host.kill('SIGTERM'); await sleep(400); };
  return { call, subs, close, dir };
}

/** One turn through the host: RPC send -> first delta / done as seen by a WebSocket client. */
async function hostTurn(h, sessionId, text) {
  const t = { first: null, last: null, done: null, deltas: 0 };
  let working = false;
  const sub = (d, at) => {
    if (d.method !== 'session.event' || d.params.sessionId !== sessionId) return;
    const e = d.params.event;
    if (e.type === 'delta') { t.first ??= at; t.last = at; t.deltas++; }
    if (e.type === 'status') { if (e.status === 'working') working = true; else if (working && t.done == null) t.done = at; }
  };
  h.subs.add(sub);
  const tSend = now();
  await h.call('session.send', { id: sessionId, input: { text } });
  t.rpcReturn = now() - tSend;
  const end = now() + 120000;
  while (t.done == null && now() < end) await sleep(5);
  await sleep(100);
  h.subs.delete(sub);
  return { tSend, ...t };
}

async function fakeMode() {
  const N = Number(opt('n', 30)); const WARM = Number(opt('warmup', 3));
  const fakeLog = join(tmpdir(), `idx-bench-fake-${process.pid}.jsonl`);
  writeFileSync(fakeLog, '');
  const home = mkdtempSync(join(tmpdir(), 'idx-bench-home-'));
  const proj = mkdtempSync(join(tmpdir(), 'idx-bench-proj-'));
  const h = await startHost({ HOME: home, IDX_CLAUDE_PATH: join(ROOT, 'scripts/bench/fake-claude-stream.mjs'), FAKE_CLAUDE_LOG: fakeLog });
  try {
    const project = await h.call('project.create', { path: proj });
    const s = await h.call('session.create', { projectId: project.id, kind: 'claude' });
    const rows = [];
    for (let i = 0; i < N; i++) {
      const r = await hostTurn(h, s.id, `bench ${i}`);
      await sleep(60);
      const ev = readFileSync(fakeLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      const lastOf = (e) => ev.filter((x) => x.event === e).at(-1);
      const fin = lastOf('in'); const fd = lastOf('firstDelta'); const ld = lastOf('lastDelta');
      rows.push({ turn: i + 1, toCli: fin.t - r.tSend, cliToHost: r.first - fd.t, lastDeltaLag: r.last - ld.t, sendRpc: r.rpcReturn, total: (fin.t - r.tSend) + (r.first - fd.t) });
    }
    const w = rows.slice(WARM);
    const res = { mode: 'fake', turns: N, warmupDropped: WARM, load: loadavg()[0].toFixed(1), node: process.version, at: new Date().toISOString(),
      metrics: { 'send -> CLI stdin (ms)': stat(w.map((r) => r.toCli)), 'CLI first delta -> client (ms)': stat(w.map((r) => r.cliToHost)), 'IDX overhead to first token (ms)': stat(w.map((r) => r.total)), 'last delta lag at client (ms)': stat(w.map((r) => r.lastDeltaLag)), 'session.send RPC (ms)': stat(w.map((r) => r.sendRpc)) } };
    return res;
  } finally { await h.close(); }
}

async function realMode() {
  const T = Number(opt('turns', 8)); const model = opt('model', 'haiku');
  const per = Math.floor(T / 2);
  const claude = process.env.IDX_CLAUDE_PATH || execFileSync('/bin/sh', ['-c', 'command -v claude || ls ~/.local/bin/claude'], { encoding: 'utf8' }).trim().split('\n').pop();
  const proj = mkdtempSync(join(tmpdir(), 'idx-bench-proj-'));
  const prompt = 'Reply with the single word OK';
  console.error(`REAL mode: ${per * 2} model turns on your subscription (model ${model}, ${claude}). Hard cap ${HARD_CAP_TURNS}.`);
  const env = {}; for (const [k, v] of Object.entries(process.env)) if (!(k === 'CLAUDECODE' || k.startsWith('CLAUDE') || k.startsWith('ANTHROPIC'))) env[k] = v;
  env.CLAUDE_CODE_FORCE_SESSION_PERSISTENCE = '1'; env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS = '1';
  // A: bare CLI, same transport (stream-json both ways), no IDX code.
  const child = spawn(claude, ['--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json', '--model', model, '--setting-sources=user,project,local', '--include-hook-events', '--include-partial-messages', '--replay-user-messages', '--settings', '{"remoteControlAtStartup":false}'], { cwd: proj, env, stdio: ['pipe', 'pipe', 'ignore'] });
  let cur = null; let buf = '';
  child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); const t = now(); if (!cur) continue; if (l.includes('"text_delta"')) cur.first ??= t; if (l.startsWith('{"type":"result"')) { cur.done = t; cur.resolve(); } } });
  const rawTurn = () => new Promise((resolve) => { cur = { t0: now(), first: null, done: null, resolve }; child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] } }) + '\n'); setTimeout(resolve, 120000); }).then(() => ({ first: cur.first - cur.t0, done: cur.done - cur.t0 }));
  // B: IDX host (real driver, real Agent SDK, WebSocket client).
  const h = await startHost({ HOME: homedir(), ...Object.fromEntries(Object.entries(env).filter(([k]) => k !== 'HOME')) });
  const rawRows = []; const idxRows = []; let used = 0;
  try {
    const project = await h.call('project.create', { path: proj });
    const s = await h.call('session.create', { projectId: project.id, kind: 'claude', model });
    for (let i = 0; i < per; i++) {
      const order = i % 2 === 0 ? ['raw', 'idx'] : ['idx', 'raw']; // interleaved, order alternates
      for (const who of order) {
        if (used >= HARD_CAP_TURNS || used >= per * 2) break;
        used++;
        const load = loadavg()[0].toFixed(1);
        if (who === 'raw') { const r = await rawTurn(); rawRows.push({ turn: i + 1, load, ...r }); }
        else { const r = await hostTurn(h, s.id, prompt); idxRows.push({ turn: i + 1, load, first: r.first - r.tSend, done: r.done - r.tSend }); }
      }
    }
  } finally { child.stdin.end(); child.kill('SIGTERM'); await h.close(); }
  const warm = (rows) => rows.filter((r) => r.turn > 1);
  return { mode: 'real', turnsUsed: used, hardCap: HARD_CAP_TURNS, model, at: new Date().toISOString(), note: 'warm = turn 2 onward; the model/network time dominates the spread, compare medians with that in mind',
    raw: { first: stat(warm(rawRows).map((r) => r.first)), done: stat(warm(rawRows).map((r) => r.done)), rows: rawRows },
    idx: { first: stat(warm(idxRows).map((r) => r.first)), done: stat(warm(idxRows).map((r) => r.done)), rows: idxRows } };
}

const result = REAL ? await realMode() : await fakeMode();
console.log(JSON.stringify(result, null, 2));
if (opt('out')) writeFileSync(opt('out'), JSON.stringify(result, null, 2) + '\n');
if (!REAL) {
  const BASE = join(ROOT, 'docs/perf/chat-bench-baseline.json');
  if (flag('update-baseline')) { mkdirSync(dirname(BASE), { recursive: true }); writeFileSync(BASE, JSON.stringify(result, null, 2) + '\n'); console.error(`baseline written: ${BASE}`); }
  if (flag('check')) {
    const base = JSON.parse(readFileSync(BASE, 'utf8'));
    const key = 'IDX overhead to first token (ms)';
    const got = result.metrics[key].median; const was = base.metrics[key].median;
    const limit = Math.max(was * 2, was + 25); // generous: a busy machine/CI runner is noisy; this catches a real regression (tens of ms), not jitter
    console.error(`bench:chat check: median ${fmt(got)} ms vs baseline ${fmt(was)} ms (limit ${fmt(limit)} ms, load ${result.load})`);
    if (got > limit) { console.error('FAIL: IDX overhead to first token regressed'); process.exit(1); }
  }
}
process.exit(0);
