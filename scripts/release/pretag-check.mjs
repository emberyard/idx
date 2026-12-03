#!/usr/bin/env node
// IDX-1136: before a release is tagged, run the live suites that everything merged since the last PUBLISHED release can touch, on the
// current main head. Three PRs each green alone broke suites together; this catches that before the tag exists.
//   node scripts/release/pretag-check.mjs [--base vX.Y.Z] [--head origin/main] [--list] [--dry-run]
// The base is the tag the public feed (emberyard/idx-releases) says is latest; never a local helper tag. Suites come from
// scripts/live/select-suites.mjs --release-gate (same selector as regression.sh) and run through the existing live-lock.
// Exit 0 green, 1 red (prints the red suites), 2 usage/base not found.
import { execFileSync, spawnSync } from 'node:child_process';
import { readlinkSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SUITE_NAME, buildRecord, defaultResultPath, writeRecord } from './pretag-reuse.mjs';
import { recordCheck } from './local-proof.mjs';
import { liveSuitesRequired, LIVE_OFF_LINE } from '../live-switch.mjs';

export const PRETAG = {
  feedRepo: 'emberyard/idx-releases',
  selector: 'scripts/live/select-suites.mjs',
  head: 'origin/main',
  /** The live-lock priority the release regression already uses (IDX-546). */
  priority: 'release',
  /** IDX-1151: live slots for the run, the same as the release regression. */
  slots: 3,
};

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Pure. */
export function parsePretagArgs(argv) {
  const o = { base: '', head: PRETAG.head, list: false, dry: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base') o.base = argv[++i] ?? '';
    else if (a === '--head') o.head = argv[++i] ?? PRETAG.head;
    else if (a === '--list') o.list = true;
    else if (a === '--dry-run') o.dry = true;
    else if (a === '-h' || a === '--help') o.help = true;
    else throw new Error(`unknown option ${a}`);
  }
  return o;
}

/** Pure: the published tag from what the feed API printed, else the newest v* tag merged into the head. Empty when neither is usable. */
export function publishedBase({ feedTag, mergedTags }) {
  const t = String(feedTag ?? '').trim();
  if (/^v\d+\.\d+\.\d+$/.test(t) && mergedTags.includes(t)) return t;
  return mergedTags.find((x) => /^v\d+\.\d+\.\d+$/.test(x)) ?? '';
}

/** Pure: the selector command (list or run). */
export function selectorCommand({ base, list }) {
  return ['node', PRETAG.selector, '--release-gate', '--base', base, '--no-worktree', list ? '--list' : '--run'];
}

/** Pure (IDX-1151): the selector command split for execFileSync / spawnSync. main() passed the whole command as the arguments of `node`, which ran `node node scripts/...` and died. */
export function selectorSpawn({ base, list }) {
  const [cmd, ...args] = selectorCommand({ base, list });
  return { cmd, args };
}

/**
 * Pure (IDX-1151): the environment the suites run with. Same as scripts/release/regression.sh (IDX-1147): the release priority, and 3 live
 * slots unless the caller set IDX_LIVE_SLOTS (six slots drop clicks on a loaded Mac; the conf's 6 is for normal live-lock use).
 */
export function pretagEnv(env) {
  const out = { ...env, LIVE_PRIORITY: PRETAG.priority, IDX_LIVE_SLOTS: env.IDX_LIVE_SLOTS === undefined ? String(PRETAG.slots) : env.IDX_LIVE_SLOTS };
  // The selector's stdout is a pipe into this process. Point the retry record at this process's own log file when it has one.
  if (!out.IDX_LIVE_RUN_LOG) {
    const log = stdoutFile();
    if (log) out.IDX_LIVE_RUN_LOG = log;
  }
  return out;
}

function stdoutFile() {
  try {
    const p = readlinkSync('/dev/fd/1');
    if (p.startsWith('/') && !p.startsWith('/dev/') && statSync(p).isFile()) return p;
  } catch { /* a terminal or a pipe */ }
  return '';
}

/** Pure: the red suites named in the selector's output. */
export function redSuites(output) {
  return [...new Set([...String(output).matchAll(new RegExp(`FAIL live:(${SUITE_NAME})`, 'g'))].map((m) => m[1]))];
}

/**
 * The full-tier selector command. `--run` is before `--except`, and an empty gate list omits `--except`,
 * so `--except` cannot swallow `--run` and report success without running a suite.
 */
export function regressionFullCommand(tier, gateList) {
  const args = ['node', 'scripts/live/select-suites.mjs', '--full', '--run'];
  if (tier === 'both') {
    const list = String(gateList ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length) args.push('--except', list.join(','));
  }
  return args.join(' ');
}

export async function main(argv) {
  let o;
  try { o = parsePretagArgs(argv); } catch (e) { console.error(`pretag: ${e.message}`); return 2; }
  if (o.help) { console.log('usage: pretag-check.mjs [--base vX.Y.Z] [--head origin/main] [--list] [--dry-run]'); return 0; }
  // IDX-1638: switched off. No suite runs and no pretag proof record is written (the release no longer asks for one).
  if (!liveSuitesRequired()) { console.log(LIVE_OFF_LINE); return 0; }
  const sh = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const startedAt = new Date().toISOString();
  let cleanBefore = false;
  try { cleanBefore = sh('git', ['status', '--porcelain']) === ''; } catch { /* not a checkout: the proof record says unclean */ }
  /** IDX-1634: a green run writes the local proof record, but only when this checkout IS the head that was checked and was clean. */
  const prove = (exitCode, suites) => {
    try {
      const commit = sh('git', ['rev-parse', '--verify', `${o.head}^{commit}`]);
      const res = recordCheck({ check: 'pretag', exitCode, startedAt, endedAt: new Date().toISOString(), counts: { suites }, cleanBefore, sha: commit });
      console.log(res.written ? `pretag: local proof record written for ${commit.slice(0, 8)} (exit ${exitCode})` : `pretag: no local proof record: ${res.why}. Check out ${commit.slice(0, 8)} with a clean tree and run again.`);
    } catch (e) { console.error(`pretag: no local proof record (${e instanceof Error ? e.message : e})`); }
  };
  let base = o.base;
  if (!base) {
    let feedTag = '';
    try { feedTag = sh('gh', ['api', `repos/${PRETAG.feedRepo}/releases/latest`, '--jq', '.tag_name']); } catch { /* offline or no feed access: fall back to tags */ }
    const mergedTags = sh('git', ['tag', '-l', 'v*', '--merged', o.head, '--sort=-v:refname']).split('\n').filter(Boolean);
    base = publishedBase({ feedTag, mergedTags });
    if (!base) { console.error(`pretag: no published release tag reachable from ${o.head} (git fetch origin main --tags)`); return 2; }
    console.log(`pretag: last published release ${base}${feedTag && feedTag !== base ? ` (feed says ${feedTag}, not reachable from ${o.head})` : ''}`);
  }
  const ls = selectorSpawn({ base, list: true });
  const listed = sh(ls.cmd, ls.args).split('\n').filter(Boolean);
  console.log(`pretag: ${listed.length} live suite(s) affected since ${base} on ${o.head}: ${listed.join(', ') || 'none'}`);
  if (o.list || o.dry) return 0;
  if (listed.length === 0) { prove(0, 0); return 0; }
  const run = selectorSpawn({ base, list: false });
  const env = pretagEnv(process.env);
  console.log(`pretag: live slots ${env.IDX_LIVE_SLOTS}`);
  const r = spawnSync(run.cmd, run.args, { cwd: root, encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
  process.stdout.write(r.stdout ?? ''); process.stderr.write(r.stderr ?? '');
  try {
    const commit = sh('git', ['rev-parse', '--verify', `${o.head}^{commit}`]);
    const tree = sh('git', ['rev-parse', '--verify', `${commit}^{tree}`]);
    const record = buildRecord({ commit, tree, listed, output: `${r.stdout ?? ''}\n${r.stderr ?? ''}`, at: new Date().toISOString() });
    const path = defaultResultPath();
    writeRecord(path, record);
    const passed = record.suites.filter((s) => s.result === 'pass').length;
    console.log(`pretag: recorded ${passed} passed suite(s) of ${record.suites.length} for ${commit.slice(0, 8)} tree ${tree.slice(0, 8)} (${path})`);
  } catch (e) {
    console.error(`pretag: could not record the result (${e instanceof Error ? e.message : e}). The regression will run the suites.`);
  }
  prove(r.status ?? 1, listed.length);
  if (r.status === 0) { console.log('pretag: all affected suites green'); return 0; }
  const red = redSuites(`${r.stdout}\n${r.stderr}`);
  console.error(`pretag: RED ${red.length ? red.join(', ') : `(exit ${r.status}, no suite named)`}. Nothing is tagged.`);
  return 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(await main(process.argv.slice(2)));
