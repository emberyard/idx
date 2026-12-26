/**
 * IDX-1701: two pure decisions for the Nightly updater (update.mjs), kept apart so they are unit-tested.
 *
 *  1. decideBuild: when is a new dev tip built? Not on a fixed 30-minute gap: once the tip has been still for DEBOUNCE_MS (a run
 *     of merges is one build), or, so a busy afternoon cannot starve Nightly, once the oldest unbuilt commit is MAX_WAIT_MS old.
 *     Ages come from git commit times, so no state file is needed.
 *  2. classifyChanges: is every file changed since the build we start from window-only (renderer code that only the window
 *     bundle contains)? Then the updater rebuilds just the renderer and swaps it into a copy of that build. Anything it cannot
 *     show is window-only is "full": electron-builder as before.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/**
 * IDX-1714: the Developer ID Application identity from `security find-identity -v -p codesigning` output. Returns the SHA-1 hash
 * (what codesign should be given: a name is a substring match and can be ambiguous) and the name without its prefix (what
 * electron-builder takes). Expired or non-Developer-ID lines (Apple Development) are never picked; the first valid one wins.
 * @param {string} out
 * @returns {{ hash: string, name: string, full: string } | null}
 */
export function pickDeveloperId(out) {
  for (const line of String(out ?? '').split('\n')) {
    if (/CSSMERR_|\(REVOKED|EXPIRED/i.test(line)) continue;
    const m = /^\s*\d+\)\s+([0-9A-F]{40})\s+"Developer ID Application: ([^"]+)"/.exec(line);
    if (m) return { hash: m[1], name: m[2], full: `Developer ID Application: ${m[2]}` };
  }
  return null;
}

/**
 * IDX-1714: the designated requirement printed by `codesign -d -r- <app>`. With piped output codesign writes it to STDOUT (only
 * "Executable=" goes to stderr); the quick path used to read stderr, so it never saw one and always fell back to a full build.
 * Reads both streams, so it works whichever one a macOS version uses.
 * @param {{ stdout?: string, stderr?: string }} r  a spawnSync result
 * @returns {string | undefined}
 */
export function designatedRequirement(r) {
  return (`${r?.stdout ?? ''}\n${r?.stderr ?? ''}`.match(/designated => (.*)/) ?? [])[1];
}

// ticket 1903: a build takes about a minute and a half now, so it waits for that long of quiet, never more than ten minutes in all.
export const DEBOUNCE_MS = 90_000;
export const MAX_WAIT_MS = 10 * 60_000;

// ticket 1919: while a built update cannot go in (Nightly is in use), a newer tip is built at most this often.
export const STAGED_REBUILD_MS = 60 * 60_000;

/**
 * True when the schedule should leave things as they are: a build is already waiting, it cannot be installed, and it is recent.
 * @param {{ now: number, stagedBuiltAt?: string | null, busy: boolean }} x
 */
export function waitsForStaged({ now, stagedBuiltAt, busy }) {
  const builtAt = Date.parse(stagedBuiltAt ?? '');
  return busy && Number.isFinite(builtAt) && now - builtAt < STAGED_REBUILD_MS;
}

/**
 * @param {{ now: number, tipAt: number, oldestUnbuiltAt?: number | null }} x  epoch ms
 * @returns {{ build: boolean, why: string, waitMs: number }}
 */
export function decideBuild({ now, tipAt, oldestUnbuiltAt }) {
  const tipAge = Math.max(0, now - tipAt);
  const oldest = oldestUnbuiltAt ?? tipAt;
  const oldestAge = Math.max(0, now - oldest);
  if (oldestAge >= MAX_WAIT_MS) return { build: true, why: `oldest unbuilt commit is ${Math.round(oldestAge / 60_000)} min old (cap ${MAX_WAIT_MS / 60_000} min)`, waitMs: 0 };
  if (tipAge >= DEBOUNCE_MS) return { build: true, why: `dev has been still for ${Math.round(tipAge / 60_000)} min`, waitMs: 0 };
  const waitMs = Math.min(DEBOUNCE_MS - tipAge, MAX_WAIT_MS - oldestAge);
  return { build: false, why: `dev moved ${Math.round(tipAge / 1000)} s ago; building after ${Math.round(DEBOUNCE_MS / 1000)} s of quiet`, waitMs };
}

// Markdown counts as neutral only in docs/ or at the repo root: some .md files ship in the app (for example
// packages/protocol/rules/working-rules.default.md is an app resource), and a quick build would leave the old copy in place.
const isNeutral = (p) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) || p.startsWith('docs/') || (/\.md$/.test(p) && !p.includes('/'));

/**
 * @param {string[]} paths  repo-relative, as `git diff --name-only` prints them
 * @param {{ tokensMainFiles?: Iterable<string> }} [o]  files of packages/tokens that the main process bundles (see tokensMainReach)
 * @returns {{ quick: boolean, why: string, blockers: string[] }}
 */
export function classifyChanges(paths, o = {}) {
  const mainTokens = new Set(o.tokensMainFiles ?? []);
  const blockers = [];
  for (const p of paths) {
    if (isNeutral(p)) continue;
    if (p.startsWith('apps/renderer/')) {
      if (p === 'apps/renderer/package.json') blockers.push(`${p} (dependencies)`);
      continue;
    }
    if (p.startsWith('packages/tokens/src/')) {
      if (p.endsWith('/index.ts') || mainTokens.has(p)) blockers.push(`${p} (the main process bundles it)`);
      continue;
    }
    // packages/protocol is imported by main, host and renderer alike (PROTOCOL_VERSION, settings, copy); a file there is never
    // shown to be renderer-only, so it takes the full build. Everything else (desktop, host, lockfile, scripts, ...) too.
    blockers.push(p);
  }
  if (blockers.length) return { quick: false, why: `${blockers.length} changed file(s) are not window-only, first: ${blockers[0]}`, blockers };
  return { quick: true, why: `${paths.length} changed file(s), all window-only`, blockers: [] };
}

/**
 * Files of packages/tokens/src reachable from whatever the main process imports (`windowBackground`): the defining file and its
 * relative imports. Conservative: a changed file in this set is never quick.
 * @returns {Set<string>} repo-relative paths
 */
export function tokensMainReach(repo, symbol = 'windowBackground') {
  const dir = join(repo, 'packages/tokens/src');
  const reach = new Set();
  if (!existsSync(dir)) return reach;
  const files = readdirSync(dir).filter((f) => /\.[cm]?[jt]s$/.test(f) && statSync(join(dir, f)).isFile());
  const defRe = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let)\\s+${symbol}\\b`);
  const queue = files.map((f) => join(dir, f)).filter((f) => defRe.test(readFileSync(f, 'utf8')));
  while (queue.length) {
    const f = queue.pop();
    const rel = relative(repo, f);
    if (reach.has(rel)) continue;
    reach.add(rel);
    for (const m of readFileSync(f, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      const base = resolve(dirname(f), m[1]).replace(/\.[cm]?[jt]s$/, '');
      for (const ext of ['.ts', '.js', '.mts', '.mjs']) if (existsSync(base + ext)) queue.push(base + ext);
    }
  }
  return reach;
}
