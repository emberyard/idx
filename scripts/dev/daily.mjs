#!/usr/bin/env node
// IDX-1275: the daily run (called by scripts/dev/daily.sh). Everything the per-change gate (scripts/dev/gate.mjs) leaves out, on the
// newest dev head, reported by group. It never blocks a merge: nothing reads its exit code; the report is the result.
//   node scripts/dev/daily.mjs <report file> [--sweep] [--plan] [--only <text>]   (--only: just the steps whose name contains <text>)
// Groups: full typecheck (with test files); every unit suite (vitest, jest, node:test); the daily-only groups and the safety entries of
// scripts/ci/test-tiers.json, named in the report by group; their commands (drift:fakes, live:stale, raw-controls lint, personal
// strings, rollback schemas, protocol snapshot); and, with --sweep, the real-app sweep (IDX_REAL_SWEEP = path of its run.sh).
// Heavy steps run behind $IDX_SLOT when set (a command prefix, e.g. the heavy-job slot script); VITEST_MAX_WORKERS defaults to 5.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LIGHT_PACKAGES } from '../ci/classify-changes.mjs';
import { runnerOf } from '../ci/related-tests.mjs';
import { loadTiers } from './gate.mjs';

/** Pure: the report group of one test file: a daily group, a safety entry, or the package's other tests. */
export function groupOf(file, tiers) {
  const d = tiers.daily.find((g) => g.tests.includes(file));
  if (d) return d.group;
  const s = tiers.safety.find((e) => e.tests.includes(file));
  if (s) return `safety: ${s.name}`;
  const pkg = LIGHT_PACKAGES.find(([p]) => file.startsWith(p));
  return pkg ? `unit tests ${pkg[1]}` : 'unit tests scripts';
}

/** Pure: test files a vitest or jest JSON report ran. */
export function filesRan(json, root) { return (json?.testResults ?? []).map((f) => relative(root, f.name ?? f.testFilePath ?? '')); }

/** Pure: failing tests from a vitest or jest JSON report -> [{ file, name }]. Both formats share testResults[].assertionResults[]. */
export function failuresOf(json, root) {
  const out = [];
  for (const f of json?.testResults ?? []) {
    const file = relative(root, f.name ?? f.testFilePath ?? '');
    const bad = (f.assertionResults ?? []).filter((a) => a.status === 'failed');
    if (bad.length) for (const a of bad) out.push({ file, name: a.fullName ?? a.title });
    else if (f.status === 'failed') out.push({ file, name: (f.message || 'the file failed to load').split('\n')[0].slice(0, 200) });
  }
  return out;
}

/** Pure: node --test TAP output -> failing test names ("not ok N - name"). */
export function tapFailures(text) {
  return [...String(text).matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((m) => m[1].trim());
}

/** Pure: the plain-text report. */
export function renderReport({ head, started, steps, groups }) {
  const red = steps.filter((s) => !s.ok).length + [...groups.values()].filter((g) => g.failed.length).length;
  const lines = [`IDX daily run: ${red ? `RED (${red} group(s))` : 'GREEN'}`, `dev head ${head}, started ${started}, never blocks a merge`, ''];
  lines.push('Steps');
  for (const s of steps) lines.push(`  ${s.ok ? 'PASS' : 'FAIL'} ${String(s.secs).padStart(5)}s  ${s.name}${s.note ? `  (${s.note})` : ''}`);
  lines.push('', 'Test groups');
  for (const [name, g] of [...groups.entries()].sort((a, b) => (b[1].failed.length > 0) - (a[1].failed.length > 0) || a[0].localeCompare(b[0]))) {
    lines.push(`  ${g.failed.length ? 'FAIL' : g.ran ? 'PASS' : 'NOT RUN'}  ${name}  (${g.files.size} file(s)${g.failed.length ? `, ${g.failed.length} failing test(s)` : ''})`);
    for (const f of g.failed.slice(0, 40)) lines.push(`        ${f.file}: ${f.name}`);
    if (g.failed.length > 40) lines.push(`        ... ${g.failed.length - 40} more in the step logs`);
  }
  return `${lines.join('\n')}\n`;
}

function run(cmd, args, { cwd, env = {}, slot = false } = {}) {
  const pre = slot && process.env.IDX_SLOT ? process.env.IDX_SLOT.split(' ').filter(Boolean) : [];
  const [c, ...a] = [...pre, cmd, ...args];
  return new Promise((done) => {
    const t0 = Date.now();
    const out = [];
    const child = spawn(c, a, { cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', VITEST_MAX_WORKERS: process.env.VITEST_MAX_WORKERS ?? '5', ...env } });
    child.stdout.on('data', (d) => out.push(String(d)));
    child.stderr.on('data', (d) => out.push(String(d)));
    child.on('error', (e) => out.push(`${e.message}\n`));
    child.on('close', (code) => done({ ok: code === 0, secs: Math.round((Date.now() - t0) / 1000), out: out.join('') }));
  });
}

async function main(argv) {
  const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
  const report = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--only');
  if (!report) { console.error('usage: daily.mjs <report file> [--sweep] [--plan]'); return 2; }
  const tiers = loadTiers(root);
  const work = mkdtempSync(join(tmpdir(), 'idx-daily-'));
  const head = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  const started = new Date().toISOString();
  const steps = [];
  const groups = new Map();
  const note = (file) => { const g = groupOf(file, tiers); if (!groups.has(g)) groups.set(g, { files: new Set(), failed: [], ran: 0 }); groups.get(g).files.add(file); return groups.get(g); };
  const tracked = execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' }).split('\n');
  for (const f of tracked) if (/\.test\.(ts|tsx|mts|mjs|js|jsx)$/.test(f)) note(f);

  const plan = [];
  plan.push({ name: 'full typecheck (with test files)', cmd: 'pnpm', args: ['-r', '--if-present', 'typecheck'], cwd: root, slot: true });
  for (const [prefix, name] of LIGHT_PACKAGES) {
    const dir = prefix.replace(/\/$/, '');
    if (!existsSync(join(root, dir, 'package.json'))) continue;
    const kind = runnerOf(root, dir);
    const out = join(work, `${name.replace(/[@/]/g, '_')}.json`);
    // IDX_APPEARANCE=all: the files the old appearance list kept out of `pnpm test` run here too.
    if (kind === 'vitest') plan.push({ name: `unit suite ${name}`, cmd: 'pnpm', args: ['exec', 'vitest', 'run', '--passWithNoTests', '--reporter=default', '--reporter=json', `--outputFile=${out}`], cwd: join(root, dir), env: { IDX_APPEARANCE: 'all' }, slot: true, json: out });
    else if (kind === 'jest') plan.push({ name: `unit suite ${name}`, cmd: 'pnpm', args: ['exec', 'jest', '--ci', '--json', `--outputFile=${out}`], cwd: join(root, dir), slot: true, json: out });
    else plan.push({ name: `unit suite ${name}`, cmd: 'pnpm', args: ['run', 'test'], cwd: join(root, dir), slot: true });
  }
  const nodeTests = tracked.filter((f) => /^(scripts|services\/relay\/scripts)\/.*\.test\.mjs$/.test(f));
  plan.push({ name: `node:test files (${nodeTests.length}: scripts and test tooling)`, cmd: 'node', args: ['--test', ...nodeTests], cwd: root, tap: nodeTests });
  for (const e of [...tiers.daily, ...tiers.safety]) for (const c of e.commands ?? []) plan.push({ name: `${e.group ?? `safety ${e.name}`}: ${c.join(' ')}`, cmd: c[0], args: c.slice(1), cwd: root });
  const sweep = process.env.IDX_REAL_SWEEP;
  if (argv.includes('--sweep') && sweep && existsSync(sweep)) plan.push({ name: 'real-app sweep', cmd: 'bash', args: [sweep], cwd: root, slot: true });
  else steps.push({ name: 'real-app sweep', ok: true, secs: 0, note: argv.includes('--sweep') ? 'skipped: IDX_REAL_SWEEP does not name its run.sh' : 'skipped: pass --sweep (and IDX_REAL_SWEEP)' });

  const onlyAt = argv.indexOf('--only');
  if (onlyAt >= 0) { const want = argv[onlyAt + 1] ?? ''; for (let i = plan.length - 1; i >= 0; i--) if (!plan[i].name.includes(want)) plan.splice(i, 1); }
  if (argv.includes('--plan')) { for (const p of plan) console.log(`${p.name}\n   (cd ${relative(root, p.cwd) || '.'} && ${p.slot && process.env.IDX_SLOT ? `${process.env.IDX_SLOT} ` : ''}${p.cmd} ${p.args.join(' ')})`); return 0; }

  mkdirSync(join(work, 'logs'), { recursive: true });
  for (const p of plan) {
    const r = await run(p.cmd, p.args, p);
    const log = join(work, 'logs', `${steps.length + 1}.log`);
    writeFileSync(log, r.out);
    steps.push({ name: p.name, ok: r.ok, secs: r.secs, note: r.ok ? '' : `log ${log}` });
    if (p.json && existsSync(p.json)) {
      try {
        const json = JSON.parse(readFileSync(p.json, 'utf8'));
        for (const f of filesRan(json, root)) note(f).ran += 1;
        for (const f of failuresOf(json, root)) note(f.file).failed.push(f);
      } catch { /* the step line already says FAIL */ }
    }
    if (p.tap) { for (const f of p.tap) note(f).ran += 1; if (!r.ok) for (const n of tapFailures(r.out)) note('scripts/(node:test)').failed.push({ file: 'node:test', name: n }); }
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${String(r.secs).padStart(5)}s  ${p.name}`);
    writeFileSync(report, renderReport({ head, started, steps, groups })); // written after every step, so a stopped run still leaves a report
  }
  writeFileSync(report, renderReport({ head, started, steps, groups }));
  console.log(`report: ${report}`);
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(await main(process.argv.slice(2)));
