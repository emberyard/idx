// IDX-1363: the Restart path end to end, with stand-in processes and bundles in a temp folder. Real `ps`, real signals to
// stand-ins only (never an osascript quit, never the owner's app), real renames.
//   node --test scripts/nightly/apply.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyStaged, bundleSwap, WHY } from './apply.mjs';
import { classifyAppProcesses } from './process-match.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = 'IDX Nightly';
// realpath: ps reports /private/var/..., the temp dir is /var/...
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
async function startMain(bundle, quitMs) {
  const ready = join(ROOT, `ready-${readyN++}`);
  const onTerm = quitMs === null ? '()=>{}' : `()=>setTimeout(()=>process.exit(0),${quitMs})`;
  const code = `process.on("SIGTERM",${onTerm});require("fs").writeFileSync(${JSON.stringify(ready)},"");setInterval(()=>{},1e9)`;
  const c = spawn(binOf(bundle), ['-e', code], { stdio: 'ignore', env: ENV });
  started.push(c);
  for (let i = 0; i < 200 && !existsSync(ready); i++) await sleep(50);
  return c;
}
/** A host-like child run through the same binary as Node with a script (stays up after the main process quits). */
function startHost(bundle, dir) {
  const js = join(dir, 'host-main.js');
  writeFileSync(js, 'setInterval(()=>{},1e9)');
  const c = spawn(binOf(bundle), [js], { stdio: 'ignore', env: ENV });
  started.push(c);
  return c;
}
function listApp(installed, selfPid = process.pid) {
  const ps = (col) => spawnSync('ps', ['-axo', `pid=,${col}=`], { encoding: 'utf8' }).stdout;
  return classifyAppProcesses({ comm: ps('comm'), args: ps('args'), binary: binOf(installed), selfPid });
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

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
  const swap = bundleSwap({ installed: L.installed, staged: L.staged, previous: L.previous, scratch: join(L.dir, 'cache'), moveAway: (p) => rmSync(p, { recursive: true, force: true }), failAt: o.failAt });
  return {
    lines, results, get main() { return main; },
    d: {
      sha: 'abc123def',
      listApp: () => listApp(L.installed),
      requestQuit: () => { try { main.kill('SIGTERM'); } catch { /* gone */ } },
      sleep, now: () => Date.now(),
      swap: () => swap.swap(), restore: () => swap.restore(),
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
    const oldPid = x.main.pid;
    const r = await applyStaged(x.d);
    assert.equal(r.ok, true);
    assert.equal(alive(oldPid), false);
    assert.equal(version(L.installed), 'new');
    assert.equal(version(L.previous), 'old');
    assert.equal(mainVersion(L), 'new', 'the new build is running');
    assert.notEqual(r.reopenedPid, oldPid);
    assert.equal(alive(r.reopenedPid), true, 'the reopened pid is the running new build');
    const seen = x.lines.find((l) => l.action === 'apply-quit-seen');
    assert.ok(Number.parseInt(seen.after, 10) >= 1100, `quit seen after ${seen.after}`);
    assert.deepEqual(x.lines.map((l) => l.action), ['apply-requested', 'apply-quit-seen', 'apply-swapped', 'apply-reopened']);
    assert.match(x.lines[0].ignored, /node-script/, 'the host was seen and ignored');
    assert.deepEqual(x.results.at(-1), { ok: true });
  });

  it('a quit that never happens: nothing moves, the old app is still running, the reason is surfaced', async () => {
    const L = lab('never');
    const x = deps(L, { main: await startMain(L.installed, null), limits: { quitCapMs: 800 } });
    await sleep(300);
    const pid = x.main.pid;
    const r = await applyStaged(x.d);
    assert.equal(r.ok, false);
    assert.equal(alive(pid), true, 'the old app is still running');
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
      assert.match(x.results.at(-1).why, /previous build was put back/);
    });
  }

  it('with the app already closed, Restart from the app still ends with the new build open', async () => {
    const L = lab('closed');
    const x = deps(L, { main: null });
    const r = await applyStaged(x.d);
    assert.equal(r.ok, true);
    assert.equal(r.how, 'closed');
    assert.equal(mainVersion(L), 'new');
  });
});
