// The one live-suite runner shared by select-suites.mjs --run and batch-affected.mjs.
// Slot count, the load wait-then-abort rule, and the live-lock.sh queue live here once.
// A suite that declares an exclusive resource (EXCLUSIVE_MAP, or --exclusive=) is started
// through that same live-lock.sh, which keeps the resource to itself.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { RUN_AS, META, registeredSuiteNames } from './suite-map.mjs';
import { slotCount, runBounded } from './slots.mjs';
import { maxLoad, waitForLoad, LOAD_ABORT } from './load-guard.mjs';
import { firstFailingLine } from './live-retry.mjs';

export function lowPriorityArgv() {
  return existsSync('/usr/bin/taskpolicy') ? ['/usr/bin/taskpolicy', '-b'] : ['nice', '-n', '10'];
}

export function readSlotsConf(root) {
  const path = join(root, 'scripts/live/live-slots.conf');
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

/** live:* names in package.json that the suite map does not list as a suite. META is known and not listed here. */
export function unregisteredLiveScripts(scripts, registered = registeredSuiteNames()) {
  const out = [];
  for (const key of Object.keys(scripts ?? {})) {
    if (!key.startsWith('live:')) continue;
    const name = key.slice(5);
    if (META.includes(name)) continue;
    if (!registered.has(name)) out.push(name);
  }
  return out;
}

export function logUnregistered(names, log = console.error) {
  for (const name of names) log(`unregistered live:${name}`);
}

/**
 * Spawn one suite behind live-lock.sh. The lock applies EXCLUSIVE_MAP / --exclusive=
 * and the slot queue. Returns { rc, sec, line }: `line` is the first FAIL line the suite printed (IDX-1189), or ''.
 */
export function spawnLockedSuite(name, cwd, opts = {}) {
  const script = (opts.runAs ?? RUN_AS)[name] ?? name;
  const prefix = opts.prefix ?? lowPriorityArgv();
  const env = opts.env ?? process.env;
  return new Promise((resolve) => {
    const t0 = Date.now();
    let captured = '';
    const p = spawn('bash', [join(cwd, 'scripts/live/live-lock.sh'), name, ...prefix, 'pnpm', '--dir', cwd, `live:${script}`], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const tag = (stream, to) => {
      let buf = '';
      stream.on('data', (b) => {
        buf += b;
        captured += b;
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const l of lines) to.write(`[${name}] ${l}\n`);
      });
      stream.on('end', () => { if (buf) to.write(`[${name}] ${buf}\n`); });
    };
    tag(p.stdout, process.stdout);
    tag(p.stderr, process.stderr);
    p.on('close', (rc) => resolve({ rc: rc ?? 1, sec: Math.round((Date.now() - t0) / 1000), line: firstFailingLine(captured) }));
  });
}

/** Shared load gate. Once it aborts, later allow() calls refuse without launching. */
export function createLoadGate(opts = {}) {
  let loadAbort = null;
  const unstarted = [];
  const env = opts.env ?? process.env;
  const max = opts.max ?? maxLoad(env);
  const load = opts.load ?? (() => loadavg()[0]);
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const log = opts.log ?? console.error;
  const label = opts.label ?? 'live';
  return {
    unstarted,
    aborted: () => loadAbort,
    async allow(name) {
      if (loadAbort) { unstarted.push(name); return false; }
      try {
        await waitForLoad({
          max,
          load,
          sleep,
          now,
          onWait: (load1) => log(`[${label}] load ${Number(load1).toFixed(2)} > ${max}; waiting to start live:${name}`),
        });
      } catch (err) {
        if (err?.code === LOAD_ABORT) { loadAbort = err; unstarted.push(name); return false; }
        throw err;
      }
      if (loadAbort) { unstarted.push(name); return false; }
      return true;
    },
  };
}

/**
 * Run `suites` with at most the slot limit in flight (1 when serial).
 * `runSuite(name, root)` resolves to an exit code. When omitted, each suite goes through live-lock.sh.
 * Names the suite map does not register are skipped and printed as unregistered.
 */
export async function runSuitePool(suites, opts = {}) {
  const root = opts.root;
  const registered = opts.registered ?? registeredSuiteNames();
  const skipped = [];
  const runnable = [];
  for (const name of suites) {
    if (!registered.has(name)) skipped.push(name);
    else runnable.push(name);
  }
  if (skipped.length) logUnregistered(skipped, opts.log ?? console.error);
  const conf = opts.confText ?? (root ? readSlotsConf(root) : '');
  const slots = opts.serial ? 1 : (opts.slots ?? slotCount(opts.env ?? process.env, conf));
  const gate = opts.gate ?? createLoadGate(opts);
  const log = opts.log ?? console.error;
  const label = opts.label ?? 'live';
  log(`[${label}] running ${runnable.length} suite(s) with at most ${slots} at once`);
  const runOne = opts.runSuite
    ? async (name) => ({ rc: await opts.runSuite(name, root), sec: 0 })
    : (name) => spawnLockedSuite(name, root, opts);
  const results = [];
  const ran = await runBounded(runnable, slots, async (name) => {
    const ok = await gate.allow(name);
    if (!ok) return null;
    const row = await runOne(name);
    const done = { s: name, suite: name, rc: row.rc, sec: row.sec ?? 0, line: row.line ?? '' };
    results.push(done);
    opts.onDone?.(done, { finished: results.length, total: runnable.length });
    return done;
  });
  return {
    results: ran.filter(Boolean),
    skipped,
    slots,
    loadAbort: gate.aborted(),
    unstarted: gate.unstarted,
  };
}
