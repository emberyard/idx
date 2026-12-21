// IDX-1363: the Restart path end to end, with stand-in processes and bundles in a temp folder. Real `ps`, real signals to
// stand-ins only (never an osascript quit, never the owner's app), real renames.
//   node --test scripts/nightly/apply.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as fsAll from 'node:fs';
const require_fs = () => fsAll;
import { keepAliveCode } from '../live/fake-lifeline.mjs';
import { applyStaged, bundleSwap, manifestAfterCrash, repairHalfSwap, WHY } from './apply.mjs';
import { classifyAppProcesses } from './process-match.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = 'IDX Nightly';
// realpath only keeps the paths in assertions short; matching itself uses file identity (U-4).
const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'IDX-1363-')));
// Stand-ins must not inherit the test runner's NODE_TEST_CONTEXT (a child with it reports to the runner and exits).
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const started = [];
after(() => { for (const c of started) try { c.kill('SIGKILL'); } catch { /* gone */ } rmSync(ROOT, { recursive: true, force: true }); });

/** A bundle at <dir>/IDX Nightly.app whose main binary is a copy of node (cloned, no extra disk on APFS) and a version mark. */
function makeBundle(path, version) {
  mkdirSync(join(path, 'Contents/MacOS'), { recursive: true });
  copyFileSync(process.execPath, join(path, 'Contents/MacOS', APP), constants.COPYFILE_FICLONE);
  writeFileSync(join(path, 'Contents/version'), version);
}
const binOf = (bundle) => join(bundle, 'Contents/MacOS', APP);
/**
 * The app's main process: the binary with no script (`-e` code), quitting `quitMs` after SIGTERM, or never (`quitMs: null`).
 * Resolves once its SIGTERM handler is installed (the first start of a fresh binary copy can take a while on macOS).
 */
let readyN = 0;
async function startMain(bundle, quitMs, { ignoreFirst = 0, exe = binOf(bundle) } = {}) {
  const ready = join(ROOT, `ready-${readyN++}`);
  // ignoreFirst: the first N quit requests are declined (a question the owner answers "Cancel" to).
  const onTerm = quitMs === null ? '()=>{}' : `()=>{if(n++<${ignoreFirst})return;setTimeout(()=>process.exit(0),${quitMs})}`;
  const code = keepAliveCode(`let n=0;process.on("SIGTERM",${onTerm});require("fs").writeFileSync(${JSON.stringify(ready)},"");`); // ticket 1377: ends with this test run
  const c = spawn(exe, ['-e', code], { stdio: 'ignore', env: ENV });
  started.push(c);
  for (let i = 0; i < 200 && !existsSync(ready); i++) await sleep(50);
  return c;
}
/** A host-like child run through the same binary as Node with a script (stays up after the main process quits). */
function startHost(bundle, dir) {
  const js = join(dir, 'host-main.js');
  writeFileSync(js, keepAliveCode());
  const c = spawn(binOf(bundle), [js], { stdio: 'ignore', env: ENV });
  started.push(c);
  return c;
}
function listApp(installed, selfPid = process.pid) {
  const ps = (col) => spawnSync('ps', ['-axo', `pid=,${col}=`], { encoding: 'utf8' }).stdout;
  return classifyAppProcesses({ comm: ps('comm'), args: ps('args'), binary: binOf(installed), selfPid });
}
/** U-8: kill(pid, 0) also succeeds on an unreaped zombie. A child we started is gone when its exit event fired. */
const exited = (c, ms = 5000) => (c.exitCode !== null || c.signalCode !== null ? Promise.resolve(true) : new Promise((r) => { const t = setTimeout(() => r(false), ms); c.once('exit', () => { clearTimeout(t); r(true); }); }));
const running = (c) => c.exitCode === null && c.signalCode === null;

function lab(name) {
  const dir = join(ROOT, name);
  const installed = join(dir, 'Applications', `${APP}.app`);
  const staged = join(dir, 'cache/staged', `${APP}.app`);
  const previous = join(dir, 'cache/previous', `${APP}.app`);
  makeBundle(installed, 'old');
  makeBundle(staged, 'new');
  mkdirSync(dirname(previous), { recursive: true });
  return { dir, installed, staged, previous };
}

function deps(L, o) {
  const lines = []; const results = [];
  let main = o.main;
  let retry = false;
  const moveAway = (p) => rmSync(p, { recursive: true, force: true });
  const swap = bundleSwap({ installed: L.installed, staged: L.staged, previous: L.previous, scratch: join(L.dir, 'cache'), moveAway, failAt: o.failAt });
  const quits = [];
  return {
    lines, results, quits, get main() { return main; }, askAgain: () => { retry = true; },
    d: {
      sha: 'abc123def',
      listApp: () => listApp(L.installed),
      requestQuit: () => {
        quits.push(Date.now());
        if (o.quitFails) return { ok: false, detail: 'status=1 execution error: Not authorised to send Apple events (-1743)' };
        try { main.kill('SIGTERM'); } catch { /* gone */ }
        return { ok: true };
      },
      retryRequested: () => { const r = retry; retry = false; return r; },
      sleep, now: () => Date.now(),
      swap: () => { o.beforeSwap?.(); swap.swap(); },
      restore: () => { if (o.restoreFails) throw new Error(`EACCES: permission denied, rename '${L.installed}'`); swap.restore(); },
      repair: () => (o.repairWorks ? repairHalfSwap({ installed: L.installed, staged: L.staged, previous: L.previous, scratch: join(L.dir, 'cache'), moveAway }) : []),
      surface: o.surface ?? true,
      open: () => { void startMain(L.installed, 200).then((c) => { main = c; }); },
      log: (action, fields) => lines.push({ action, ...fields }),
      result: (r) => results.push(r),
      reopen: true,
      limits: { quitCapMs: 3000, pollMs: 50, lateWatchMs: 0, latePollMs: 50, reopenCapMs: 3000, ...o.limits },
    },
  };
}
const version = (b) => readFileSync(join(b, 'Contents/version'), 'utf8');
const mainVersion = (L) => { const p = listApp(L.installed).filter((x) => x.kind === 'app'); return p.length ? version(L.installed) : null; };

describe('U-2: a crash between renames is repaired at the next start', () => {
  const steps = ['hold', 'place', 'drop-previous', 'keep-previous'];
  for (const crashAt of steps) {
    it(`crash after ${crashAt}: the app exists, the folders match a manifest, no leftover remains`, () => {
      const L = lab(`crash-${crashAt}`);
      makeBundle(L.previous, 'older');
      const cache = join(L.dir, 'cache');
      const m = { sha: 'old', staged: { sha: 'new' }, previous: { sha: 'older' } };
      const sw = bundleSwap({ installed: L.installed, staged: L.staged, previous: L.previous, scratch: cache, moveAway: (p) => rmSync(p, { recursive: true, force: true }), crashAt });
      assert.throws(() => sw.swap(), /simulated crash/);
      const done = repairHalfSwap({ installed: L.installed, staged: L.staged, previous: L.previous, scratch: cache, moveAway: (p) => rmSync(p, { recursive: true, force: true }) });
      assert.ok(existsSync(L.installed), 'the app is in Applications');
      assert.deepEqual(readdirSync(cache).filter((n) => n.startsWith('swap-')), [], 'no leftover');
      if (crashAt === 'keep-previous') {
        // The swap finished; only the manifest write was lost.
        assert.deepEqual(done, []);
        assert.equal(version(L.installed), 'new');
        assert.equal(version(L.previous), 'old');
        const fixed = manifestAfterCrash(m, { sha: 'new', builtAt: 't' });
        assert.equal(fixed.sha, 'new');
        assert.equal(fixed.previous.sha, 'old', '--rollback goes to the build that was running, not one two updates back');
        assert.equal(fixed.staged, null);
      } else {
        assert.equal(version(L.installed), 'old', `repair: ${done.join('; ')}`);
        assert.equal(version(L.staged), 'new', 'the staged build waits for the next apply');
        assert.equal(manifestAfterCrash(m, { sha: 'old' }), null, 'the manifest already matches');
      }
    });
  }
  it('a rollback leftover is undone, and a stray leftover next to a whole app is removed', () => {
    const L = lab('rb');
    makeBundle(L.previous, 'older');
    const cache = join(L.dir, 'cache');
    // rollback died after moving the current build aside and the previous one in
    const { renameSync } = require_fs();
    renameSync(L.installed, join(cache, 'swap-rb-100.app'));
    renameSync(L.previous, L.installed);
    const done = repairHalfSwap({ installed: L.installed, staged: L.staged, previous: L.previous, scratch: cache, moveAway: (p) => rmSync(p, { recursive: true, force: true }) });
    assert.match(done[0], /half rollback/);
    assert.equal(version(L.installed), 'old');
    assert.equal(version(L.previous), 'older', '--rollback still goes to the build it named');
    makeBundle(join(cache, 'swap-old-5.app'), 'stray');
    assert.match(repairHalfSwap({ installed: L.installed, staged: L.staged, previous: L.previous, scratch: cache, moveAway: (p) => rmSync(p, { recursive: true, force: true }) })[0], /removed stray/);
    assert.equal(version(L.installed), 'old');
  });
});

describe('Restart to update (stand-in app tree)', () => {
  it('the updater launched through the app binary does not count itself (real ps)', async () => {
    const L = lab('self');
    const probe = join(L.dir, 'repo/scripts/nightly/update.mjs');
    mkdirSync(dirname(probe), { recursive: true });
    cpSync(join(HERE, 'process-match.mjs'), join(dirname(probe), 'process-match.mjs'));
    writeFileSync(probe, `import { spawnSync } from 'node:child_process';
import { classifyAppProcesses } from './process-match.mjs';
const ps = (col) => spawnSync('ps', ['-axo', \`pid=,\${col}=\`], { encoding: 'utf8' }).stdout;
console.log(JSON.stringify({ self: process.pid, procs: classifyAppProcesses({ comm: ps('comm'), args: ps('args'), binary: process.argv[2], selfPid: process.pid }) }));`);
    const host = startHost(L.installed, L.dir);
    await sleep(300);
    const r = spawnSync(binOf(L.installed), [probe, binOf(L.installed)], { encoding: 'utf8', env: { ...ENV, ELECTRON_RUN_AS_NODE: '1' } });
    const { self, procs } = JSON.parse(r.stdout);
    const kinds = Object.fromEntries(procs.map((p) => [p.pid, p.kind]));
    assert.equal(kinds[self], 'self', 'the updater sees its own process and marks it self');
    assert.equal(kinds[host.pid], 'node-script');
    assert.deepEqual(procs.filter((p) => p.kind === 'app'), [], 'with the main process closed nothing counts as open');
  });

  it('a slow quit within the cap applies, and the new build is open at the end', async () => {
    const L = lab('slow');
    const x = deps(L, { main: await startMain(L.installed, 1200) });
    startHost(L.installed, L.dir);
    await sleep(300);
    const old = x.main; const oldPid = old.pid;
    const r = await applyStaged(x.d);
    assert.equal(r.ok, true);
    assert.equal(await exited(old), true, 'the old main process is gone');
    assert.equal(version(L.installed), 'new');
    assert.equal(version(L.previous), 'old');
    assert.equal(mainVersion(L), 'new', 'the new build is running');
    assert.notEqual(r.reopenedPid, oldPid);
    assert.ok(listApp(L.installed).some((p) => p.pid === r.reopenedPid && p.kind === 'app'), 'the reopened pid is the running new build');
    const seen = x.lines.find((l) => l.action === 'apply-quit-seen');
    assert.ok(Number.parseInt(seen.after, 10) >= 1100, `quit seen after ${seen.after}`);
    assert.deepEqual(x.lines.map((l) => l.action), ['apply-requested', 'apply-quit-seen', 'apply-swapped', 'apply-reopened']);
    assert.match(x.lines[0].ignored, /node-script/, 'the host was seen and ignored');
    assert.deepEqual(x.results.at(-1), { ok: true });
  });

  it('IDX-1859: a live main process whose `ps args` line is missing still counts as open: quit first, swap after, reopen', async () => {
    const L = lab('noargs');
    const x = deps(L, { main: await startMain(L.installed, 300) });
    const mainPid = x.main.pid;
    // The safe-moment path (no owner ask): reopen only when the app was seen open. `ps comm` lists the app, `ps args` loses its line.
    x.d.reopen = false;
    x.d.listApp = () => {
      const ps = (col) => spawnSync('ps', ['-axo', `pid=,${col}=`], { encoding: 'utf8' }).stdout;
      const args = ps('args').split('\n').filter((l) => !new RegExp(`^\\s*${mainPid}\\s`).test(l)).join('\n');
      return classifyAppProcesses({ comm: ps('comm'), args, binary: binOf(L.installed), selfPid: process.pid });
    };
    const r = await applyStaged(x.d);
    assert.equal(r.ok, true);
    assert.deepEqual(x.lines.map((l) => l.action), ['apply-requested', 'apply-quit-seen', 'apply-swapped', 'apply-reopened']);
    assert.equal(x.quits.length, 1, 'the app was asked to quit before anything moved');
    assert.equal(version(L.installed), 'new');
  });

  it('a quit that never happens: nothing moves, the old app is still running, the reason is surfaced', async () => {
    const L = lab('never');
    const x = deps(L, { main: await startMain(L.installed, null), limits: { quitCapMs: 800 } });
    await sleep(300);
    const pid = x.main.pid;
    const r = await applyStaged(x.d);
    assert.equal(r.ok, false);
    assert.equal(running(x.main), true, 'the old app is still running');
    assert.equal(mainVersion(L), 'old');
    assert.equal(version(L.staged), 'new', 'the staged build is kept for the next safe moment');
    assert.equal(existsSync(L.previous), false, 'nothing was moved');
    assert.equal(x.results[0].why, WHY.didNotQuit(1));
    assert.ok(x.lines.some((l) => l.action === 'apply-refused' && l.still === String(pid)));
  });

  it('a quit that comes after the cap (the owner answered a question) applies then and reopens the new build', async () => {
    const L = lab('late');
    const x = deps(L, { main: await startMain(L.installed, 1500), limits: { quitCapMs: 400, lateWatchMs: 5000 } });
    await sleep(300);
    const r = await applyStaged(x.d);
    assert.equal(r.ok, true);
    assert.equal(r.how, 'after-quit');
    assert.equal(mainVersion(L), 'new');
    assert.deepEqual(x.results.map((y) => y.ok), [false, true], 'the banner first shows the reason, then the success');
  });

  for (const failAt of ['hold', 'place', 'keep-previous']) {
    it(`a failure mid-swap (after ${failAt}) puts the previous build back and reopens it`, async () => {
      const L = lab(`fail-${failAt}`);
      const x = deps(L, { main: await startMain(L.installed, 100), failAt });
      await sleep(300);
      const r = await applyStaged(x.d);
      assert.equal(r.ok, false);
      assert.equal(version(L.installed), 'old');
      assert.equal(version(L.staged), 'new', 'the staged build is back in place for a retry');
      assert.equal(mainVersion(L), 'old', 'the previous build is open again');
      assert.ok(x.lines.some((l) => l.action === 'apply-restored'));
      assert.ok(x.lines.some((l) => l.action === 'apply-reopened' && l.build === 'previous'));
      assert.equal(x.results.at(-1).why, WHY.swapFailed);
      assert.doesNotMatch(x.results.at(-1).why, /\/|injected|Error/, 'U-12: plain words only; the raw error is in the log');
      assert.ok(x.lines.some((l) => l.action === 'apply-failed' && /injected failure/.test(l.error)));
    });
  }

  it('U-1: Try again during the late watch asks Nightly to close again, and the update then applies', async () => {
    const L = lab('retry');
    const x = deps(L, { main: await startMain(L.installed, 100, { ignoreFirst: 1 }), limits: { quitCapMs: 400, lateWatchMs: 8000 } });
    const old = x.main;
    setTimeout(() => x.askAgain(), 1200); // the owner clicks Try again after the banner showed the reason
    const r = await applyStaged(x.d);
    assert.equal(r.ok, true);
    assert.equal(r.how, 'after-quit');
    assert.equal(x.quits.length, 2, 'asked once, then again on Try again');
    assert.ok(x.lines.some((l) => l.action === 'apply-retry'));
    assert.equal(await exited(old), true);
    assert.equal(mainVersion(L), 'new');
  });

  it('U-3/U-12: swap and restore both fail: the reason says so truthfully, never "put back", and names no path', async () => {
    const L = lab('double');
    const x = deps(L, { main: await startMain(L.installed, 100), failAt: 'place', restoreFails: true });
    const r = await applyStaged(x.d);
    assert.equal(r.ok, false);
    assert.equal(x.results.at(-1).why, WHY.restoreFailed);
    assert.doesNotMatch(WHY.restoreFailed, /put back\./);
    assert.doesNotMatch(x.results.at(-1).why, /\/Users|\/private|EACCES/);
    assert.ok(x.lines.some((l) => l.action === 'apply-restore-failed' && /EACCES/.test(l.error)), 'the raw error is in the log');
  });

  it('U-3: when restore fails but the start-up repair works, the old build is back and the reason is true', async () => {
    const L = lab('double-repair');
    const x = deps(L, { main: await startMain(L.installed, 100), failAt: 'hold', restoreFails: true, repairWorks: true });
    const r = await applyStaged(x.d);
    assert.equal(r.ok, false);
    assert.equal(version(L.installed), 'old');
    assert.equal(x.results.at(-1).why, WHY.swapFailed);
    assert.equal(mainVersion(L), 'old');
  });

  it('U-5: a quit request macOS refuses gets its own reason, and the log keeps the detail', async () => {
    const L = lab('quitfail');
    const x = deps(L, { main: await startMain(L.installed, null), quitFails: true, limits: { quitCapMs: 300 } });
    const r = await applyStaged(x.d);
    assert.equal(r.ok, false);
    assert.equal(x.results[0].why, WHY.quitRequestFailed);
    assert.ok(x.lines.some((l) => l.action === 'apply-quit-request-failed' && /-1743/.test(l.detail)));
    assert.equal(running(x.main), true);
  });

  it('U-5: the scheduled idle path writes no banner result the owner never asked for', async () => {
    const L = lab('idle');
    const x = deps(L, { main: await startMain(L.installed, null), surface: false, limits: { quitCapMs: 300 } });
    await applyStaged(x.d);
    assert.deepEqual(x.results, []);
    assert.ok(x.lines.some((l) => l.action === 'apply-refused'), 'the log still has it');
  });

  it('U-9: Nightly opened again just before the swap: nothing moves', async () => {
    const L = lab('cameback');
    const x = deps(L, { main: await startMain(L.installed, 100) });
    // The owner opens Nightly again the moment it closed (between "quit seen" and the first rename).
    x.d.log = ((log) => (action, fields) => {
      log(action, fields);
      if (action === 'apply-quit-seen') started.push(spawn(binOf(L.installed), ['-e', keepAliveCode()], { stdio: 'ignore', env: ENV }));
    })(x.d.log);
    const r = await applyStaged(x.d);
    assert.equal(r.ok, false);
    assert.equal(r.how, 'aborted');
    assert.equal(version(L.installed), 'old');
    assert.equal(version(L.staged), 'new');
    assert.equal(existsSync(L.previous), false, 'nothing was moved');
    assert.equal(x.results.at(-1).why, WHY.cameBack);
    assert.ok(x.lines.some((l) => l.action === 'apply-aborted'));
  });

  it('U-4: a main process launched through a symlinked folder or an other-case path counts as open (real ps)', async () => {
    const L = lab('paths');
    const link = join(L.dir, 'linked');
    symlinkSync(dirname(L.installed), link);
    const viaLink = await startMain(L.installed, 100, { exe: join(link, `${APP}.app`, 'Contents/MacOS', APP) });
    const upper = binOf(L.installed).replace('/Applications/', '/APPLICATIONS/');
    const viaCase = await startMain(L.installed, 100, { exe: upper });
    const apps = listApp(L.installed).filter((p) => p.kind === 'app').map((p) => p.pid);
    assert.ok(apps.includes(viaLink.pid), 'symlinked launch path');
    assert.ok(apps.includes(viaCase.pid), 'other-case launch path');
    const other = join(L.dir, 'copy', `${APP}.app`);
    makeBundle(other, 'copy');
    const elsewhere = await startMain(other, 100);
    assert.ok(!listApp(L.installed).some((p) => p.pid === elsewhere.pid), 'another copy of the app does not count');
  });

  it('with the app already closed, Restart from the app still ends with the new build open', async () => {
    const L = lab('closed');
    const x = deps(L, { main: null });
    const r = await applyStaged(x.d);
    assert.equal(r.ok, true);
    assert.equal(r.how, 'closed');
    assert.equal(mainVersion(L), 'new');
  });
});
