// Runs named live suites one after another and writes a pass/fail table.
// Used by .github/workflows/live-linux-trial.yml. Does not start Electron by itself:
// each suite's existing script does.
//
//   node scripts/live/linux-trial.mjs --out <dir> guide whatsnew
//   node scripts/live/linux-trial.mjs --plan --suites "guide search" --shards 2
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { formatSuiteTable, parseSuiteNames, shardSuites } from './linux-exec.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

export function suiteCommand(script, outDir) {
  const parts = script.trim().split(/\s+/);
  if (parts[0] !== 'node') throw new Error(`live script must start with node: ${script}`);
  const args = parts.slice(1);
  // select-suites.mjs (`live:affected`) rejects an output directory. It writes no screenshots.
  if (!args.includes('scripts/live/select-suites.mjs')) args.push(outDir);
  return { cmd: process.execPath, args };
}

function lookup(name) {
  const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts ?? {};
  const script = scripts[`live:${name}`];
  if (!script) throw new Error(`no package script live:${name}`);
  return script;
}

function runOne(name, outDir) {
  const { cmd, args } = suiteCommand(lookup(name), outDir);
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: ROOT, stdio: 'inherit', env: process.env });
    child.on('exit', (code, signal) => {
      resolve({ suite: name, ok: code === 0 && !signal, seconds: (Date.now() - started) / 1000, code: code ?? 1, signal: signal ?? null });
    });
  });
}

function plan(argv) {
  const suitesAt = argv.indexOf('--suites');
  const shardsAt = argv.indexOf('--shards');
  const names = parseSuiteNames(suitesAt >= 0 ? argv[suitesAt + 1] : '');
  const shards = shardsAt >= 0 ? Number(argv[shardsAt + 1]) : names.length;
  const matrix = shardSuites(names, shards);
  if (process.env.GITHUB_OUTPUT) {
    writeFileSync(process.env.GITHUB_OUTPUT, `matrix<<EOF\n${JSON.stringify(matrix)}\nEOF\n`, { flag: 'a' });
  }
  console.log(JSON.stringify(matrix));
}

export function readResultFiles(dir) {
  const rows = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const body = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    if (Array.isArray(body)) rows.push(...body);
    else if (Array.isArray(body.rows)) rows.push(...body.rows);
  }
  rows.sort((a, b) => String(a.suite).localeCompare(String(b.suite)));
  return rows;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--plan')) return plan(argv);
  if (argv.includes('--report')) {
    const dirAt = argv.indexOf('--report');
    const rows = readResultFiles(argv[dirAt + 1]);
    const table = formatSuiteTable(rows);
    console.log(table);
    if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`, { flag: 'a' });
    if (rows.some((r) => !r.ok)) process.exitCode = 1;
    return;
  }
  const outAt = argv.indexOf('--out');
  if (outAt < 0 || !argv[outAt + 1]) throw new Error('usage: linux-trial.mjs --out <dir> <suite...>');
  const out = argv[outAt + 1];
  const names = argv.filter((a, i) => i !== outAt && i !== outAt + 1 && !a.startsWith('--'));
  mkdirSync(out, { recursive: true });
  const rows = [];
  for (const name of names) {
    const suiteOut = join(out, name);
    mkdirSync(suiteOut, { recursive: true });
    console.log(`[linux-trial] start ${name}`);
    const row = await runOne(name, suiteOut);
    rows.push(row);
    console.log(`[linux-trial] ${name} ${row.ok ? 'pass' : 'fail'} ${row.seconds.toFixed(1)}s`);
  }
  const shard = process.env.LIVE_LINUX_SHARD ?? 'local';
  writeFileSync(join(out, `results-${shard}.json`), JSON.stringify(rows, null, 2));
  console.log(formatSuiteTable(rows));
  if (rows.some((r) => !r.ok)) process.exitCode = 1;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) main().catch((err) => { console.error(err); process.exit(1); });
