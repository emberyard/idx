#!/usr/bin/env node
// IDX-1195: the pre-tag live check writes what it proved. The release regression reads that file and does not run a suite again
// when the tag is on that same commit, the tree hash matches, and the suite was recorded as passed. Anything else runs as usual.
// This is reuse of a proven result. There is no skip flag, no waiver, and no environment switch that turns the check off.
//   node scripts/release/pretag-reuse.mjs plan --commit <sha> --tree <sha> --tag <sha> --suites a,b [--file path]
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const RECORD_VERSION = 1;
/** A live suite name: `dock`, `context-changes`. Not a prefix of a hyphenated name. */
export const SUITE_NAME = '[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*';

/** The file pretag-check writes and regression.sh reads. Same machine, including the regression worktree. */
export function defaultResultPath() {
  return join(tmpdir(), 'idx-pretag-result.json');
}

/** Pure: one `ok|FAIL live:<name> <seconds>s` line per suite, as select-suites prints them. */
export function parseSuiteResults(output) {
  const byName = new Map();
  for (const m of String(output).matchAll(new RegExp(`^\\s*(ok|FAIL)\\s+live:(${SUITE_NAME})\\s+(\\d+)s\\s*$`, 'gm'))) {
    byName.set(m[2], { name: m[2], result: m[1] === 'ok' ? 'pass' : 'fail', seconds: Number(m[3]) });
  }
  return [...byName.values()];
}

/**
 * Pure: the record for one pre-tag run. A listed suite with no result line is `absent` and is not reusable.
 * `at` is the run the regression log names.
 */
export function buildRecord({ commit, tree, listed, output, at }) {
  const found = new Map(parseSuiteResults(output).map((s) => [s.name, s]));
  const suites = [];
  for (const name of listed) {
    const row = found.get(name);
    suites.push(row ?? { name, result: 'absent', seconds: null });
  }
  return { version: RECORD_VERSION, commit, tree, at, suites };
}

export function writeRecord(path, record) {
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
}

/** Null when the file is missing or not JSON. A present but unusable record is returned for the stale check. */
export function readRecord(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/** Pure: why a record cannot be trusted. Empty means the shape is usable; commit and tree are checked separately. */
export function staleReason(record) {
  if (record == null) return 'no record';
  if (typeof record !== 'object') return 'stale shape';
  if (record.version !== RECORD_VERSION) return 'stale schema';
  if (!/^[0-9a-f]{40}$/.test(String(record.commit ?? ''))) return 'stale commit field';
  if (!/^[0-9a-f]{40}$/.test(String(record.tree ?? ''))) return 'stale tree field';
  if (typeof record.at !== 'string' || !Number.isFinite(Date.parse(record.at))) return 'stale time';
  if (!Array.isArray(record.suites)) return 'stale suites';
  for (const s of record.suites) {
    if (!s || typeof s.name !== 'string' || !new RegExp(`^${SUITE_NAME}$`).test(s.name)) return 'stale suite name';
    if (s.result !== 'pass' && s.result !== 'fail' && s.result !== 'absent') return 'stale suite result';
  }
  return '';
}

/**
 * Pure. Reuse a suite only when the record is usable, the commit matches, the tree matches, the tag is that commit,
 * and the suite was recorded as passed. `suites` is the gate list. `tag` empty means the tag is not on this commit.
 */
export function reusePlan({ record, commit, tree, tag, suites }) {
  const names = String(suites ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const stale = staleReason(record);
  if (stale) return { reuse: [], run: names, line: '', kind: 'stale', reason: stale };
  if (record.commit !== commit || record.tree !== tree || tag !== commit) {
    return { reuse: [], run: names, line: '', kind: 'mismatch', reason: 'commit, tree or tag does not match the pretag run' };
  }
  const passed = new Set(record.suites.filter((s) => s.result === 'pass').map((s) => s.name));
  const reuse = names.filter((n) => passed.has(n));
  const run = names.filter((n) => !passed.has(n));
  const line = reuse.length
    ? `reused ${reuse.map((n) => `live:${n}`).join(', ')} from pretag run ${record.at} on ${commit.slice(0, 8)} (tree ${tree.slice(0, 8)})`
    : '';
  const kind = reuse.length === 0 ? 'none' : (run.length === 0 ? 'match' : 'partial');
  return { reuse, run, line, kind, reason: kind };
}

/** Pure: what release.mjs runs before the pre-tag check, so the merge commit is local. */
export function pretagFetchCommands(sha) {
  return [
    ['fetch', 'origin', '--tags'],
    ['cat-file', '-e', `${sha}^{commit}`],
  ];
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? (argv[i + 1] ?? '') : '';
}

function main(argv) {
  if (argv[0] !== 'plan') {
    console.error('usage: pretag-reuse.mjs plan --commit <sha> --tree <sha> --tag <sha> --suites a,b [--file path]');
    return 2;
  }
  const file = arg(argv, '--file') || defaultResultPath();
  const plan = reusePlan({
    record: readRecord(file),
    commit: arg(argv, '--commit'),
    tree: arg(argv, '--tree'),
    tag: arg(argv, '--tag'),
    suites: arg(argv, '--suites'),
  });
  console.log(`REUSE=${plan.reuse.join(',')}`);
  console.log(`RUN=${plan.run.join(',')}`);
  console.log(`LINE=${plan.line}`);
  console.log(`KIND=${plan.kind}`);
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(main(process.argv.slice(2)));
