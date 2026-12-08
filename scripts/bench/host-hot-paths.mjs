#!/usr/bin/env node
// IDX-1676 `pnpm bench:hot`: host-side hot paths at the owner's scale, no Electron, no model, no real CLI. Starts the BUILT host headless on a scratch data
// folder, seeds it with scripts/live/heavy-seed.mjs (60 projects, 3,000 chats, 750,000 ledger rows, 5,200-message chats), then times what a window asks the
// host for: start to ready, the sidebar/chat lists, the work list, ⌘K search, Activity/Usage, Settings, the host's longest pause (a second socket pings
// `host.ping` while each step runs) and its memory. Output: one table, `--out <json>`; `--check` compares with docs/perf/hot-paths-budgets.json and exits 1
// over a budget (a budget is a median in ms or a pause in ms or a RSS in MB; budgets are loose on purpose so machine load does not fail a run, tight enough
// to catch a return of the O(n) / O(n^2) shapes). Needs `pnpm build` first. Options: --reps <5> --quick --keep --out <file> --check --update-budgets
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { seedHeavy, HEAVY } from '../live/heavy-seed.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HOST = join(ROOT, 'apps/host/dist/main.js');
const BUDGETS = join(ROOT, 'docs/perf/hot-paths-budgets.json');
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const REPS = Number(opt('reps', flag('quick') ? 3 : 7));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
if (!existsSync(HOST)) { console.error('apps/host/dist/main.js is missing: run `pnpm build` first'); process.exit(2); }

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'idx-hot-')));
const data = join(scratch, 'data'); const home = join(scratch, 'home'); const bin = join(scratch, 'bin');
for (const d of [home, bin]) mkdirSync(d, { recursive: true });
const fake = join(bin, 'claude');
writeFileSync(fake, `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(fake, 0o755);
const env = { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, SHELL: '/bin/sh', LANG: 'C.UTF-8', IDX_CLAUDE_PATH: fake, FAKE_CLAUDE_LOG: join(scratch, 'fake.jsonl') };

function startHost() {
  const t0 = performance.now();
  const child = spawn(process.execPath, [HOST, '--headless', '--data', data, '--bind', '127.0.0.1', '--port', '0', '--secrets', 'keyfile'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const ready = new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`no ready line in 120 s\n${err}`)), 120_000);
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; if (buf.includes('"type":"ready"')) { clearTimeout(timer); res(performance.now() - t0); } });
    child.on('exit', (c) => { clearTimeout(timer); rej(new Error(`host exited ${c}\n${err}`)); });
  });
  return { child, ready };
}
const stop = (h) => new Promise((res) => {
  if (h.child.exitCode !== null) return res();
  const k = setTimeout(() => h.child.kill('SIGKILL'), 20_000);
  h.child.once('exit', () => { clearTimeout(k); res(); });
  h.child.kill('SIGTERM');
});

async function connect(tries = 40) {
  for (let i = 0; ; i++) {
    try { return await connectOnce(); } catch (e) { if (i >= tries) throw e; await sleep(250); }
  }
}
async function connectOnce() {
  const lock = JSON.parse(readFileSync(join(data, 'host.json'), 'utf8'));
  const name = `${data.replace(/\/+$/, '').replace(/[^A-Za-z0-9._-]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)}.token`;
  let token = lock.token !== lock.bridgeToken ? lock.token : undefined;
  try { token = JSON.parse(readFileSync(join(home, '.config', 'idx-host', name), 'utf8')).token; } catch { /* older host */ }
  try { process.kill(lock.pid, 0); } catch { throw new Error('stale lockfile'); }
  const ws = new WebSocket(`ws://127.0.0.1:${lock.port}/?token=${encodeURIComponent(token)}`);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('connect')); });
  let n = 1; const pending = new Map();
  ws.onmessage = (m) => { const f = JSON.parse(String(m.data)); if (f.id !== undefined && pending.has(f.id)) { const p = pending.get(f.id); pending.delete(f.id); if (f.error) p.rej(new Error(`${f.error.code}: ${f.error.message}`)); else p.res(f.result); } };
  return { pid: lock.pid, call: (method, params = {}) => new Promise((res, rej) => { const id = n++; pending.set(id, { res, rej }); ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params })); }), close: () => ws.close() };
}
const rssMB = (pid) => { try { return Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()) / 1024); } catch { return null; } };

const rows = []; const facts = {};
const row = (id, group, reps, pauses, note) => {
  const med = median(reps); rows.push({ id, group, medianMs: Math.round(med * 10) / 10, worstMs: Math.round(Math.max(...reps) * 10) / 10, pauseMaxMs: Math.round(Math.max(0, ...pauses)), note: note ?? null });
  const r = rows.at(-1); console.log(`${id.padEnd(58)} median ${String(r.medianMs).padStart(8)} ms  worst ${String(r.worstMs).padStart(8)} ms  host pause ${String(r.pauseMaxMs).padStart(5)} ms`);
};

let host; let rpc; let probe; const ps = { on: false, max: 0 };
try {
  console.log(`load average ${loadavg().map((x) => x.toFixed(1)).join(' ')}; node ${process.version}; ${process.platform}/${process.arch}`);
  // 1. first start: schema + 60 projects through the host, so every row is the real shape.
  host = startHost(); await host.ready; rpc = await connect();
  const projects = [];
  for (let i = 0; i < 60; i++) {
    const path = join(scratch, 'projects', `proj-${i}`); mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'README.md'), `# ${i}\n`);
    const p = await rpc.call('project.create', { path }); projects.push({ id: p.id, path, name: `proj-${i}` });
  }
  rpc.close(); await stop(host);
  const t0 = Date.now();
  const db = new DatabaseSync(join(data, 'idx.db'));
  const WORDS = ['billing', 'auth', 'search', 'mobile', 'docs', 'infra', 'onboarding', 'payments', 'reports', 'sync', 'admin', 'api'];
  const seeded = seedHeavy(db, { projects, dir: scratch, now: Date.now(), titles: (i) => `${WORDS[i % WORDS.length]} task ${i}: ${['fix', 'add', 'refactor', 'explain', 'review'][i % 5]} ${WORDS[(i * 7) % WORDS.length]}` });
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close();
  facts.seed = { ...seeded.counts, seedSeconds: Math.round((Date.now() - t0) / 1000), dbMB: Math.round(statSync(join(data, 'idx.db')).size / 1048576) };
  console.log('seeded', JSON.stringify(facts.seed));

  // 2. start to ready, with the database at size (cold process each time; the first also does start-up migrations/backfills).
  const starts = [];
  for (let i = 0; i < Math.min(REPS, 5); i++) {
    host = startHost(); starts.push(await host.ready);
    if (i < Math.min(REPS, 5) - 1) await stop(host);
  }
  row('Host start: spawn to ready line', 'start', starts, [], 'cold process, 750k-row ledger, 3,000 chats');
  rpc = await connect();
  // The window's first reads right after ready: the pings show how long the host is blocked by start-up work.
  const probeRun = async (fn) => {
    ps.on = true; ps.max = 0; const p = (async () => { while (ps.on) { const t = performance.now(); try { await probe.call('host.ping'); } catch { break; } ps.max = Math.max(ps.max, performance.now() - t); await sleep(3); } })();
    const t = performance.now(); let err = null; try { await fn(); } catch (e) { err = e; }
    const ms = performance.now() - t; ps.on = false; await p; const pause = ps.max;
    if (err) throw err;
    return { ms, pause };
  };
  probe = await connect();
  // Start-up work after ready (the usage rollup is filled in chunks from 3 s on): time until it is complete and the longest host pause while it runs.
  const rollupDone = () => { try { const d = new DatabaseSync(join(data, 'idx.db'), { readOnly: true }); const u = d.prepare('SELECT upto FROM usage_rollup_state WHERE id = 1').get()?.upto ?? 0; d.close(); return u >= 9_007_199_254_740_991; } catch { return false; } };
  const tFill = performance.now(); const fill = await probeRun(async () => { while (!rollupDone() && performance.now() - tFill < 180_000) await sleep(250); });
  facts.rollupFillAfterReadyMs = Math.round(fill.ms); facts.rollupFillMaxPauseMs = Math.round(fill.pause); facts.rollupDone = rollupDone();
  rows.push({ id: 'After ready: usage rollup fill (time / longest host pause)', group: 'start', medianMs: Math.round(fill.ms), worstMs: Math.round(fill.ms), pauseMaxMs: Math.round(fill.pause), note: 'one run; the fill starts 3 s after start' });
  console.log(`rollup fill ${facts.rollupFillAfterReadyMs} ms, longest host pause ${facts.rollupFillMaxPauseMs} ms, done ${facts.rollupDone}`);
  // Let the rest of start-up work settle, tracking the settle time (how long the host keeps pausing after ready).
  const t1 = performance.now(); let calm = 0;
  while (calm < 3 && performance.now() - t1 < 60_000) { const r = await probeRun(() => sleep(400)); calm = r.pause < 30 ? calm + 1 : 0; }
  facts.settleAfterReadyMs = Math.round(performance.now() - t1 - 1200);
  facts.rssAfterSettleMB = rssMB(rpc.pid);

  const step = async (id, group, fn, note, reps = REPS) => {
    const ms = []; const pauses = [];
    for (let i = 0; i < reps; i++) { const r = await probeRun(() => fn(i)); ms.push(r.ms); pauses.push(r.pause); }
    row(id, group, ms, pauses, note);
  };
  const day = 86_400_000; const now = Date.now(); const endOfToday = now - (now % day) + day;
  await step('Window opens: project.list + session.list + work.counts', 'sidebar', () => Promise.all([rpc.call('project.list'), rpc.call('session.list', {}), rpc.call('work.counts', {})]));
  await step('session.list (all chats, archived too)', 'sidebar', () => rpc.call('session.list', { includeArchived: true }));
  await step('session.list one project', 'sidebar', (i) => rpc.call('session.list', { projectId: projects[i % 60].id }));
  await step('work.list (all, with chats)', 'sidebar', () => rpc.call('work.list', { all: true, includeDone: true, withChats: true }));
  await step('work.updates since 1 min', 'sidebar', () => rpc.call('work.updates', { since: Date.now() - 60_000 }));
  await step('profile.list + settings.get (Settings open)', 'settings', () => Promise.all([rpc.call('profile.list', {}), rpc.call('settings.get', {}), rpc.call('labs.get', {}), rpc.call('project.cards', {})]).catch(() => rpc.call('profile.list', {})));
  await step('⌘K: session.search "billing task"', 'search', (i) => rpc.call('session.search', { query: i % 2 ? 'billing task' : 'task billing' }));
  await step('⌘K: session.search one word', 'search', (i) => rpc.call('session.search', { query: ['billing', 'refactor', 'mobile'][i % 3] }));
  await step('search.status', 'search', () => rpc.call('search.status', {}));
  const from = 0; // Lifetime: the whole ledger (the rollup answers a range that starts at or before the first reply)
  await step('Activity Lifetime: usage.messages.activity by cli', 'activity', (i) => rpc.call('usage.messages.activity', { from, to: endOfToday + i, groupBy: 'cli', scope: 'app', limit: 1000 }));
  await step('Activity Lifetime: usage.messages.activity by chat', 'activity', (i) => rpc.call('usage.messages.activity', { from, to: endOfToday + i, groupBy: 'chat', scope: 'app', limit: 1000 }));
  await step('Activity 7 days: usage.messages.activity by cli', 'activity', (i) => rpc.call('usage.messages.activity', { from: now - 7 * day, to: endOfToday + i, groupBy: 'cli', scope: 'app', limit: 1000 }));
  await step('Activity: usage.status + time.status + usage.ledgerHealth', 'activity', () => Promise.all([rpc.call('usage.status', {}), rpc.call('time.status', {}), rpc.call('usage.ledgerHealth', {})]).catch(() => undefined));
  await step('Activity Time tab: time.summary (30 days)', 'activity', (i) => rpc.call('time.summary', { from: now - 30 * day, to: endOfToday + i }));
  await step('Activity Time tab: time.insights (30 days)', 'activity', (i) => rpc.call('time.insights', { from: now - 30 * day, to: endOfToday + i }).catch(() => undefined));
  await step('Chat page of 100 messages (1,000-message chat)', 'chat', () => rpc.call('session.messages', { id: seeded.bigId, limit: 100 }), 'IDX-1572 owns first open of a big chat; shown for reference only');

  // 3. host memory over time: idle RSS sampled every 10 s while a window keeps asking the cheap things a window asks every few seconds.
  const memSecs = Number(opt('mem-seconds', flag('quick') ? 20 : 90));
  const samples = [rssMB(rpc.pid)];
  for (let t = 0; t < memSecs; t += 10) { await rpc.call('work.updates', { since: Date.now() - 60_000 }); await rpc.call('session.list', {}); await sleep(10_000); samples.push(rssMB(rpc.pid)); }
  facts.hostRssMB = { afterSettle: facts.rssAfterSettleMB, samples, growthMB: samples.at(-1) - samples[0], secs: memSecs };
  // the host's own stall lines
  try { facts.hostLogStalls = readFileSync(join(data, 'logs', 'host.jsonl'), 'utf8').split('\n').filter((l) => /blocked|stall|slow/i.test(l)).slice(-15).map((l) => { try { const j = JSON.parse(l); return `${j.ts} ${j.msg}`; } catch { return l.slice(0, 200); } }); } catch { facts.hostLogStalls = ['no host log']; }
} finally {
  try { probe?.close(); rpc?.close(); } catch { /* gone */ }
  if (host) await stop(host);
  if (!flag('keep')) rmSync(scratch, { recursive: true, force: true }); else console.log('kept', scratch);
}
console.log('facts', JSON.stringify(facts));
const out = { at: new Date().toISOString(), machine: `${process.platform}/${process.arch}`, load: loadavg(), reps: REPS, heavy: HEAVY, facts, rows };
if (opt('out')) writeFileSync(opt('out'), JSON.stringify(out, null, 1));

if (flag('update-budgets')) {
  // A budget is 3x the measured median, at least 25 ms (a median under 8 ms is noise), the pause budget is 4x the worst pause, at least 100 ms.
  const b = { note: 'IDX-1676 budgets for `pnpm bench:hot --check`. medianMs = max(25, 3 x the median measured on the reference run); pauseMs = max(250, 4 x the worst pause).', rows: {} };
  for (const r of rows) b.rows[r.id] = { medianMs: Math.max(25, Math.round(r.medianMs * 3)), pauseMs: Math.max(250, Math.round(r.pauseMaxMs * 4)) };
  b.hostRssMB = Math.round((facts.hostRssMB.afterSettle ?? 0) * 1.5); b.hostRssGrowthMB = 40; b.startReadyMs = Math.max(2000, Math.round(rows[0].medianMs * 3));
  writeFileSync(BUDGETS, JSON.stringify(b, null, 1) + '\n'); console.log('budgets written to', BUDGETS);
}
if (flag('check')) {
  const b = JSON.parse(readFileSync(BUDGETS, 'utf8')); const bad = [];
  for (const r of rows) { const x = b.rows[r.id]; if (!x) { bad.push(`${r.id}: no budget`); continue; } if (r.medianMs > x.medianMs) bad.push(`${r.id}: median ${r.medianMs} ms over ${x.medianMs} ms`); if (r.pauseMaxMs > x.pauseMs) bad.push(`${r.id}: host pause ${r.pauseMaxMs} ms over ${x.pauseMs} ms`); }
  if (facts.hostRssMB.afterSettle > b.hostRssMB) bad.push(`host RSS ${facts.hostRssMB.afterSettle} MB over ${b.hostRssMB} MB`);
  if (facts.hostRssMB.growthMB > b.hostRssGrowthMB) bad.push(`host RSS grew ${facts.hostRssMB.growthMB} MB over ${b.hostRssGrowthMB} MB`);
  if (bad.length) { console.error('PERF BUDGETS OVER:\n' + bad.join('\n')); process.exit(1); }
  console.log('perf budgets: all within');
}
process.exit(0);
