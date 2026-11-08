#!/usr/bin/env node
// IDX-1136: before a release is tagged, run the live suites that everything merged since the last PUBLISHED release can touch, on the
// current main head. Three PRs each green alone broke suites together; this catches that before the tag exists.
//   node scripts/release/pretag-check.mjs [--base vX.Y.Z] [--head origin/main] [--list] [--dry-run]
// The base is the tag the public feed (emberyard/idx-releases) says is latest; never a local helper tag. Suites come from
// scripts/live/select-suites.mjs --release-gate (same selector as regression.sh) and run through the existing live-lock.
// Exit 0 green, 1 red (prints the red suites), 2 usage/base not found.
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PRETAG = {
  feedRepo: 'emberyard/idx-releases',
  selector: 'scripts/live/select-suites.mjs',
  head: 'origin/main',
  /** The live-lock priority the release regression already uses (IDX-546). */
  priority: 'release',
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

/** Pure: the red suites named in the selector's output. */
export function redSuites(output) {
  return [...new Set([...String(output).matchAll(/FAIL live:([A-Za-z0-9]+)/g)].map((m) => m[1]))];
}

export async function main(argv) {
  let o;
  try { o = parsePretagArgs(argv); } catch (e) { console.error(`pretag: ${e.message}`); return 2; }
  if (o.help) { console.log('usage: pretag-check.mjs [--base vX.Y.Z] [--head origin/main] [--list] [--dry-run]'); return 0; }
  const sh = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let base = o.base;
  if (!base) {
    let feedTag = '';
    try { feedTag = sh('gh', ['api', `repos/${PRETAG.feedRepo}/releases/latest`, '--jq', '.tag_name']); } catch { /* offline or no feed access: fall back to tags */ }
    const mergedTags = sh('git', ['tag', '-l', 'v*', '--merged', o.head, '--sort=-v:refname']).split('\n').filter(Boolean);
    base = publishedBase({ feedTag, mergedTags });
    if (!base) { console.error(`pretag: no published release tag reachable from ${o.head} (git fetch origin main --tags)`); return 2; }
    console.log(`pretag: last published release ${base}${feedTag && feedTag !== base ? ` (feed says ${feedTag}, not reachable from ${o.head})` : ''}`);
  }
  const listed = sh('node', selectorCommand({ base, list: true })).split('\n').filter(Boolean);
  console.log(`pretag: ${listed.length} live suite(s) affected since ${base} on ${o.head}: ${listed.join(', ') || 'none'}`);
  if (o.list || o.dry || listed.length === 0) return 0;
  const [cmd, ...args] = selectorCommand({ base, list: false });
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', env: { ...process.env, LIVE_PRIORITY: PRETAG.priority }, maxBuffer: 64 * 1024 * 1024 });
  process.stdout.write(r.stdout ?? ''); process.stderr.write(r.stderr ?? '');
  if (r.status === 0) { console.log('pretag: all affected suites green'); return 0; }
  const red = redSuites(`${r.stdout}\n${r.stderr}`);
  console.error(`pretag: RED ${red.length ? red.join(', ') : `(exit ${r.status}, no suite named)`}. Nothing is tagged.`);
  return 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(await main(process.argv.slice(2)));
