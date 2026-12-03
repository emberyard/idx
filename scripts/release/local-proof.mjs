#!/usr/bin/env node
// IDX-1634: "is this commit proven?" answered from a LOCAL record, because GitHub Actions is off and a GitHub check named `gate` can never appear.
//   node scripts/release/local-proof.mjs mode                       github | local (see gateMode)
//   node scripts/release/local-proof.mjs check <sha> [--need full-gate,pretag] [--override "<reason>"]
//                                                                   exit 0 proven, 1 NOT proven (one plain line + the command that proves it)
//   node scripts/release/local-proof.mjs gate                       the full gate (typecheck, test, build) on a CLEAN checkout, then writes the record
//   node scripts/release/local-proof.mjs run --check <name> -- <cmd> [args]   [-- <cmd2> ...]   any real check, same record rules
//   node scripts/release/local-proof.mjs show [sha]                 the records for a commit
// The record is written ONLY by a real check that ran on exactly the commit checked out, with a clean tree before and after (runChecked, or
// recordCheck from pretag-check.mjs). It lives outside the repo (IDX_PROOF_DIR, else <user cache folder>/idx-release-proof) and is never committed.
// Holds: sha, tree, check, exit code, start and end time, counts, clean-tree flags. A record for another sha, a dirty tree, a non-zero exit or no
// record is NOT proven. The one way round it is --override "<reason>": it prints a loud banner and writes an override record that says so.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const PROOF = {
  /** The real checks that may write a record, and the command that proves each one on a checked-out commit. */
  checks: {
    'full-gate': { command: 'node scripts/release/local-proof.mjs gate', what: 'typecheck, test and build on the commit' },
    pretag: { command: 'node scripts/release/pretag-check.mjs', what: 'the affected live suites on the commit' },
  },
  /** The steps of the full gate. Separate commands, run in order, stopping at the first red one (CLAUDE.md: run them as separate commands). */
  gateSteps: [['pnpm', ['typecheck']], ['pnpm', ['test']], ['pnpm', ['build']]],
  repo: 'emberyard/idx',
};

/** Pure: where the records live. Never inside the repo. */
export function proofDir(env = process.env, home = homedir(), os = platform()) {
  if (env.IDX_PROOF_DIR) return env.IDX_PROOF_DIR;
  const cache = env.XDG_CACHE_HOME || (os === 'darwin' ? join(home, 'Library', 'Caches') : join(home, '.cache'));
  return join(cache, 'idx-release-proof');
}

const SHA = /^[0-9a-f]{40}$/;
const recordFile = (dir, sha) => join(dir, `${sha}.json`);

/** Reads the records of one commit. A missing or unreadable file is "no records". */
export function readRecords(dir, sha) {
  try {
    const v = JSON.parse(readFileSync(recordFile(dir, sha), 'utf8'));
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

/** Appends one record (write to a temp file, then rename, so a crash never leaves half a file). */
export function appendRecord(dir, record) {
  if (!SHA.test(record.sha)) throw new Error(`not a full commit sha: ${record.sha}`);
  mkdirSync(dir, { recursive: true });
  const next = [...readRecords(dir, record.sha), record];
  const tmp = `${recordFile(dir, record.sha)}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(tmp, recordFile(dir, record.sha));
  return record;
}

/** Pure: one record. */
export function buildRecord({ sha, tree = '', check, exitCode, startedAt, endedAt, counts = {}, cleanBefore, cleanAfter, override = false, reason = '' }) {
  return { sha, tree, check, exitCode, startedAt, endedAt, counts, cleanBefore, cleanAfter, override, ...(override ? { reason } : {}) };
}

const short = (sha) => String(sha).slice(0, 8);
const proveCommand = (check, sha) => {
  const c = PROOF.checks[check];
  if (!c) return `a check named ${check}`;
  return check === 'pretag' ? `git checkout --detach ${short(sha)} && ${c.command} --head ${short(sha)}` : `git checkout --detach ${short(sha)} && ${c.command}`;
};

/**
 * Pure: is `sha` proven for every check in `need`? `records` are that commit's records, `head` is { sha, dirty } of the checkout (or null when unknown).
 * An override record covers every check. Otherwise each needed check needs the newest record for it: exit 0, tree clean before and after.
 * @returns {{ proven: boolean, overridden: boolean, line: string, missing: string[] }}
 */
export function evaluate({ sha, need = ['full-gate'], records = [], allShas = [], head = null }) {
  const s8 = short(sha);
  if (!SHA.test(String(sha))) return { proven: false, overridden: false, missing: need, line: `NOT PROVEN: "${sha}" is not a full commit sha.` };
  const ov = [...records].reverse().find((r) => r.override === true && r.sha === sha && r.exitCode === 0);
  if (ov) return { proven: true, overridden: true, missing: [], line: `PROVEN BY OVERRIDE: ${s8} (reason: ${ov.reason || 'none given'}; written ${ov.endedAt}). No check ran.` };
  const bad = [];
  const good = [];
  for (const c of need) {
    const r = [...records].reverse().find((x) => x.check === c && x.sha === sha && !x.override);
    if (!r) {
      const others = allShas.filter((x) => x !== sha);
      bad.push(`no ${c} record for ${s8}${others.length ? ` (records exist only for ${others.map(short).join(', ')})` : ''}. Prove it: ${proveCommand(c, sha)}`);
    } else if (r.exitCode !== 0) bad.push(`${c} FAILED on ${s8} (exit ${r.exitCode}). Fix it, then: ${proveCommand(c, sha)}`);
    else if (r.cleanBefore !== true || r.cleanAfter !== true) bad.push(`the ${c} record for ${s8} was taken with uncommitted changes. Commit or stash, then: ${proveCommand(c, sha)}`);
    else good.push(`${c} exit 0 ${r.endedAt}`);
  }
  if (bad.length === 0 && head && head.sha === sha && head.dirty) {
    return { proven: false, overridden: false, missing: need, line: `NOT PROVEN: ${s8} has uncommitted changes in this checkout since the check ran. Commit or stash, then re-run: ${proveCommand(need[0], sha)}` };
  }
  if (bad.length) return { proven: false, overridden: false, missing: need, line: `NOT PROVEN: ${bad.join(' | ')}` };
  return { proven: true, overridden: false, missing: [], line: `PROVEN: ${s8} (${good.join('; ')})` };
}

/** Pure: the loud text printed whenever an override is used. */
export function overrideBanner(sha, reason) {
  return [
    '!!! OVERRIDE: this commit was NOT proven by a check. !!!',
    `!!! ${short(sha)} is being treated as proven because of: ${reason}`,
    '!!! The override is written into the local proof record. !!!',
  ].join('\n');
}

/** Pure: which gate decides. IDX_RELEASE_GATE=local|github wins; otherwise Actions enabled (read from GitHub by the caller) means github. Unknown means local (the stricter side). */
export function gateMode({ env = {}, actionsEnabled = null } = {}) {
  const forced = String(env.IDX_RELEASE_GATE ?? '').toLowerCase();
  if (forced === 'local' || forced === 'github') return forced;
  return actionsEnabled === true ? 'github' : 'local';
}

const git = (args, cwd = root) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Reads whether Actions is enabled for the repo. null when it cannot be read (offline, no auth). */
export function readActionsEnabled(repo = PROOF.repo) {
  try {
    const out = execFileSync('gh', ['api', `repos/${repo}/actions/permissions`, '--jq', '.enabled'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 }).trim();
    return out === 'true' ? true : out === 'false' ? false : null;
  } catch { return null; }
}

export function currentGateMode(env = process.env) {
  return gateMode({ env, actionsEnabled: env.IDX_RELEASE_GATE ? null : readActionsEnabled(env.IDX_REPO || PROOF.repo) });
}

function checkoutState(cwd = root) {
  return { sha: git(['rev-parse', 'HEAD'], cwd), tree: git(['rev-parse', 'HEAD^{tree}'], cwd), dirty: git(['status', '--porcelain'], cwd) !== '' };
}

/**
 * The only writer of a real record. Call it right after a real check finished. Refuses (returns written:false with the reason) unless the checkout is at
 * `sha` (when given) and is clean now and was clean when the check started (`cleanBefore`).
 */
export function recordCheck({ check, exitCode, startedAt, endedAt, counts = {}, cleanBefore, sha, dir = proofDir(), cwd = root }) {
  const st = checkoutState(cwd);
  if (sha && st.sha !== sha) return { written: false, why: `the checkout is at ${short(st.sha)}, not ${short(sha)}` };
  const rec = buildRecord({ sha: st.sha, tree: st.tree, check, exitCode, startedAt, endedAt, counts, cleanBefore, cleanAfter: !st.dirty });
  appendRecord(dir, rec);
  return { written: true, record: rec };
}

/** Runs commands in order on the current checkout and records the result. Refuses to start on a dirty tree. Returns { exitCode, record }. */
export function runChecked({ check, steps, dir = proofDir(), cwd = root, spawn = spawnSync, now = () => new Date().toISOString(), log = console.log }) {
  const before = checkoutState(cwd);
  if (before.dirty) {
    log(`local-proof: refusing to run ${check}: the tree has uncommitted changes, so the result could not prove ${short(before.sha)}. Commit or stash first.`);
    return { exitCode: 3, record: null };
  }
  const startedAt = now();
  let exitCode = 0; let passed = 0;
  for (const [cmd, args] of steps) {
    log(`local-proof: [${check}] ${cmd} ${args.join(' ')}`);
    const r = spawn(cmd, args, { cwd, stdio: 'inherit' });
    if (r.status !== 0) { exitCode = r.status ?? 1; break; }
    passed += 1;
  }
  const res = recordCheck({ check, exitCode, startedAt, endedAt: now(), counts: { steps: steps.length, passed }, cleanBefore: true, sha: before.sha, dir, cwd });
  if (!res.written) { log(`local-proof: record NOT written: ${res.why}`); return { exitCode: exitCode || 3, record: null }; }
  log(`local-proof: ${check} ${exitCode === 0 ? 'passed' : `FAILED (exit ${exitCode})`} on ${short(res.record.sha)}; record written${res.record.cleanAfter ? '' : ' but the tree was dirty afterwards, so it does not prove the commit'}`);
  return { exitCode, record: res.record };
}

/**
 * The shared gate for the three release scripts. Prints one plain line. With `override` set it writes the override record (loud). Returns
 * { proven, overridden, line }.
 */
export function requireProof({ sha, need = ['full-gate'], override = '', dir = proofDir(), cwd = root, log = console.log, now = () => new Date().toISOString() }) {
  if (override) {
    log(overrideBanner(sha, override));
    appendRecord(dir, buildRecord({ sha, check: 'override', exitCode: 0, startedAt: now(), endedAt: now(), counts: { need: need.join(',') }, cleanBefore: false, cleanAfter: false, override: true, reason: override }));
  }
  let head = null;
  try { const st = checkoutState(cwd); head = { sha: st.sha, dirty: st.dirty }; } catch { /* not a checkout */ }
  const records = readRecords(dir, sha);
  const allShas = listShas(dir);
  const v = evaluate({ sha, need, records, allShas, head });
  log(v.line);
  return v;
}

function listShas(dir) {
  try { return readdirSync(dir).filter((f) => /^[0-9a-f]{40}\.json$/.test(f)).map((f) => f.slice(0, 40)); } catch { return []; }
}

function parseArgs(argv) {
  const o = { _: [], need: ['full-gate'], override: '', check: '', steps: [] };
  const dd = argv.indexOf('--');
  const head = dd === -1 ? argv : argv.slice(0, dd);
  if (dd !== -1) {
    let cur = [];
    for (const a of argv.slice(dd + 1)) { if (a === '--') { if (cur.length) o.steps.push(cur); cur = []; } else cur.push(a); }
    if (cur.length) o.steps.push(cur);
  }
  for (let i = 0; i < head.length; i++) {
    const a = head[i];
    if (a === '--need') o.need = String(head[++i] ?? '').split(',').filter(Boolean);
    else if (a === '--override') o.override = head[++i] ?? '';
    else if (a === '--check') o.check = head[++i] ?? '';
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else o._.push(a);
  }
  return o;
}

export function main(argv, env = process.env) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(`local-proof: ${e.message}`); return 2; }
  const [cmd, arg] = o._;
  if (cmd === 'mode') { console.log(currentGateMode(env)); return 0; }
  if (cmd === 'check') {
    if (!arg) { console.error('usage: local-proof.mjs check <sha> [--need full-gate,pretag] [--override "<reason>"]'); return 2; }
    let sha = arg;
    if (!SHA.test(sha)) { try { sha = git(['rev-parse', '--verify', `${arg}^{commit}`]); } catch { /* evaluate says it */ } }
    return requireProof({ sha, need: o.need, override: o.override }).proven ? 0 : 1;
  }
  if (cmd === 'gate') return runChecked({ check: 'full-gate', steps: PROOF.gateSteps }).exitCode;
  if (cmd === 'run') {
    if (!o.check || !PROOF.checks[o.check] || o.steps.length === 0) { console.error(`usage: local-proof.mjs run --check <${Object.keys(PROOF.checks).join('|')}> -- <cmd> [args] [-- <cmd2> ...]`); return 2; }
    return runChecked({ check: o.check, steps: o.steps.map(([c, ...a]) => [c, a]) }).exitCode;
  }
  if (cmd === 'show') {
    const sha = arg && SHA.test(arg) ? arg : git(['rev-parse', 'HEAD']);
    console.log(JSON.stringify(readRecords(proofDir(env), sha), null, 2));
    return 0;
  }
  console.error('usage: local-proof.mjs mode | check <sha> | gate | run --check <name> -- <cmd> | show [sha]');
  return 2;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(main(process.argv.slice(2)));
