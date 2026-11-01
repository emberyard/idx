#!/usr/bin/env node
// IDX-774: run live suites with V8 coverage and write scripts/live/coverage-map.json
// (suite -> sorted repo source files the built app actually executed, plus commit and date).
//   node scripts/live/record-coverage.mjs --all
//   node scripts/live/record-coverage.mjs --suites archive,layout
// Refuses when `uptime` load is above 8. Suites run through scripts/live/live-lock.sh (hidden windows, same as live:affected).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { filesFromCoverageDir } from './coverage-files.mjs';
import { refuseIfBusy } from './load-guard.mjs';
import { MEASUREMENT, RUN_AS } from './suite-map.mjs';
import { loadSuites } from './select-suites.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function sourceIndex(root) {
  const files = [];
  const walk = (dir, rel) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === 'dist' || e.name === 'out' || e.name.startsWith('.')) continue;
      const r = `${rel}${e.name}`;
      if (e.isDirectory()) walk(join(dir, e.name), `${r}/`);
      else if (/\.(tsx?|jsx?|mjs|cjs|css)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !r.includes('/test/')) files.push(r);
    }
  };
  for (const top of ['apps', 'packages']) walk(join(root, top), `${top}/`);
  return files.sort();
}

function runSuite(name, dir) {
  mkdirSync(dir, { recursive: true });
  const script = RUN_AS[name] ?? name;
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn('bash', [join(ROOT, 'scripts/live/live-lock.sh'), name, 'pnpm', '--dir', ROOT, `live:${script}`], {
      cwd: ROOT,
      env: { ...process.env, IDX_COVERAGE_DIR: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const tag = (stream, to) => {
      let buf = '';
      stream.on('data', (b) => {
        buf += b;
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const l of lines) to.write(`[${name}] ${l}\n`);
      });
      stream.on('end', () => { if (buf) to.write(`[${name}] ${buf}\n`); });
    };
    tag(p.stdout, process.stdout);
    tag(p.stderr, process.stderr);
    p.on('close', (rc) => resolve({ name, rc: rc ?? 1, sec: Math.round((Date.now() - t0) / 1000), dir }));
  });
}

async function main(argv) {
  let wanted = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--all') wanted = null;
    else if (a === '--suites') wanted = (argv[++i] ?? '').split(',').filter(Boolean);
    else { console.error(`record-coverage: unknown argument ${a}`); return 2; }
  }
  if (!wanted && !argv.includes('--all')) { console.error('record-coverage: pass --all or --suites a,b'); return 2; }
  const load = refuseIfBusy(8);
  console.error(`[record-coverage] load ${load}; starting`);
  const known = loadSuites(ROOT).map((s) => s.name).filter((n) => !MEASUREMENT.includes(n));
  const suites = wanted ? wanted.filter((n) => known.includes(n)) : known;
  const missing = (wanted ?? []).filter((n) => !known.includes(n));
  if (missing.length) console.error(`[record-coverage] unknown suites skipped: ${missing.join(',')}`);
  const base = join(tmpdir(), `idx-coverage-${process.pid}`);
  mkdirSync(base, { recursive: true });
  const results = await Promise.all(suites.map((name) => runSuite(name, join(base, name))));
  const recorded = {};
  for (const r of results) {
    recorded[r.name] = filesFromCoverageDir(r.dir, ROOT);
    console.error(`[record-coverage] ${r.rc === 0 ? 'ok  ' : 'FAIL'} ${r.name}  ${r.sec}s  ${recorded[r.name].length} source files`);
  }
  let commit = '';
  try { commit = execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* no git */ }
  let previous = {};
  if (wanted) {
    try { previous = JSON.parse(readFileSync(join(ROOT, 'scripts/live/coverage-map.json'), 'utf8')).suites ?? {}; } catch { /* first write */ }
  }
  const merged = { ...previous, ...recorded };
  const map = {
    commit,
    date: new Date().toISOString().slice(0, 10),
    sources: sourceIndex(ROOT),
    suites: Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, v])),
  };
  const out = join(ROOT, 'scripts/live/coverage-map.json');
  writeFileSync(out, `${JSON.stringify(map, null, 2)}\n`);
  rmSync(base, { recursive: true, force: true });
  console.error(`[record-coverage] wrote ${out} (${suites.length} suites, commit ${commit.slice(0, 9)})`);
  return results.some((r) => r.rc !== 0) ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(await main(process.argv.slice(2)));
