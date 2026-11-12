#!/usr/bin/env node
// IDX-538: print (and with --run, run) the live:* suites a change can affect.
// IDX-774: when scripts/live/coverage-map.json is under 30 days old, a changed file selects the suites whose recorded
// source set contains it. A file in no set (docs, tests, tools) selects nothing. A source file the map has never seen,
// or a stale map, falls back to suite-map.mjs. A source file in >= BASE_SHARE of suites is a base file: a change that
// touches only base files (plus docs and tests) selects scripts/live/smoke-suites.json. --full is the whole release set.
//   node scripts/live/select-suites.mjs [--base origin/main] [--files a b ...] [--no-worktree] [--explain] [--full] [--no-coverage]
//   pnpm live:affected            = select-suites.mjs --run: runs the selected suites, each behind scripts/live/live-lock.sh
//   pnpm live:affected --list     only print the selection
//   pnpm live:affected --full     the full release set
//   --release-gate                IDX-543: the release gate. Shared-core files add only the smoke set (each PR already ran the full set for them); unknown paths still
//                                 select full; the slow tail and the look-only suites (RELEASE_POST_PUBLISH) are left for after publish. Implies --with-smoke
//   --with-smoke                  also run RELEASE_SMOKE
//   --except a,b                  drop these suites from the selection (the post-publish run = full set minus what the gate already ran)
// Output: one suite name per line (package.json order). Empty output = no live suite needed.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync, readlinkSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadavg } from 'node:os';
import { SMOKE, RELEASE_POST_PUBLISH, META, MEASUREMENT, RUN_AS, releaseSmokeFirst, rowFor } from './suite-map.mjs';
import { slotCount, runBounded } from './slots.mjs';
import { liveBase, acquireRunner, releaseRunner, pidAlive } from './runner-lock.mjs';
import { maxLoad, waitForLoad, LOAD_ABORT } from './load-guard.mjs';
import { firstFailingLine, judgeLiveRetries, LIVE_RETRY, retryEnabled, retryRecord, retryRecordPath, retrySummaryLines } from './live-retry.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** All live:* suite names in package.json order, with the script file each one runs. */
export function loadSuites(root = ROOT) {
  const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {};
  const out = [];
  for (const [k, cmd] of Object.entries(scripts)) {
    if (!k.startsWith('live:')) continue;
    const name = k.slice(5);
    if (META.includes(name)) continue;
    out.push({ name, entry: /scripts\/live\/([\w.-]+\.(?:mjs|cjs|js))/.exec(cmd)?.[1] ?? null });
  }
  return out;
}

/** Suites that reach a scripts/live file by text reference (entry, fake CLI, fixture, helper), following helper imports. */
function suitesReferencing(file, root, suites) {
  const dir = join(root, 'scripts/live');
  const texts = new Map();
  const walk = (d, rel) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name), `${rel}${e.name}/`);
      else if (/\.(mjs|cjs|js)$/.test(e.name)) texts.set(`${rel}${e.name}`, readFileSync(join(d, e.name), 'utf8'));
    }
  };
  if (existsSync(dir)) walk(dir, '');
  const rel = file.replace(/^scripts\/live\//, '');
  const entries = new Set(suites.map((s) => s.entry).filter(Boolean));
  const seen = new Set([rel]);
  const queue = [rel];
  const hit = new Set();
  while (queue.length) {
    const cur = queue.shift();
    if (entries.has(cur)) { for (const s of suites) if (s.entry === cur) hit.add(s.name); }
    for (const [other, text] of texts) {
      if (seen.has(other)) continue;
      if (text.includes(basename(cur))) { seen.add(other); queue.push(other); }
    }
  }
  return hit;
}


/** Split a constants file into named top-level blocks. preamble = everything before the first declaration (imports). */
export function splitBlocks(text) {
  const blocks = new Map();
  const exported = new Set();
  let preamble = '';
  let cur = null;
  let pending = '';
  for (const line of text.split('\n')) {
    const m = /^(?:export\s+)?(?:declare\s+)?(?:const|let|var|function|type|interface|enum|class)\s+(\w+)/.exec(line);
    if (m) { cur = m[1]; if (line.startsWith('export')) exported.add(cur); blocks.set(cur, (blocks.get(cur) ?? '') + pending + line + '\n'); pending = ''; continue; }
    if (cur === null) { if (/^\s*(\/\/|\/\*|\*)/.test(line) || line.trim() === '') pending += line + '\n'; else { preamble += pending + line + '\n'; pending = ''; } continue; }
    if (/^\s*(\/\/|\/\*)/.test(line) && !/^\s/.test(line)) pending += line + '\n'; // comment at column 0 belongs to the NEXT block
    else { blocks.set(cur, blocks.get(cur) + pending + line + '\n'); pending = ''; }
  }
  return { preamble, blocks, exported };
}

/** Exported names whose text differs between old and new (closed over blocks that mention a changed name), or null = cannot tell. */
export function changedNames(oldText, newText) {
  if (oldText == null || newText == null) return null;
  const a = splitBlocks(oldText);
  const b = splitBlocks(newText);
  if (a.preamble !== b.preamble) return null;
  const changed = new Set();
  for (const k of new Set([...a.blocks.keys(), ...b.blocks.keys()])) if (a.blocks.get(k) !== b.blocks.get(k)) changed.add(k);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [k, text] of b.blocks) {
      if (changed.has(k)) continue;
      for (const n of changed) if (new RegExp(`\\b${n}\\b`).test(text)) { changed.add(k); grew = true; break; }
    }
  }
  return new Set([...changed].filter((k) => b.exported.has(k) || a.exported.has(k)));
}

let sourceCache = null;
function sourceFiles(root) {
  if (sourceCache?.root === root) return sourceCache.files;
  const files = [];
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
      const r = `${rel}${e.name}`;
      if (e.isDirectory()) walk(join(dir, e.name), `${r}/`);
      else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !r.includes('/test/')) files.push({ rel: r, text: readFileSync(join(dir, e.name), 'utf8') });
    }
  };
  for (const top of ['apps', 'packages']) if (existsSync(join(root, top)) && statSync(join(root, top)).isDirectory()) walk(join(root, top), `${top}/`);
  sourceCache = { root, files };
  return files;
}

/** Source files (not tests, not the constants file) that mention any of the names. */
export function consumersOf(names, selfFile, root) {
  const re = new RegExp(`\\b(?:${[...names].join('|')})\\b`);
  return sourceFiles(root).filter((f) => f.rel !== selfFile && re.test(f.text)).map((f) => f.rel);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SOURCE_FILE = /^(apps|packages)\/.+\.(tsx?|jsx?|mjs|cjs|css)$/;
/** A source file recorded for at least this share of suites is a base file (host start, migrations, and the like). */
export const BASE_SHARE = 0.9;

/** Suite names in scripts/live/smoke-suites.json (checked-in product span for a base-file-only change). */
export function loadSmokeSuites(root = ROOT) {
  try {
    const raw = JSON.parse(readFileSync(join(root, 'scripts/live/smoke-suites.json'), 'utf8'));
    return Array.isArray(raw) ? raw : (raw.suites ?? []);
  } catch { return []; }
}

/** Source files that appear in at least BASE_SHARE of the map's suite sets. */
export function baseFiles(map, share = BASE_SHARE) {
  const entries = Object.entries(map?.suites ?? {});
  const n = entries.length;
  if (!n) return new Set();
  const counts = new Map();
  for (const [, list] of entries) {
    for (const f of new Set(list ?? [])) counts.set(f, (counts.get(f) ?? 0) + 1);
  }
  const base = new Set();
  for (const [f, c] of counts) if (c / n >= share) base.add(f);
  return base;
}

/** True when the checked-in map is present and not older than 30 days. */
export function mapFresh(map, now = Date.now()) {
  const t = Date.parse(map?.date ?? '');
  return Number.isFinite(t) && now - t <= 30 * DAY_MS;
}

export function loadCoverageMap(root = ROOT) {
  try { return JSON.parse(readFileSync(join(root, 'scripts/live/coverage-map.json'), 'utf8')); } catch { return null; }
}

/**
 * files: repo-relative posix paths. Returns { suites: string[] (ordered), full: boolean, why: Map<file, string> }.
 * With `coverageMap`, selection follows the recorded files (IDX-774). Without it, suite-map rows decide.
 * Unknown path => full. Any runtime renderer file => SMOKE added (suite-map path only).
 */
export function select(files, opts = {}) {
  if (!opts.coverageMap) return selectByRows(files, opts);
  const { root = ROOT, coverageMap: map, now = Date.now() } = opts;
  const fresh = mapFresh(map, now);
  const all = loadSuites(root);
  const names = all.map((s) => s.name);
  const fullSet = names.filter((n) => !MEASUREMENT.includes(n));
  const known = new Set(map.sources ?? []);
  const base = fresh ? baseFiles(map) : new Set();
  const byFile = new Map();
  for (const [suite, list] of Object.entries(map.suites ?? {})) {
    for (const f of list ?? []) {
      if (!byFile.has(f)) byFile.set(f, []);
      byFile.get(f).push(suite);
    }
  }
  const picked = new Set();
  const why = new Map();
  let full = false;
  let sawBase = false;
  let onlyBase = true;
  const take = (f, sub, prefix) => {
    onlyBase = false;
    if (sub.full) full = true;
    sub.suites.forEach((n) => picked.add(n));
    why.set(f, `${prefix}${sub.why.get(f) ?? ''}`);
  };
  for (const f of files) {
    if (!fresh) { take(f, selectByRows([f], opts), 'coverage map older than 30 days => '); continue; }
    if (base.has(f)) {
      sawBase = true;
      why.set(f, 'coverage: base file');
      continue;
    }
    const hits = (byFile.get(f) ?? []).filter((n) => names.includes(n));
    if (hits.length) {
      onlyBase = false;
      hits.forEach((n) => picked.add(n));
      why.set(f, `coverage: ${[...new Set(hits)].sort().join(',')}`);
      continue;
    }
    const unseenSource = SOURCE_FILE.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes('/test/') && !known.has(f);
    if (unseenSource) { take(f, selectByRows([f], opts), 'coverage: new source file => '); continue; }
    why.set(f, 'coverage: not in any suite => none');
  }
  if (!full && onlyBase && sawBase) {
    const smoke = new Set(loadSmokeSuites(root));
    const suites = names.filter((n) => smoke.has(n));
    return { suites, full: false, why, rule: `base-file change: smoke set (${suites.length}) ; nightly runs the rest` };
  }
  const suites = full ? fullSet : names.filter((n) => picked.has(n));
  const rule = full ? `full set (${suites.length})` : (suites.length ? `coverage union (${suites.length})` : 'coverage: none');
  return { suites, full, why, rule };
}

/**
 * Suite-map rows only (the pre-IDX-774 rules, and the fallback for a new source file or a stale map).
 */
export function selectByRows(files, { root = ROOT, readSides = null, coreAsSmoke = false } = {}) {
  const all = loadSuites(root);
  const names = all.map((s) => s.name);
  const fullSet = names.filter((n) => !MEASUREMENT.includes(n));
  const picked = new Set();
  const why = new Map();
  let full = false;
  let renderer = false;
  for (const f of files) {
    const row = rowFor(f);
    if (!row) { full = true; why.set(f, 'unknown path => full'); continue; }
    if (row.suites === 'none') { why.set(f, `${row.id}: none`); continue; }
    if (f.startsWith('apps/renderer/')) renderer = true;
    if (row.id === 'live-scripts') {
      const hit = suitesReferencing(f, root, all);
      if (hit.size === 0) { full = true; why.set(f, 'live-scripts: no suite references it => full'); } else { hit.forEach((n) => picked.add(n)); why.set(f, `live-scripts: ${[...hit].join(',')}`); }
      continue;
    }
    if (row.consumers) {
      const names = readSides ? changedNames(...readSides(f)) : null;
      if (!names) { if (coreAsSmoke) { why.set(f, `${row.id}: constants unreadable => smoke only (release gate)`); continue; } full = true; why.set(f, `${row.id}: cannot tell which constants changed => full`); continue; }
      if (names.size === 0) { why.set(f, `${row.id}: no constant changed`); continue; }
      const users = consumersOf(names, f, root);
      const sub = select(users, { root });
      if (coreAsSmoke && (sub.full || users.length === 0)) { why.set(f, `${row.id}: read by shared core => smoke only (release gate)`); continue; }
      if (sub.full || users.length === 0) { full = true; why.set(f, `${row.id}: ${[...names].join(',')} read by shared core or nothing found => full`); continue; }
      sub.suites.forEach((n) => picked.add(n));
      if (users.some((u) => u.startsWith('apps/renderer/'))) renderer = true;
      why.set(f, `${row.id}: ${[...names].join(',')} read by ${users.length} file(s) => ${sub.suites.join(',')}`);
      continue;
    }
    if (row.suites === 'full') {
      // IDX-543 release gate: a shared-core file already made its own PR run the FULL set before merge, so the gate only adds the smoke set for it;
      // the full set still runs after publish. Unknown paths (no row) stay full above: nothing vouches for them.
      if (coreAsSmoke) { why.set(f, `${row.id}: shared core => smoke only (release gate)`); continue; }
      full = true; why.set(f, `${row.id}: full`); continue;
    }
    row.suites.forEach((n) => picked.add(n));
    why.set(f, `${row.id}: ${row.suites.join(',')}`);
  }
  if (renderer) SMOKE.forEach((n) => picked.add(n));
  const suites = full ? fullSet : names.filter((n) => picked.has(n));
  const rule = full ? `full set (${suites.length})` : (suites.length ? `suite-map (${suites.length})` : 'suite-map: none');
  return { suites, full, why, rule };
}

function git(args) {
  return execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).split('\n').filter(Boolean);
}

function mergeBase(base) {
  try { return git(['merge-base', base, 'HEAD'])[0]; } catch { return base; }
}
function gitShow(spec) {
  try { return execFileSync('git', ['-C', ROOT, 'show', spec], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
}
function readText(p) {
  try { return readFileSync(p, 'utf8'); } catch { return null; }
}

function changedFiles(base, worktree) {
  const files = new Set(git(['diff', '--name-only', `${base}...HEAD`]));
  if (worktree) {
    git(['diff', '--name-only', 'HEAD']).forEach((f) => files.add(f));
    git(['ls-files', '--others', '--exclude-standard']).forEach((f) => files.add(f));
  }
  return [...files];
}

async function main(argv) {
  const opt = { base: 'origin/main', worktree: true, explain: false, full: false, run: false, serial: false, files: null, smoke: false, except: [], gate: false, coverage: true, queue: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') continue;
    else if (a === '--base') opt.base = argv[++i];
    else if (a === '--no-worktree') opt.worktree = false;
    else if (a === '--explain') opt.explain = true;
    else if (a === '--full') opt.full = true;
    else if (a === '--no-coverage') opt.coverage = false;
    else if (a === '--with-smoke') opt.smoke = true;
    else if (a === '--release-gate') { opt.gate = true; opt.smoke = true; }
    else if (a === '--except') opt.except = (argv[++i] ?? '').split(',').filter(Boolean);
    else if (a === '--list') opt.run = false;
    else if (a === '--run') opt.run = true;
    else if (a === '--serial') opt.serial = true; // one suite after the other (the pool size is 1)
    else if (a === '--queue') opt.queue = true; // wait for the machine-wide runner lock instead of refusing
    else if (a === '--files') { opt.files = []; while (argv[i + 1] && !argv[i + 1].startsWith('--')) opt.files.push(argv[++i]); }
    else { console.error(`select-suites: unknown argument ${a}`); return 2; }
  }
  let suites;
  if (opt.full) {
    suites = loadSuites().map((s) => s.name).filter((n) => !MEASUREMENT.includes(n));
    console.error(`[live:affected] full set: ${suites.length} suites`);
  } else {
    const files = opt.files ?? changedFiles(opt.base, opt.worktree);
    const coverageMap = opt.coverage ? loadCoverageMap() : null;
    if (coverageMap) console.error(`[live:affected] coverage map ${coverageMap.date ?? '?'} ${String(coverageMap.commit ?? '').slice(0, 9)} ${mapFresh(coverageMap) ? 'fresh' : 'stale (>30 days): suite-map fallback'}`);
    else if (opt.coverage) console.error('[live:affected] no coverage map: suite-map fallback');
    const r = select(files, { coverageMap, coreAsSmoke: opt.gate, readSides: (f) => [gitShow(`${mergeBase(opt.base)}:${f}`), readText(join(ROOT, f))] });
    suites = r.suites;
    console.error(`[live:affected] files changed (${files.length}):`);
    for (const f of files) console.error(`  ${f}`);
    if (opt.explain) for (const [f, w] of r.why) console.error(`  why ${f}  ->  ${w}`);
    if (r.rule) console.error(`[live:affected] ${r.rule}`);
    console.error(`[live:affected] suites selected (${suites.length})${r.full ? ' FULL' : ''}${suites.length ? '' : ' (nothing live to run)'}:`);
    for (const s of suites) console.error(`  ${s}`);
  }
  if (opt.smoke) {
    suites = releaseSmokeFirst(suites, loadSuites().map((x) => x.name));
  }
  if (opt.gate) suites = suites.filter((n) => !RELEASE_POST_PUBLISH.includes(n));
  if (opt.except.length) suites = suites.filter((n) => !opt.except.includes(n));
  if (opt.run || opt.full) {
    const held = await acquireRunner({
      base: liveBase(),
      pid: process.pid,
      queue: opt.queue && opt.run,
      isAlive: pidAlive,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    });
    if (!held.ok) {
      const who = held.pid ? `pid ${held.pid}` : 'a runner whose owner file is still being written';
      console.error(`[live:affected] another live run is already going (${who}). Stop it with scripts/live/stop-all.sh, or pass --queue to wait.`);
      return 1;
    }
    if (!opt.run) releaseRunner(liveBase(), process.pid);
  }
  if (!opt.run) { for (const s of suites) console.log(s); return 0; }
  const prefix = lowPriorityArgv();
  const runOne = (s) => new Promise((resolve) => {
    const t0 = Date.now();
    let captured = '';
    const p = spawn('bash', [join(ROOT, 'scripts/live/live-lock.sh'), s, ...prefix, 'pnpm', '--dir', ROOT, `live:${RUN_AS[s] ?? s}`], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    // IDX-546: suites run side by side, so every line says which suite wrote it.
    const tag = (stream, to) => { let buf = ''; stream.on('data', (b) => { buf += b; captured += b; const lines = buf.split('\n'); buf = lines.pop(); for (const l of lines) to.write(`[${s}] ${l}\n`); }); stream.on('end', () => { if (buf) to.write(`[${s}] ${buf}\n`); }); };
    tag(p.stdout, process.stdout); tag(p.stderr, process.stderr);
    p.on('close', (rc) => resolve({ s, rc: rc ?? 1, sec: Math.round((Date.now() - t0) / 1000), line: firstFailingLine(captured) }));
  });
  const conf = existsSync(join(ROOT, 'scripts/live/live-slots.conf')) ? readFileSync(join(ROOT, 'scripts/live/live-slots.conf'), 'utf8') : '';
  const slots = opt.serial ? 1 : slotCount(process.env, conf);
  console.error(`[live:affected] running ${suites.length} suite(s) with at most ${slots} at once`);
  let loadAbort = null;
  const unstarted = [];
  const results = [];
  try {
    const ran = await runBounded(suites, slots, async (s) => {
      if (loadAbort) { unstarted.push(s); return null; }
      try {
        await waitForLoad({
          max: maxLoad(),
          load: () => loadavg()[0],
          sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
          now: Date.now,
          onWait: (load1) => console.error(`[live:affected] load ${load1.toFixed(2)} > ${maxLoad()}; waiting to start live:${s}`),
        });
      } catch (err) {
        if (err?.code === LOAD_ABORT) { loadAbort = err; unstarted.push(s); return null; }
        throw err;
      }
      if (loadAbort) { unstarted.push(s); return null; }
      return runOne(s);
    });
    for (const r of ran) if (r) results.push(r);
    const enabled = retryEnabled(process.env) && !loadAbort;
    const failed = results.filter((r) => r.rc !== 0).map((r) => ({ suite: r.s, line: r.line || `exit ${r.rc}` }));
    const plan = enabled && failed.length > 0 && failed.length <= LIVE_RETRY.cap ? failed : [];
    if (!retryEnabled(process.env) && failed.length) console.error('[live:affected] IDX_LIVE_RETRY=0; failed suites are not rerun');
    else if (enabled && failed.length > LIVE_RETRY.cap) console.error(`[live:affected] ${failed.length} suites failed; the cap is ${LIVE_RETRY.cap}, so none are rerun`);
    const alone = {};
    for (const f of plan) {
      console.error(`[live:affected] retrying live:${f.suite} alone (${LIVE_RETRY.alonePasses} passes, one slot, nothing else running)`);
      const attempts = [];
      for (let i = 0; i < LIVE_RETRY.alonePasses; i++) {
        const again = await runOne(f.suite);
        attempts.push({ ok: again.rc === 0 });
        if (again.rc !== 0) break;
      }
      alone[f.suite] = attempts;
    }
    const verdict = judgeLiveRetries({ failed, enabled, alone });
    for (const r of results) if (verdict.retried.some((x) => x.suite === r.s)) r.rc = 0;
    if (loadAbort) console.error(`\n[live:affected] ${loadAbort.message}`);
    if (unstarted.length) console.error(`[live:affected] not started: ${unstarted.join(', ')}`);
    console.error('\n[live:affected] summary (read each suite\'s N/N passed line above, not only the exit code)');
    for (const r of results) console.error(`  ${r.rc === 0 ? 'ok  ' : 'FAIL'} live:${r.s}  ${r.sec}s`);
    for (const line of retrySummaryLines(verdict.retried)) console.error(line);
    const recordPath = retryRecordPath(runLogPath(process.env));
    if (recordPath) {
      writeFileSync(recordPath, `${JSON.stringify(retryRecord(verdict.retried), null, 2)}\n`);
      console.error(`[live:affected] retry record ${recordPath}`);
    }
    return loadAbort || results.some((r) => r.rc !== 0) ? 1 : 0;
  } finally {
    releaseRunner(liveBase(), process.pid);
  }
}

function runLogPath(env) {
  const named = String(env.IDX_LIVE_RUN_LOG ?? '').trim();
  if (named) return named;
  for (const fd of ['/dev/fd/1', '/dev/fd/2']) {
    try {
      const p = readlinkSync(fd);
      if (p.startsWith('/') && !p.startsWith('/dev/') && statSync(p).isFile()) return p;
    } catch { /* a pipe or a terminal has no file to sit beside */ }
  }
  return '';
}

function lowPriorityArgv() {
  return existsSync('/usr/bin/taskpolicy') ? ['/usr/bin/taskpolicy', '-b'] : ['nice', '-n', '10'];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(await main(process.argv.slice(2)));
