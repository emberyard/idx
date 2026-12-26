#!/usr/bin/env node
/**
 * IDX-1113 (21 Nov): update IDX Nightly on this Mac to the newest dev. Safe to run any time.
 *
 *   node scripts/nightly/update.mjs            build if origin/dev moved, then install (or stage, if Nightly is in use)
 *   node scripts/nightly/update.mjs --now      same, and install even while Nightly is in use (it asks before stopping chats)
 *   node scripts/nightly/update.mjs --auto     the schedule: builds once dev has been still for a moment, at most hourly while a build waits to go in, skips during a hold
 *   node scripts/nightly/update.mjs --apply    install the staged build now
 *   node scripts/nightly/update.mjs --rollback swap back to the previous Nightly
 *   node scripts/nightly/update.mjs --here     build this worktree's HEAD as it is (no fetch, no checkout)
 *   node scripts/nightly/update.mjs --status   print what is installed, staged and kept
 *
 * Builds in the worktree this script lives in (detached at origin/dev), through the heavy-job gate when one is set
 * (IDX_NIGHTLY_GATE). Smoke-starts the built app hidden on a scratch data folder before it is used. Installs to
 * ~/Applications/IDX Nightly.app by rename (atomic), keeps the build before it for one-step rollback, and writes one line per
 * run to ~/Library/Caches/idx-nightly/nightly.log. Never touches /Applications/IDX.app or the stable app's data folder.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPLY, applyStaged, bundleSwap, manifestAfterCrash, repairHalfSwap } from './apply.mjs';
import { buildRef, nextBuildOfDay } from './build-number.mjs';
import { LIMITS, gitNetworkArgs, lockDecision } from './limits.mjs';
import { trimLog } from './log-trim.mjs';
import { classifyAppProcesses } from './process-match.mjs';
import { classifyChanges, decideBuild, designatedRequirement, pickDeveloperId, tokensMainReach, waitsForStaged } from './quick-path.mjs';
import { realDeps, verifyDevRange } from './verify-dev.mjs';

const HOME = homedir();
const REPO = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const CH = join(HOME, 'Library/Caches/idx-nightly');
const APP_NAME = 'IDX Nightly';
const BUNDLE_ID = 'dev.emberyard.idx.nightly';
const INSTALLED = join(HOME, 'Applications', `${APP_NAME}.app`);
const STAGED = join(CH, 'staged', `${APP_NAME}.app`);
const PREVIOUS = join(CH, 'previous', `${APP_NAME}.app`);
const MANIFEST = join(CH, 'manifest.json');
const ACTIVITY = join(CH, 'activity.json');
const LOG = join(CH, 'nightly.log');
const LOCK = join(CH, 'update.lock');
/** IDX-1363: the last apply's outcome, read by the app's update banner (a refusal shows its reason and "Try again"). */
const RESULT = join(CH, 'apply-result.json');
const APP_BINARY = join(INSTALLED, 'Contents/MacOS', APP_NAME);
/** U-1: "Try again" left by a second --apply while this run holds the lock. */
const RETRY = join(CH, 'apply-retry');
/** IDX-1838: names the build being put in place, just before the app is asked to quit: the app then leaves its engine (and the chats) running if it can. */
const APPLYING = join(CH, 'applying.json');
/** IDX-1838: how long a new build waits for the open app to say whether it can go in while chats work (the app writes its activity every 30 s). */
const KEEPS_WAIT_MS = 45_000;
const BUILT = join(REPO, 'apps/desktop/release/mac-arm64', `${APP_NAME}.app`);
/** Inside the bundle; written into apps/desktop/out before packaging, so the signature covers it and nothing changes after signing. */
const INFO_IN_APP = 'Contents/Resources/app/out/nightly-build.json';
const IDLE_MS = 5 * 60_000;
const ACTIVITY_FRESH_MS = 90_000;

const args = new Set(process.argv.slice(2));
const known = ['--now', '--auto', '--apply', '--rollback', '--here', '--status', '--from-app', '--force'];
for (const a of args) if (!known.includes(a)) { console.error(`Unknown argument: ${a}. Known: ${known.join(' ')}`); process.exit(1); }
const NOW = args.has('--now');
const AUTO = args.has('--auto');

// A launchd job or the app starts this with a bare PATH: find git, node and pnpm.
const nvm = join(HOME, '.nvm/versions/node');
let nodeBin = [];
try { nodeBin = readdirSync(nvm).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).reverse().map((v) => join(nvm, v, 'bin')).filter((d) => existsSync(join(d, 'pnpm'))).slice(0, 1); } catch { /* no nvm */ }
process.env.PATH = [...nodeBin, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', process.env.PATH ?? ''].join(':');
delete process.env.ELECTRON_RUN_AS_NODE; // never leak into the build or the smoke start

mkdirSync(CH, { recursive: true });
const runLog = process.env.IDX_NIGHTLY_RUN_LOG;
function say(msg) { const line = `${new Date().toISOString()} ${msg}`; console.log(line); if (runLog) { try { appendFileSync(runLog, `${line}\n`); } catch { /* */ } } }
function logLine(action, fields) {
  const parts = Object.entries(fields).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${v}`);
  appendFileSync(LOG, `${new Date().toISOString()} ${action} ${parts.join(' ')}\n`);
  say(`${action} ${parts.join(' ')}`);
}
function readJson(file) { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } }
function writeJson(file, value) { writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`); renameSync(`${file}.tmp`, file); }
function git(...a) { return execFileSync('git', ['-C', REPO, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: LIMITS.gitMs }).trim(); }
/** IDX-1854: the one network call, with a time limit and git's own stall guard (a hung fetch used to stop the schedule for a day). */
function gitFetch() { execFileSync('git', [...gitNetworkArgs(), '-C', REPO, 'fetch', '-q', 'origin', 'dev'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: LIMITS.fetchMs, killSignal: 'SIGKILL' }); }
/** IDX-1854: offline is logged once when it starts and once when it ends, not every ten minutes (the schedule keeps trying). */
const OFFLINE = join(CH, 'offline-since');
function noteOffline(err) {
  const why = String(err.message ?? err).replace(/\s+/g, ' ');
  if (!existsSync(OFFLINE)) { writeFileSync(OFFLINE, String(Date.now())); logLine('offline', { why: why.slice(0, 300) }); } else say(`still offline: ${why.slice(0, 120)}`);
}
function noteOnline() {
  if (!existsSync(OFFLINE)) return;
  const since = Number(readFileSync(OFFLINE, 'utf8')) || Date.now();
  rmSync(OFFLINE, { force: true });
  logLine('back-online', { after: `${Math.round((Date.now() - since) / 60_000)}min` });
}
function run(cmd, a, env = {}) {
  say(`run: ${cmd} ${a.join(' ')}`);
  const r = spawnSync(cmd, a, { stdio: runLog ? ['ignore', 'pipe', 'pipe'] : 'inherit', env: { ...process.env, ...env }, maxBuffer: 256 * 1024 * 1024, timeout: LIMITS.stepMs, killSignal: 'SIGKILL' });
  if (runLog && r.stdout) appendFileSync(runLog, r.stdout.toString().split('\n').slice(-40).join('\n'));
  if (r.error?.code === 'ETIMEDOUT') throw new Error(`${cmd} ${a[0] ?? ''} ran longer than ${Math.round(LIMITS.stepMs / 60_000)} min and was stopped`);
  if (r.status !== 0) { if (runLog && r.stderr) appendFileSync(runLog, r.stderr.toString().split('\n').slice(-80).join('\n')); throw new Error(`${cmd} ${a[0] ?? ''} failed (exit ${r.status})`); }
}
/** Heavy commands go through the gate (a script that runs its arguments when a slot is free), when one is set. */
function heavy(cmd, a, env) {
  const gate = process.env.IDX_NIGHTLY_GATE;
  if (gate && existsSync(gate)) run(gate, [cmd, ...a], env); else run(cmd, a, env);
}
function holdFiles() { return [join(CH, 'HOLD'), ...(process.env.IDX_NIGHTLY_HOLD_FILES ?? '').split(':').filter(Boolean)]; }
function moveAway(path) {
  if (!existsSync(path)) return;
  const trash = join(CH, 'trash');
  mkdirSync(trash, { recursive: true });
  const to = join(trash, `${Date.now()}-${path.split('/').pop()}`);
  renameSync(path, to);
  rmSync(to, { recursive: true, force: true });
}

// ---- Is Nightly in use? (its own activity file, written every 30 s by the app) ----
/** IDX-1363: every process from the installed app's binary, each marked app / self / updater / node-script (see process-match.mjs). */
function listApp() {
  const ps = (col) => spawnSync('ps', ['-axo', `pid=,${col}=`], { encoding: 'utf8' }).stdout;
  // ps shows each executable path as launched; process-match compares file identity (device + inode), not the string.
  return classifyAppProcesses({ comm: ps('comm'), args: ps('args'), binary: APP_BINARY, selfPid: process.pid });
}
function nightlyPids() { return listApp().filter((p) => p.kind === 'app').map((p) => p.pid); }
/** `sha`: the build that would be installed. IDX-1838: chats and jobs do not count when the app says they keep running through this one. */
function usage(sha) {
  const pids = nightlyPids();
  if (pids.length === 0) return { running: false, busy: false, why: 'Nightly is not open' };
  const a = readJson(ACTIVITY);
  if (!a || Date.now() - a.at > ACTIVITY_FRESH_MS) return { running: true, busy: true, why: 'Nightly is open and its activity is unknown (older build or not answering)' };
  const keeps = typeof sha === 'string' && a.keeps === sha;
  if (!keeps && (a.chats > 0 || a.jobs > 0)) return { running: true, busy: true, why: `Nightly is running ${a.chats} chat(s) and ${a.jobs} job(s)` };
  if (a.focused) return { running: true, busy: true, why: 'a Nightly window is in front' };
  const idle = Date.now() - a.lastFocusedAt;
  if (idle < IDLE_MS) return { running: true, busy: true, why: `Nightly was in front ${Math.round(idle / 1000)} s ago` };
  return { running: true, busy: false, why: `Nightly is open but idle for ${Math.round(idle / 60_000)} min with ${a.chats > 0 || a.jobs > 0 ? 'its running chats staying up through the update' : 'nothing running'}` };
}
/** U-5: the Apple-event quit and whether macOS delivered it (a denied Automation permission or a timeout is its own reason). */
function requestQuit() {
  const r = spawnSync('osascript', ['-e', `tell application id "${BUNDLE_ID}" to quit`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000 });
  const ok = r.status === 0 && !r.error;
  return { ok, detail: ok ? '' : `status=${r.status ?? 'none'} ${r.error ? `error=${r.error.code ?? r.error.message}` : ''} ${String(r.stderr ?? '').trim()}`.replace(/\s+/g, ' ').trim() };
}
async function quitNightly() {
  if (nightlyPids().length === 0) return true;
  const q = requestQuit();
  if (!q.ok) { logLine('quit-request-failed', { detail: q.detail }); return false; }
  const t0 = Date.now();
  while (Date.now() - t0 < APPLY.quitCapMs) {
    await new Promise((r) => setTimeout(r, APPLY.pollMs));
    if (nightlyPids().length === 0) return true;
  }
  return false; // it asked about running chats, or is stuck: never force it
}
function openNightly() { spawn('open', [INSTALLED], { detached: true, stdio: 'ignore' }).unref(); }

// ---- Lock (one run at a time) ----
function holderArgs(pid) { try { return spawnSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8' }).stdout.trim(); } catch { return ''; } }
function takeLock() {
  try { mkdirSync(LOCK); } catch {
    const pid = Number(readFileSync(join(LOCK, 'pid'), 'utf8').trim() || 0);
    let alive = false; try { if (pid) { process.kill(pid, 0); alive = true; } } catch { /* gone */ }
    // IDX-1854: a holder that has run far longer than any real run is hung (it blocks launchd's schedule): end it and take over.
    let startedAt = null; try { startedAt = Number(readFileSync(join(LOCK, 'started'), 'utf8')) || statSync(LOCK).mtimeMs; } catch { try { startedAt = statSync(LOCK).mtimeMs; } catch { /* */ } }
    const decision = lockDecision({ alive, startedAt, now: Date.now(), holderArgs: alive ? holderArgs(pid) : '' });
    if (decision === 'end-hung') {
      logLine('ended-hung-run', { pid, runningMin: Math.round((Date.now() - startedAt) / 60_000) });
      try { process.kill(pid, 'SIGKILL'); } catch { /* gone already */ }
      alive = false;
    } else if (decision === 'wait') {
      // U-1: "Try again" while the running updater waits for Nightly to close. It cannot take the lock, so it leaves a marker;
      // the waiting updater sees it within a second and asks Nightly to close again.
      if (args.has('--apply')) { writeFileSync(RETRY, String(Date.now())); logLine('apply-retry-requested', { waiting: pid }); process.exit(0); }
      say(`another update is running (pid ${pid}); nothing to do`); process.exit(0);
    }
    rmSync(LOCK, { recursive: true, force: true }); mkdirSync(LOCK);
  }
  writeFileSync(join(LOCK, 'started'), String(Date.now()));
  writeFileSync(join(LOCK, 'pid'), String(process.pid));
  process.on('exit', () => { try { rmSync(LOCK, { recursive: true, force: true }); } catch { /* */ } });
}

// ---- Swap ----
/** IDX-1838: a build made this minute is not in the app's last activity yet: wait for its next line, only when chats are all that holds the update back. */
async function usageFor(sha) {
  const seen = readJson(ACTIVITY);
  let u = usage(sha);
  const until = Date.now() + KEEPS_WAIT_MS;
  while (u.busy && seen && 'keeps' in seen && Date.now() < until && (readJson(ACTIVITY)?.at ?? 0) <= seen.at) {
    await new Promise((r) => setTimeout(r, 1000));
    u = usage(sha);
  }
  return usage(sha);
}

async function install(build, how) {
  const prs = build.prs.map((p) => `#${p.number}`).join(',');
  const m = readJson(MANIFEST) ?? {};
  const previous = m.sha ? buildRef({ ...m, prs: m.prs ?? [] }) : (m.previous ?? null);
  mkdirSync(dirname(PREVIOUS), { recursive: true });
  mkdirSync(dirname(INSTALLED), { recursive: true });
  const swap = bundleSwap({
    installed: INSTALLED, staged: STAGED, previous: PREVIOUS, scratch: CH, moveAway,
    onDone: () => writeJson(MANIFEST, { schema: 1, sha: build.sha, short: build.short, builtAt: build.builtAt, ...buildRef({ sha: build.sha, builtAt: build.builtAt, buildOfDay: build.buildOfDay, baseVersion: build.baseVersion }), protocolVersion: build.protocolVersion, prs: build.prs, previous, staged: null, phone: m.phone ?? null, ...(m.buildDay ? { buildDay: m.buildDay } : {}) }),
  });
  const r = await applyStaged({
    sha: build.short,
    listApp,
    requestQuit: () => { try { writeJson(APPLYING, { sha: build.sha, at: Date.now() }); } catch { /* the app then asks about its chats, as before */ } return requestQuit(); },
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    now: () => Date.now(),
    swap: () => swap.swap(),
    restore: () => swap.restore(),
    repair: () => repairHalfSwap({ installed: INSTALLED, staged: STAGED, previous: PREVIOUS, scratch: CH, moveAway }),
    retryRequested: () => { if (!existsSync(RETRY)) return false; rmSync(RETRY, { force: true }); return true; },
    open: openNightly,
    log: logLine,
    result: (x) => { try { writeJson(RESULT, { sha: build.sha, at: Date.now(), ...x }); } catch { /* the banner then shows no reason */ } },
    // The app asked (its Restart button), or the owner ran --now: it must be open at the end even if it was already closed.
    reopen: args.has('--from-app') || NOW || how === 'first',
    // U-5: only a run the owner asked for writes the outcome the banner shows ("did not install, Try again").
    surface: args.has('--from-app') || NOW,
  });
  if (r.ok) logLine('installed', { sha: build.short, how: r.how === 'after-quit' ? `${how}-after-quit` : how, prs, previous: previous?.sha?.slice(0, 9) });
  return r.ok;
}

/** U-2: an earlier run that died between renames left the app missing or the folders out of step with the manifest: fix it first. */
function repairAtStart() {
  try {
    const done = repairHalfSwap({ installed: INSTALLED, staged: STAGED, previous: PREVIOUS, scratch: CH, moveAway });
    if (done.length) logLine('repaired', { done: done.join('; ') });
    const m = readJson(MANIFEST);
    const fixed = existsSync(INSTALLED) ? manifestAfterCrash(m, readJson(join(INSTALLED, INFO_IN_APP))) : null;
    if (fixed) { writeJson(MANIFEST, fixed); logLine('repaired', { done: `manifest now names the installed build ${fixed.short}` }); }
  } catch (err) { logLine('repair-failed', { why: String(err.message ?? err).replace(/\s+/g, ' ') }); }
}

async function rollback() {
  const m = readJson(MANIFEST);
  if (!m?.previous || !existsSync(PREVIOUS)) { say('no previous Nightly kept; nothing to roll back to'); process.exit(3); }
  if (!(await quitNightly())) { logLine('rollback-refused', { why: `Nightly did not quit within ${APPLY.quitCapMs / 1000} s` }); process.exit(4); }
  const tmp = join(CH, `swap-rb-${Date.now()}.app`); // a leftover of this name is undone by repairHalfSwap
  renameSync(INSTALLED, tmp);
  renameSync(PREVIOUS, INSTALLED);
  renameSync(tmp, PREVIOUS);
  writeJson(MANIFEST, { ...m, sha: m.previous.sha, short: m.previous.sha.slice(0, 9), builtAt: m.previous.builtAt, buildOfDay: m.previous.buildOfDay, baseVersion: m.previous.baseVersion, prs: m.previous.prs ?? [], previous: buildRef({ ...m, prs: m.prs ?? [] }), staged: null });
  logLine('rolled-back', { sha: m.previous.sha.slice(0, 9), from: m.short });
  openNightly();
}

function prsBetween(from, to) {
  let range;
  // Not --first-parent: a build of a branch with dev merged in must still list dev's squash-merged PRs. Only subjects ending in (#n) count.
  try { range = from ? git('log', '--format=%s', `${from}..${to}`) : git('log', '--first-parent', '--format=%s', '-15', to); } catch { range = git('log', '--first-parent', '--format=%s', '-15', to); }
  return range.split('\n').filter(Boolean).map((s) => { const m = /^(.*) \(#(\d+)\)$/.exec(s); return m ? { number: Number(m[2]), title: m[1] } : null; }).filter(Boolean);
}

function protocolVersion() {
  const src = readFileSync(join(REPO, 'packages/protocol/src/config.ts'), 'utf8');
  return Number(/export const PROTOCOL_VERSION = (\d+);/.exec(src)?.[1] ?? 0);
}

async function smoke(app) {
  const data = mkdtempSync(join(tmpdir(), 'idx-nightly-smoke-'));
  const exe = join(app, 'Contents/MacOS', APP_NAME);
  say(`smoke start (hidden, scratch data ${data})`);
  const child = spawn(exe, [], { env: { ...process.env, IDX_DATA_DIR: data, IDX_HIDE_WINDOWS: '1', IDX_NIGHTLY_NO_SEED: '1' }, stdio: 'ignore' });
  let ok = false; let why = 'no host within 90 s';
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (child.exitCode !== null) { why = `exited with ${child.exitCode}`; break; }
    if (existsSync(join(data, 'host.json'))) { ok = true; break; }
  }
  try { child.kill('SIGTERM'); } catch { /* gone */ }
  for (let i = 0; i < 15 && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 1000));
  if (child.exitCode === null) { try { child.kill('SIGKILL'); } catch { /* */ } }
  let tail = '';
  try { tail = readFileSync(join(data, 'logs/main.jsonl'), 'utf8').split('\n').filter((l) => /"error"/.test(l)).slice(-3).join('\n'); } catch { /* */ }
  if (ok) rmSync(data, { recursive: true, force: true });
  return { ok, why: ok ? 'host started' : `${why}${tail ? `; last errors: ${tail}` : ''}; data kept at ${data}` };
}

/**
 * Phone half (PHONE.md): the iPhone Nightly's JavaScript bundle from the same dev sha, served by the Nightly host under
 * /nightly/phone/*. A bundle whose protocol version differs from this desktop build's is recorded as refused, not served.
 * A failed phone bundle never blocks the desktop build.
 */
function phoneBundle(sha, protocol) {
  const hook = join(REPO, 'apps/mobile/scripts/nightly-bundle.mjs');
  if (!existsSync(hook)) return null;
  const out = join(CH, 'phone', sha);
  try { heavy('node', [hook, '--out', out]); } catch (err) { logLine('phone-bundle-failed', { sha: sha.slice(0, 9), why: String(err.message ?? err) }); return null; }
  const b = readJson(join(out, 'bundle-manifest.json'));
  if (!b) { logLine('phone-bundle-failed', { sha: sha.slice(0, 9), why: 'no bundle-manifest.json' }); return null; }
  if (b.protocolVersion !== protocol) {
    logLine('phone-bundle-refused', { sha: sha.slice(0, 9), why: `phone protocol ${b.protocolVersion}, desktop ${protocol}` });
    return { sha, protocolVersion: b.protocolVersion, path: `phone/${sha}/`, builtAt: b.builtAt, refused: `protocol ${b.protocolVersion} is not ${protocol}` };
  }
  return { sha, protocolVersion: b.protocolVersion, path: `phone/${sha}/`, builtAt: b.builtAt };
}

/** The Developer ID Application identity on this Mac (name only; never prints a key), or IDX_NIGHTLY_IDENTITY, or null = ad hoc. */
function signingIdentity() {
  if (process.env.IDX_NIGHTLY_IDENTITY) return process.env.IDX_NIGHTLY_IDENTITY === 'adhoc' ? null : process.env.IDX_NIGHTLY_IDENTITY;
  const p = developerId();
  if (!p) { say('no Developer ID Application identity on this Mac: signing ad hoc (macOS will ask for permissions again after each update)'); return null; }
  return p.name;
}

/** IDX-1714: the identity's SHA-1 hash for codesign (a name is a substring match); null when none or IDX_NIGHTLY_IDENTITY overrides. */
function codesignIdentity(name) {
  if (!name) return null;
  const p = developerId();
  return p && p.name === name ? p.hash : name;
}
function developerId() {
  const r = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
  return pickDeveloperId(r.stdout);
}

function lockHash() { return createHash('sha256').update(readFileSync(join(REPO, 'pnpm-lock.yaml'))).digest('hex'); }

/** IDX-1701: the build to start from (the staged one, else the installed one) when it is intact and its commit is known. */
function quickBase(m) {
  const stagedOk = m?.staged?.sha && existsSync(STAGED);
  const app = stagedOk ? STAGED : (existsSync(INSTALLED) ? INSTALLED : null);
  if (!app) return null;
  const info = readJson(join(app, INFO_IN_APP));
  const sha = stagedOk ? m.staged.sha : m?.sha;
  if (!info?.sha || info.sha !== sha) return null; // the folder is not the build the manifest names
  return { app, sha, info };
}

/**
 * IDX-1701: window-only changes. Rebuild only the renderer, copy the base app (APFS clone), swap in the new window files and re-seal
 * the bundle with the same identity. Returns the build info, or null when it cannot prove the shortcut is safe (the caller then
 * runs the full build). Measured: the swap + re-seal takes about 1.5 s; electron-builder is the ~5 min it replaces.
 */
async function quickBuild(target, m) {
  if (process.env.IDX_NIGHTLY_NO_QUICK === '1' || args.has('--here') || args.has('--force')) return null;
  const base = quickBase(m);
  if (!base) { say('quick path: no intact base build; full build'); return null; }
  let paths;
  try { paths = git('diff', '--name-only', `${base.sha}..${target}`).split('\n').filter(Boolean); } catch { say('quick path: base commit unknown here; full build'); return null; }
  const c = classifyChanges(paths, { tokensMainFiles: tokensMainReach(REPO) });
  if (!c.quick) { say(`quick path: no (${c.why}); full build`); return null; }
  const vb = spawnSync('codesign', ['--verify', '--deep', '--strict', base.app], { encoding: 'utf8' });
  if (vb.status !== 0) { say('quick path: the base build does not verify; full build'); return null; }
  const t0 = Date.now();
  const tmp = join(CH, `quick-${Date.now()}.app`);
  try {
    git('checkout', '-q', '--detach', target);
    const sha = git('rev-parse', 'HEAD');
    const short = sha.slice(0, 9);
    if (!existsSync(join(REPO, 'node_modules')) || readJson(join(CH, 'build-state.json'))?.lockHash !== lockHash()) throw new Error('dependencies are not those of the last full build');
    heavy('pnpm', ['--dir', REPO, '--filter', '@idx/renderer...', '--if-present', 'build']);
    const dist = join(REPO, 'apps/renderer/dist');
    if (!existsSync(join(dist, 'index.html'))) throw new Error('the renderer build produced no index.html');
    moveAway(tmp);
    run('cp', ['-cR', base.app, tmp]);
    const res = join(tmp, 'Contents/Resources/renderer');
    rmSync(res, { recursive: true, force: true });
    cpSync(dist, res, { recursive: true, verbatimSymlinks: true });
    const identity = signingIdentity();
    const prs = prsBetween(m?.sha, sha);
    const builtAt = new Date().toISOString();
    const day = nextBuildOfDay(m, builtAt);
    // IDX-1630: a quick build is a new build of the day too; the version is this checkout's, the commit comparison is unchanged.
    const info = { ...base.info, sha, short, builtAt, buildOfDay: day.n, baseVersion: readJson(join(REPO, 'package.json'))?.version, protocolVersion: protocolVersion(), prs, previous: m?.sha ? { sha: m.sha, builtAt: m.builtAt } : null, quickFrom: base.sha.slice(0, 9) };
    writeFileSync(join(tmp, INFO_IN_APP), `${JSON.stringify(info, null, 2)}\n`);
    // The seal covers the swapped files and the info file, so the bundle is re-sealed (nested code keeps its own signatures).
    run('codesign', ['--force', '--sign', codesignIdentity(identity) ?? '-', ...(identity ? ['--options', 'runtime', '--timestamp'] : []), '--preserve-metadata=entitlements,requirements,flags,runtime', tmp]);
    run('codesign', ['--verify', '--deep', '--strict', tmp]);
    const dr = (app) => designatedRequirement(spawnSync('codesign', ['-d', '-r-', app], { encoding: 'utf8' }));
    if (identity) {
      const [after, before] = [dr(tmp), dr(base.app)];
      if (!after || !before) throw new Error('could not read the designated requirement to compare');
      if (after !== before) throw new Error(`the designated requirement changed after re-signing: ${before} -> ${after}`);
    }
    const s = await smoke(tmp);
    if (!s.ok) throw new Error(`smoke start failed: ${s.why}`);
    say(`smoke ok: ${s.why}`);
    moveAway(STAGED);
    mkdirSync(dirname(STAGED), { recursive: true });
    renameSync(tmp, STAGED);
    writeJson(MANIFEST, { ...(m ?? { schema: 1, previous: null, phone: null }), staged: buildRef({ sha, builtAt: info.builtAt, prs, buildOfDay: info.buildOfDay, baseVersion: info.baseVersion }), buildDay: { date: day.day, n: day.n } });
    logLine('built', { sha: short, prs: prs.map((p) => `#${p.number}`).join(','), how: 'quick', from: base.sha.slice(0, 9), files: paths.length, took: `${Math.round((Date.now() - t0) / 1000)}s` });
    return info;
  } catch (err) {
    try { moveAway(tmp); } catch { /* */ }
    logLine('quick-failed', { why: String(err.message ?? err).replace(/\s+/g, ' ') });
    return null;
  }
}

async function build(target) {
  const tStart = Date.now();
  const state = readJson(join(CH, 'build-state.json')) ?? {};
  if (!args.has('--here')) {
    if (git('status', '--porcelain', '--untracked-files=no') !== '') throw new Error(`the build worktree ${REPO} has local changes; refusing to check out over them`);
    git('checkout', '-q', '--detach', target);
  }
  const sha = git('rev-parse', 'HEAD');
  const short = sha.slice(0, 9);
  const m = readJson(MANIFEST);
  const prs = prsBetween(m?.sha, sha);
  const hash = lockHash();
  if (state.lockHash !== hash || !existsSync(join(REPO, 'node_modules'))) {
    heavy('pnpm', ['--dir', REPO, 'install', '--frozen-lockfile']);
    writeJson(join(CH, 'build-state.json'), { ...state, lockHash: hash });
  }
  heavy('pnpm', ['--dir', REPO, '-r', '--if-present', '--filter', '!@idx/mobile', 'build']);
  const identity = signingIdentity();
  const builtAt = new Date().toISOString();
  const day = nextBuildOfDay(m, builtAt);
  const info = { sha, short, builtAt, buildOfDay: day.n, baseVersion: readJson(join(REPO, 'package.json'))?.version, protocolVersion: protocolVersion(), prs, repo: REPO, previous: m?.sha ? { sha: m.sha, builtAt: m.builtAt, buildOfDay: m.buildOfDay } : null, signing: identity ? `developer-id:${/\(([A-Z0-9]+)\)$/.exec(identity)?.[1] ?? identity}` : `adhoc:${short}` };
  writeFileSync(join(REPO, 'apps/desktop/out/nightly-build.json'), `${JSON.stringify(info, null, 2)}\n`);
  // One stable signing identity for every Nightly (Developer ID, hardened runtime, the stable app's entitlements; not notarized):
  // macOS keeps privacy grants (Full Disk Access, Accessibility, ...) by the app's designated requirement, which is then the same
  // for every build. An ad-hoc signature's requirement is its code hash, so each build would look like a new app (TN3127).
  const sign = identity ? [`-c.mac.identity=${identity}`] : ['-c.mac.identity=null'];
  heavy('pnpm', ['--dir', join(REPO, 'apps/desktop'), 'exec', 'electron-builder', '--mac', 'dir', '--arm64', '--publish', 'never', ...sign, '-c.mac.notarize=false'], { IDX_BUILD_FLAVOR: 'nightly', CSC_IDENTITY_AUTO_DISCOVERY: identity ? 'true' : 'false' });
  spawnSync('bash', [join(REPO, 'scripts/unregister-built-apps.sh'), join(REPO, 'apps/desktop/release')], { stdio: 'ignore' });
  if (!existsSync(BUILT)) throw new Error(`electron-builder did not produce ${BUILT}`);
  if (!existsSync(join(BUILT, INFO_IN_APP))) throw new Error('the build info did not reach the bundle');
  if (!identity) run('codesign', ['--force', '--deep', '--sign', '-', BUILT]);
  run('codesign', ['--verify', '--deep', '--strict', BUILT]);
  const dr = spawnSync('codesign', ['-d', '-r-', BUILT], { encoding: 'utf8' });
  say(`designated requirement: ${(`${dr.stdout}${dr.stderr}`.match(/designated => (.*)/) ?? [])[1] ?? 'none'}`);
  const s = await smoke(BUILT);
  if (!s.ok) { logLine('smoke-failed', { sha: short, why: s.why }); throw new Error(`smoke start failed: ${s.why}`); }
  say(`smoke ok: ${s.why}`);
  const phone = phoneBundle(sha, info.protocolVersion);
  moveAway(STAGED);
  mkdirSync(dirname(STAGED), { recursive: true });
  cpSync(BUILT, STAGED, { recursive: true, verbatimSymlinks: true });
  writeJson(MANIFEST, { ...(m ?? { schema: 1, previous: null, phone: null }), staged: buildRef({ sha, builtAt: info.builtAt, prs, buildOfDay: info.buildOfDay, baseVersion: info.baseVersion }), buildDay: { date: day.day, n: day.n }, ...(phone ? { phone } : {}) });
  logLine('built', { sha: short, prs: prs.map((p) => `#${p.number}`).join(','), how: 'full', took: `${Math.round((Date.now() - tStart) / 1000)}s` });
  return info;
}

async function main() {
  if (args.has('--status')) {
    const m = readJson(MANIFEST);
    console.log(JSON.stringify({ installed: existsSync(INSTALLED) ? INSTALLED : null, manifest: m, usage: usage(m?.staged?.sha) }, null, 2));
    return;
  }
  takeLock();
  try { trimLog(join(CH, 'launchd.log'), LIMITS.launchdLogBytes); } catch (err) { say(`log trim failed: ${String(err.message ?? err)}`); }
  repairAtStart();
  if (args.has('--rollback')) return rollback();
  const m = readJson(MANIFEST);
  if (args.has('--apply')) {
    if (!m?.staged || !existsSync(STAGED)) { say('nothing staged'); return; }
    const b = readJson(join(STAGED, INFO_IN_APP));
    await install({ ...b, short: b.sha.slice(0, 9) }, 'apply');
    return;
  }
  const held = holdFiles().find((f) => existsSync(f));
  if (held && !NOW && !args.has('--here')) { logLine('skipped', { why: `hold file ${held}` }); return; }
  let target = 'HEAD';
  if (!args.has('--here')) {
    try { gitFetch(); noteOnline(); } catch (err) { noteOffline(err); process.exit(1); }
    target = git('rev-parse', 'origin/dev');
    if (m?.sha === target && !args.has('--force')) {
      if (m.staged) say('staged build is older than installed; dropping it');
      if (AUTO) return; // quiet when nothing moved
      logLine('unchanged', { sha: target.slice(0, 9) });
      return;
    }
    // IDX-1363: a build already staged for this tip (refused earlier, or waiting for an idle moment) needs no new build and no
    // 30-min gap: it installs as soon as Nightly is closed or idle.
    const stagedForTip = m?.staged?.sha === target && existsSync(STAGED);
    if (AUTO && !stagedForTip) {
      // ticket 1919: a waiting build that cannot go in is not replaced on every dev move. Closed or idle again, the newest tip is built.
      if (m?.staged && existsSync(STAGED)) {
        const u = usage(m.staged.sha);
        if (waitsForStaged({ now: Date.now(), stagedBuiltAt: m.staged.builtAt, busy: u.busy })) { say(`not building ${target.slice(0, 9)}: ${m.staged.sha.slice(0, 9)} is already waiting (${u.why})`); return; }
      }
      // IDX-1701: no fixed gap. Build when dev has been still for a moment, or when the oldest unbuilt commit has waited too long.
      // ticket 1903: the wait happens in this run (it used to end, and the next look was ten minutes later).
      const baseSha = m?.staged?.sha ?? m?.sha;
      let d;
      for (;;) {
        const tipAt = Number(git('log', '-1', '--format=%ct', target)) * 1000;
        let oldestUnbuiltAt = tipAt;
        try { oldestUnbuiltAt = Number(git('log', '--reverse', '--format=%ct', ...(baseSha ? [`${baseSha}..${target}`] : ['-1', target])).split('\n')[0]) * 1000 || tipAt; } catch { /* base not in this clone: use the tip */ }
        d = decideBuild({ now: Date.now(), tipAt, oldestUnbuiltAt });
        if (d.build) break;
        say(`${d.why}; waiting ${Math.ceil(d.waitMs / 1000)} s`);
        await new Promise((r) => setTimeout(r, d.waitMs + 1000));
        try { gitFetch(); } catch (err) { noteOffline(err); process.exit(1); }
        target = git('rev-parse', 'origin/dev');
      }
      say(`building ${target.slice(0, 9)}: ${d.why}`);
    }
    // IDX-1342 (finding 9): only a dev tip GitHub merged and signed for a trusted account is built and signed here.
    const v = verifyDevRange({ base: m?.sha ?? null, head: target, ...realDeps(REPO) });
    if (!v.ok) { logLine('refused', { sha: target.slice(0, 9), why: v.why.replace(/\s+/g, ' ') }); return; }
    if (v.unavailable) logLine('verify-skipped', { sha: target.slice(0, 9), why: v.why.replace(/\s+/g, ' ') });
  }
  let info;
  if (m?.staged?.sha === (args.has('--here') ? git('rev-parse', 'HEAD') : target) && existsSync(STAGED) && !args.has('--force')) {
    info = readJson(join(STAGED, INFO_IN_APP));
    info.short = info.sha.slice(0, 9);
    say(`already built and staged: ${info.short}`);
  } else {
    info = (await quickBuild(target, m)) ?? await build(target);
  }
  const first = !existsSync(INSTALLED);
  const u = await usageFor(info.sha);
  if (first || NOW || !u.busy) {
    const safe = !first && !NOW && m?.staged?.sha === info.sha;
    if (safe) logLine('staged-apply', { sha: info.short, why: `staged update applied at the next safe moment: ${u.why}` });
    await install(info, first ? 'first' : NOW ? 'now' : safe ? 'staged-safe-moment' : 'idle');
    return;
  }
  // A build that was already staged is not logged again on every scheduled run; only the first staging and changes of tip are.
  if (AUTO && m?.staged?.sha === info.sha) { say(`staged ${info.short} still waits: ${u.why}`); return; }
  logLine('staged', { sha: info.short, why: u.why, prs: info.prs.map((p) => `#${p.number}`).join(',') });
}

main().catch((err) => { try { logLine('failed', { why: String(err.message ?? err).replace(/\s+/g, ' ') }); } catch { /* */ } process.exit(1); });
