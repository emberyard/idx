#!/usr/bin/env node
// IDX-1195: one combined live pass for several pull requests or branches.
//   pnpm live:batch 120 121 feat/foo [--base origin/dev] [--out result.json] [--bisect]
// Creates a temporary worktree from the base, merges each ref in order (a conflict is left out and reported),
// selects the union of suites for the combined diff with select() from select-suites.mjs, builds once,
// and runs each suite once through scripts/live/live-lock.sh. A failed suite stays red for every input
// whose own diff selects it. --bisect reruns only the failed suites with one candidate removed at a time.
// Nothing is skipped or waived.
import { execFileSync, spawn } from 'node:child_process';
import { writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveSuitesRequired, LIVE_OFF_LINE } from '../live-switch.mjs';
import { select, loadCoverageMap, loadSuites } from './select-suites.mjs';
import { liveBase, acquireRunner, releaseRunner, pidAlive } from './runner-lock.mjs';
import { runSuitePool, createLoadGate, unregisteredLiveScripts, logUnregistered } from './suite-runner.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GIT_ID = {
  GIT_AUTHOR_NAME: 'idx-batch',
  GIT_AUTHOR_EMAIL: 'idx-batch@local',
  GIT_COMMITTER_NAME: 'idx-batch',
  GIT_COMMITTER_EMAIL: 'idx-batch@local',
};

export function parseArgs(argv) {
  const opt = {
    base: 'origin/dev', out: null, bisect: false, inputs: [], fetch: true,
    serial: false, rerunFailed: null, alsoBase: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base') opt.base = argv[++i];
    else if (a === '--out') opt.out = argv[++i];
    else if (a === '--bisect') opt.bisect = true;
    else if (a === '--no-fetch') opt.fetch = false;
    else if (a === '--serial') opt.serial = true;
    else if (a === '--also-base') opt.alsoBase = true;
    else if (a === '--rerun-failed') opt.rerunFailed = argv[++i];
    else if (a === '--') continue;
    else if (a.startsWith('--')) throw new Error(`batch-affected: unknown argument ${a}`);
    else opt.inputs.push(a);
  }
  if (!opt.inputs.length && !opt.rerunFailed) throw new Error('batch-affected: pass pull request numbers or branch names');
  if (opt.rerunFailed && !opt.rerunFailed.trim()) throw new Error('batch-affected: --rerun-failed needs a result file');
  return opt;
}

/** Failed suites from an earlier result whose inputs are the same set, in that file's order. */
export function previousFailed(prev, inputs) {
  if (!prev?.results) return [];
  const a = (prev.inputs ?? []).map((r) => String(r.input)).sort();
  const b = inputs.map(String).sort();
  if (!a.length || a.join('\0') !== b.join('\0')) return [];
  return prev.results.filter((r) => r.status === 'fail').map((r) => r.suite);
}

/**
 * Previous failures first, then suites an input's own diff selects, then the rest.
 * Within the last two groups, `suites` order (package.json order) is kept.
 */
export function orderBatchSuites(suites, { failed = [], owned = [] } = {}) {
  const have = new Set(suites);
  const failedSet = new Set(failed.filter((s) => have.has(s)));
  const ownedSet = new Set(owned);
  const first = failed.filter((s) => failedSet.has(s));
  const second = suites.filter((s) => ownedSet.has(s) && !failedSet.has(s));
  const rest = suites.filter((s) => !failedSet.has(s) && !ownedSet.has(s));
  return [...first, ...second, ...rest];
}

/** pass/pass, pass/fail, fail/pass, or fail/fail from two exit codes. */
export function rerunLabel(rc1, rc2) {
  const word = (rc) => (rc === 0 ? 'pass' : 'fail');
  return `${word(rc1)}/${word(rc2)}`;
}

/** A new path. Never the source result, even when --out names it. */
export function rerunDestination(source, out) {
  if (out && resolve(out) !== resolve(source)) return out;
  if (source.endsWith('.json')) return source.replace(/\.json$/, '.rerun.json');
  return `${source}.rerun.json`;
}

/** Suites in package.json order. Later lists only add names the first list did not have. */
export function unionSuites(lists, order) {
  const have = new Set(lists.flat());
  const known = order?.length ? order.filter((n) => have.has(n)) : [...have];
  const extra = [...have].filter((n) => !known.includes(n));
  return [...known, ...extra];
}

/** Included inputs whose own selection contains this suite. Empty means the combined diff alone selected it. */
export function ownersOf(suite, inputs) {
  const named = inputs.filter((b) => b.included && (b.suites ?? []).includes(suite)).map((b) => b.input);
  if (named.length) return named;
  return inputs.filter((b) => b.included).map((b) => b.input);
}

/**
 * One row per candidate removed. culprit when that removal passes and the suite failed on the full merge.
 * A pass does not clear the original failure: the suite stays red until a later full run.
 */
export function bisectVerdict(rows) {
  return rows.map((row) => ({ ...row, culprit: row.rc === 0 }));
}

export function selectionFor(files, root, extra = {}) {
  const coverageMap = extra.coverage === false ? null : (extra.coverageMap ?? loadCoverageMap(root));
  return select(files, { root, coverageMap, readSides: extra.readSides ?? null, coreAsSmoke: false });
}

function defaultGit(cwd, args, env = {}) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 << 20,
    env: { ...process.env, ...GIT_ID, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function gitResult(git, cwd, args) {
  try {
    return { code: 0, out: git(cwd, args) };
  } catch (err) {
    return { code: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

function rev(git, cwd, spec) {
  return git(cwd, ['rev-parse', '--verify', spec]).trim();
}

function treeOf(git, cwd, spec) {
  return git(cwd, ['rev-parse', '--verify', `${spec}^{tree}`]).trim();
}

function changedNames(git, cwd, base, head) {
  const out = gitResult(git, cwd, ['diff', '--name-only', `${base}...${head}`]);
  if (out.code !== 0) return [];
  return out.out.split('\n').map((s) => s.trim()).filter(Boolean);
}

function defaultResolve(input, git, root, fetch) {
  if (/^\d+$/.test(input)) {
    if (!fetch) throw new Error(`batch-affected: cannot resolve pull request ${input} without fetch`);
    const dest = `refs/batch-pr/${input}`;
    git(root, ['fetch', 'origin', `pull/${input}/head:${dest}`]);
    return { input, ref: dest };
  }
  const local = gitResult(git, root, ['rev-parse', '--verify', `${input}^{commit}`]);
  if (local.code === 0) return { input, ref: input };
  return { input, ref: `origin/${input}` };
}

function spawnOk(cmd, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: 'inherit' });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

async function defaultBuild(cwd) {
  return spawnOk('pnpm', ['--dir', cwd, 'build'], cwd);
}

function mergeOne(git, cwd, ref) {
  const merged = gitResult(git, cwd, ['merge', '--no-ff', '--no-edit', ref]);
  if (merged.code === 0) return { ok: true };
  gitResult(git, cwd, ['merge', '--abort']);
  return { ok: false, reason: 'merge conflict' };
}

function addWorktree(git, repo, dir, branch, start) {
  git(repo, ['worktree', 'add', '-b', branch, dir, start]);
}

function removeWorktree(git, repo, dir, branch) {
  gitResult(git, repo, ['worktree', 'remove', '--force', dir]);
  gitResult(git, repo, ['branch', '-D', branch]);
  rmSync(dir, { recursive: true, force: true });
}

function showFile(git, cwd, spec) {
  const r = gitResult(git, cwd, ['show', spec]);
  return r.code === 0 ? r.out : null;
}

/**
 * @param {object} opts
 * @param {string[]} opts.inputs
 * @param {string} [opts.base]
 * @param {string} [opts.root]
 * @param {boolean} [opts.bisect]
 * @param {string|null} [opts.out]
 * @param {boolean} [opts.fetch]
 * @param {boolean} [opts.coverage]
 * @param {function} [opts.git]
 * @param {function} [opts.resolve]
 * @param {function} [opts.build]
 * @param {function} [opts.runSuite]
 * @param {function} [opts.workDir]
 * @param {boolean} [opts.serial]
 * @param {boolean} [opts.alsoBase]
 * @param {string|null} [opts.rerunFailed]
 * @param {string} [opts.liveBase]
 * @param {function} [opts.log]
 */
export async function runBatch(opts) {
  const root = opts.root ?? ROOT;
  const git = opts.git ?? defaultGit;
  const baseName = opts.base ?? 'origin/dev';
  const fetch = opts.fetch !== false;
  const log = opts.log ?? console.error;
  let rerunSource = null;
  if (opts.rerunFailed) {
    const raw = readFileSync(opts.rerunFailed, 'utf8');
    rerunSource = JSON.parse(raw);
    opts = {
      ...opts,
      inputs: (rerunSource.inputs ?? []).map((r) => r.input).filter(Boolean),
      out: rerunDestination(opts.rerunFailed, opts.out),
    };
    if (!opts.inputs.length) throw new Error('batch-affected: rerun result has no inputs');
  }
  const resolve = opts.resolve ?? ((input) => defaultResolve(input, git, root, fetch));
  const build = opts.build ?? defaultBuild;
  const runSuite = opts.runSuite ?? null;
  const coverage = opts.coverage !== false;
  const stamp = opts.stamp ?? Date.now();
  const made = [];

  const baseCommit = rev(git, root, `${baseName}^{commit}`);
  const baseTree = treeOf(git, root, baseCommit);
  const resolved = [];
  for (const input of opts.inputs) {
    try {
      const row = await resolve(input);
      const commit = rev(git, root, `${row.ref}^{commit}`);
      resolved.push({ input, ref: row.ref, commit, tree: treeOf(git, root, commit), included: false, conflict: false, reason: null, suites: [] });
    } catch (err) {
      resolved.push({ input, ref: null, commit: null, tree: null, included: false, conflict: false, reason: err.message, suites: [] });
    }
  }

  const branch = `idx-batch-live-${stamp}`;
  const dir = opts.workDir ? opts.workDir() : join(tmpdir(), `idx-batch-${stamp}-${process.pid}`);
  addWorktree(git, root, dir, branch, baseCommit);
  made.push({ dir, branch });

  for (const row of resolved) {
    if (!row.ref) continue;
    const merged = mergeOne(git, dir, row.ref);
    if (!merged.ok) {
      row.conflict = true;
      row.reason = merged.reason;
      continue;
    }
    row.included = true;
  }

  const order = loadSuites(dir).map((s) => s.name);
  const readSides = (f) => [showFile(git, root, `${baseCommit}:${f}`), showFile(git, dir, `HEAD:${f}`)];
  for (const row of resolved) {
    if (!row.included) continue;
    const files = changedNames(git, root, baseCommit, row.commit);
    row.suites = selectionFor(files, dir, { coverage, readSides: (f) => [showFile(git, root, `${baseCommit}:${f}`), showFile(git, root, `${row.commit}:${f}`)] }).suites;
  }

  const combinedFiles = changedNames(git, dir, baseCommit, 'HEAD');
  const combined = selectionFor(combinedFiles, dir, { coverage, readSides });
  const included = resolved.filter((r) => r.included);
  let suites = included.length ? unionSuites([combined.suites], order) : [];
  let packageScripts = {};
  try { packageScripts = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts ?? {}; } catch { packageScripts = {}; }
  const unregistered = unregisteredLiveScripts(packageScripts);
  if (unregistered.length) logUnregistered(unregistered, log);
  suites = suites.filter((name) => !unregistered.includes(name));
  const owned = [...new Set(included.flatMap((r) => r.suites ?? []))];
  const previous = !rerunSource && opts.out ? readJson(opts.out) : null;
  if (!rerunSource) suites = orderBatchSuites(suites, { failed: previousFailed(previous, opts.inputs), owned });

  const result = {
    base: baseName,
    baseCommit,
    baseTree,
    integration: null,
    inputs: resolved,
    excluded: resolved.filter((r) => !r.included).map((r) => ({ input: r.input, reason: r.reason })),
    files: combinedFiles,
    rule: combined.rule ?? null,
    suites,
    results: [],
    bisect: [],
    unregistered,
    waived: false,
  };
  if (rerunSource) {
    result.rerunOf = opts.rerunFailed;
    const failedBefore = (rerunSource.results ?? []).filter((r) => r.status === 'fail').map((r) => r.suite);
    suites = failedBefore.filter((name) => suites.includes(name) || order.includes(name));
    suites = suites.filter((name) => !unregistered.includes(name));
    result.suites = suites;
  }

  if (!included.length) {
    result.integration = { ref: branch, commit: baseCommit, tree: baseTree };
    return finish(result, opts, git, root, made);
  }

  const buildRc = await build(dir);
  result.build = { rc: buildRc };
  if (buildRc !== 0) {
    result.integration = headOf(git, dir, branch);
    for (const suite of suites) {
      result.results.push({ suite, rc: null, status: 'not-run', owners: ownersOf(suite, resolved), waived: false, reason: 'build failed' });
    }
    return finish(result, opts, git, root, made);
  }

  const stateBase = opts.liveBase ?? liveBase(opts.env);
  const held = opts.lock === false ? { ok: true } : await acquireRunner({
    base: stateBase,
    pid: process.pid,
    queue: false,
    isAlive: opts.isAlive ?? pidAlive,
    sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
  });
  if (!held.ok) {
    result.integration = headOf(git, dir, branch);
    for (const suite of suites) {
      result.results.push({ suite, rc: null, status: 'not-run', owners: ownersOf(suite, resolved), waived: false, reason: `another live run is already going (${held.pid ?? 'unknown'})` });
    }
    return finish(result, opts, git, root, made);
  }
  const gate = createLoadGate({ ...opts, log, label: 'live:batch' });
  const started = opts.now ? opts.now() : Date.now();
  const failedNames = [];
  let done = 0;
  const planned = rerunSource ? suites.length * 2 : suites.length;
  const note = (row) => {
    done += 1;
    const name = row.suite ?? row.s;
    if (row.rc !== 0 && row.rc != null && !failedNames.includes(name)) failedNames.push(name);
    const elapsed = Math.round(((opts.now ? opts.now() : Date.now()) - started) / 1000);
    log(`[live:batch] ${done}/${planned} done; failed: ${failedNames.length ? failedNames.join(', ') : 'none'}; elapsed ${elapsed}s`);
  };
  try {
    if (rerunSource) {
      for (const suite of suites) {
        const attempts = [];
        for (let n = 0; n < 2; n++) {
          const pool = await runSuitePool([suite], {
            root: dir, serial: true, slots: 1, gate, runSuite, log, label: 'live:batch',
          });
          const row = pool.results[0];
          attempts.push(row ? row.rc : null);
          if (row) note(row);
        }
        const [rc1, rc2] = attempts;
        const label = rc1 == null || rc2 == null ? 'not-run' : rerunLabel(rc1, rc2);
        const passed = rc1 === 0 && rc2 === 0;
        result.results.push({
          suite, rc: passed ? 0 : (rc1 === 0 ? rc2 : rc1), status: passed ? 'pass' : 'fail',
          label, attempts, owners: ownersOf(suite, resolved), waived: false,
        });
      }
    } else {
      const pool = await runSuitePool(suites, {
        root: dir, serial: !!opts.serial, gate, runSuite, log, label: 'live:batch',
        env: opts.env, slots: opts.slots, onDone: (row) => note(row),
      });
      for (const row of pool.results) {
        const status = row.rc === 0 ? 'pass' : 'fail';
        result.results.push({ suite: row.suite, rc: row.rc, status, owners: ownersOf(row.suite, resolved), waived: false });
      }
      for (const name of pool.unstarted) {
        if (result.results.some((r) => r.suite === name)) continue;
        result.results.push({ suite: name, rc: null, status: 'not-run', owners: ownersOf(name, resolved), waived: false, reason: 'load' });
      }
      if (pool.loadAbort) result.loadAbort = pool.loadAbort.message;
    }
    result.integration = headOf(git, dir, branch);

    if (opts.alsoBase) {
      const failedRows = result.results.filter((r) => r.status === 'fail');
      if (failedRows.length) {
        const baseBranch = `idx-batch-base-${stamp}`;
        const baseDir = join(tmpdir(), `idx-batch-base-${stamp}-${process.pid}`);
        addWorktree(git, root, baseDir, baseBranch, baseCommit);
        made.push({ dir: baseDir, branch: baseBranch });
        const baseBuild = await build(baseDir);
        for (const row of failedRows) {
          if (baseBuild !== 0) { row.onBase = 'not-run'; row.onBaseReason = 'build failed'; continue; }
          const pool = await runSuitePool([row.suite], {
            root: baseDir, serial: true, slots: 1, gate, runSuite, log, label: 'live:batch',
          });
          const rc = pool.results[0]?.rc;
          row.onBase = rc === 0 ? 'pass' : (rc == null ? 'not-run' : 'fail');
          row.onBaseRc = rc ?? null;
          log(`[live:batch] ${done}/${planned} done; failed: ${failedNames.length ? failedNames.join(', ') : 'none'}; on base ${row.suite}: ${row.onBase}; elapsed ${Math.round(((opts.now ? opts.now() : Date.now()) - started) / 1000)}s`);
        }
      }
    }
  } finally {
    if (opts.lock !== false) releaseRunner(stateBase, process.pid);
  }

  if (opts.bisect && !rerunSource) {
    const failed = result.results.filter((r) => r.status === 'fail');
    for (const fail of failed) {
      for (const candidate of fail.owners) {
        const row = await bisectOne({ git, root, baseCommit, resolved, candidate, suite: fail.suite, build, runSuite, stamp, made, coverage });
        result.bisect.push(row);
      }
    }
    result.bisect = bisectVerdict(result.bisect);
  }

  return finish(result, opts, git, root, made);
}

async function bisectOne({ git, root, baseCommit, resolved, candidate, suite, build, runSuite, stamp, made, coverage }) {
  const branch = `idx-batch-bisect-${stamp}-${safe(candidate)}-${suite}`;
  const dir = join(tmpdir(), `idx-bisect-${stamp}-${process.pid}-${safe(candidate)}-${suite}`);
  addWorktree(git, root, dir, branch, baseCommit);
  made.push({ dir, branch });
  const keep = resolved.filter((r) => r.included && r.input !== candidate);
  for (const row of keep) {
    const merged = mergeOne(git, dir, row.ref);
    if (!merged.ok) {
      return { suite, removed: candidate, rc: null, status: 'not-run', reason: `merge conflict without ${candidate}`, culprit: false };
    }
  }
  const buildRc = await build(dir);
  if (buildRc !== 0) return { suite, removed: candidate, rc: null, status: 'not-run', reason: 'build failed', culprit: false };
  const rc = runSuite
    ? await runSuite(suite, dir)
    : (await runSuitePool([suite], { root: dir, serial: true, label: 'live:batch' })).results[0]?.rc ?? 1;
  return { suite, removed: candidate, rc, status: rc === 0 ? 'pass' : 'fail', culprit: false, coverageUsed: coverage !== false };
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

function headOf(git, dir, ref) {
  const commit = rev(git, dir, 'HEAD');
  return { ref, commit, tree: treeOf(git, dir, commit) };
}

function safe(name) {
  return String(name).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40);
}

function finish(result, opts, git, root, made) {
  const text = formatText(result);
  if (opts.out) {
    writeFileSync(opts.out, `${JSON.stringify(result, null, 2)}\n`);
    const txt = opts.out.endsWith('.json') ? opts.out.replace(/\.json$/, '.txt') : `${opts.out}.txt`;
    writeFileSync(txt, text);
    result.wrote = { json: opts.out, text: txt };
  }
  if (!opts.keep) {
    for (const row of made.reverse()) removeWorktree(git, root, row.dir, row.branch);
  }
  return result;
}

export function formatText(result) {
  const lines = [];
  lines.push(`base ${result.base} ${result.baseCommit} ${result.baseTree}`);
  if (result.integration) lines.push(`integration ${result.integration.ref} ${result.integration.commit} ${result.integration.tree}`);
  lines.push('included:');
  for (const row of result.inputs.filter((r) => r.included)) {
    lines.push(`  ${row.input} ${row.ref} ${row.commit} ${row.tree} ${row.suites.join(',')}`);
  }
  lines.push('excluded:');
  for (const row of result.excluded) lines.push(`  ${row.input} ${row.reason}`);
  lines.push('suites:');
  for (const row of result.results) {
    const mark = row.status === 'pass' ? 'ok' : 'FAIL';
    const extra = [
      row.label ? `rerun ${row.label}` : '',
      row.onBase ? `on base: ${row.onBase}` : '',
      row.reason ? `(${row.reason})` : '',
    ].filter(Boolean).join(' ');
    lines.push(`  ${mark} ${row.suite} owners: ${row.owners.join(', ')}${extra ? ` ${extra}` : ''}`);
  }
  if (result.bisect?.length) {
    lines.push('bisect:');
    for (const row of result.bisect) {
      const mark = row.culprit ? 'culprit' : (row.status ?? 'not-run');
      lines.push(`  ${row.suite} without ${row.removed}: ${mark}${row.rc == null ? '' : ` rc=${row.rc}`}`);
    }
  }
  lines.push('waived: no');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

export function exitCode(result) {
  if (result.build && result.build.rc !== 0) return 1;
  if (!result.inputs.some((r) => r.included)) return 1;
  if (result.results.some((r) => r.status !== 'pass')) return 1;
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!liveSuitesRequired()) { console.log(LIVE_OFF_LINE); process.exit(0); } // IDX-1638
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = await runBatch(args);
    process.stdout.write(formatText(result));
    process.exit(exitCode(result));
  } catch (err) {
    console.error(err.message ?? err);
    process.exit(2);
  }
}
