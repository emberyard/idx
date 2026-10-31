// IDX-546: live suites run side by side, so no harness may carry a fixed debug port, and the slot lock must really run N at once.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
const LIVE = join(ROOT, 'scripts/live');
// Vitest (and a local terminal) sets FORCE_COLOR. A child that console.log's a number then prints ANSI, and Number() is NaN.
// CI has no color, so the same line is plain digits there. Machine-readable children write one raw line and drop FORCE_COLOR.
const childEnv = (extra: Record<string, string>) => {
  const env = { ...process.env, ...extra };
  delete env.FORCE_COLOR;
  env.NO_COLOR = '1';
  return env;
};
const runNode = (script: string, extra: Record<string, string>) => execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: childEnv(extra), encoding: 'utf8' });
const files = readdirSync(LIVE).filter((f) => /\.(mjs|cjs|sh)$/.test(f));

/** A fixed port: a number literal (4 or 5 digits) next to a port-like name, or a literal passed to a debug / listen flag. */
const FIXED = [
  /\b(cdp|inspector|renderer|port|PORT\w*|BASE)\s*[:=]\s*(Number\([^)]*\?\?\s*)?\d{4,5}\b/,
  /--(remote-debugging-port|inspect)=\d/,
  /\blisten\(\s*\d{4,5}\b/,
  /IDX_LIVE_PORT(_OFFSET)?\b/,
];

describe('live harness: no fixed debug ports (use livePorts from lib.mjs)', () => {
  for (const f of files) {
    it(f, () => {
      const lines = readFileSync(join(LIVE, f), 'utf8').split('\n');
      const bad = lines.map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => !/^\s*(\/\/|\*)/.test(l) && FIXED.some((re) => re.test(l)));
      expect(bad.map(({ n, l }) => `${f}:${n}: ${l.trim().slice(0, 120)}`), 'use `await livePorts([...])` from ./lib.mjs').toEqual([]);
    });
  }
  it('every harness that launches the app takes its ports from livePorts', () => {
    const launchers = files.filter((f) => f.endsWith('.mjs') && f !== 'lib.mjs' && /\blaunch\(/.test(readFileSync(join(LIVE, f), 'utf8')));
    expect(launchers.length).toBeGreaterThan(40);
    expect(launchers.filter((f) => !/await livePorts\(/.test(readFileSync(join(LIVE, f), 'utf8')))).toEqual([]);
  });
});

describe('livePorts', () => {
  it('hands out distinct, bindable ports and releases its claims when the process exits', () => {
    const claims = mkdtempSync(join(tmpdir(), 'idx-ports-'));
    const script = `import { livePorts } from ${JSON.stringify(join(LIVE, 'lib.mjs'))}; const a = await livePorts(['cdp','inspector','renderer']); const b = await livePorts(['cdp']); process.stdout.write(JSON.stringify({ ...a, again: b.cdp }) + '\\n');`;
    const out = JSON.parse(runNode(script, { IDX_LIVE_PORT_CLAIMS_DIR: claims }));
    const ports = [out.cdp, out.inspector, out.renderer, out.again];
    expect(new Set(ports).size).toBe(4);
    for (const p of ports) expect(p).toBeGreaterThanOrEqual(20000);
    expect(readdirSync(claims)).toEqual([]); // released at exit
    rmSync(claims, { recursive: true, force: true });
  });
  it('skips a port that is taken', async () => {
    const claims = mkdtempSync(join(tmpdir(), 'idx-ports-'));
    // IDX-690: port 0 gave an ephemeral port, and the OS hands the next ephemeral ports to other processes' listen(0), so
    // port + 1 was often already taken on a busy Mac. Take a pair below the ephemeral ranges (macOS 49152+, Linux 32768+)
    // and check that port + 1 is free before asking.
    const listen = (s: ReturnType<typeof createServer>, p: number) => new Promise<boolean>((r) => { s.once('error', () => r(false)); s.listen(p, '127.0.0.1', () => r(true)); });
    const taken = createServer();
    let port = 0;
    for (let tries = 0; tries < 50 && port === 0; tries++) {
      const p = 20000 + Math.floor(Math.random() * 12000);
      if (!(await listen(taken, p))) continue;
      const next = createServer();
      const nextFree = await listen(next, p + 1);
      if (nextFree) { await new Promise((r) => next.close(r)); port = p; } else { await new Promise((r) => taken.close(r)); }
    }
    expect(port).not.toBe(0);
    const script = `import { livePorts } from ${JSON.stringify(join(LIVE, 'lib.mjs'))}; process.stdout.write(String((await livePorts(['cdp'], { min: ${port}, max: ${port + 1} })).cdp) + '\\n');`;
    const got = Number(runNode(script, { IDX_LIVE_PORT_CLAIMS_DIR: claims }));
    taken.close();
    expect(got).toBe(port + 1);
    rmSync(claims, { recursive: true, force: true });
  });
});

describe('livePorts claim race (IDX-491)', () => {
  it('a claim dir whose owner file is not written yet is skipped, not a crash', () => {
    const claims = mkdtempSync(join(tmpdir(), 'idx-ports-'));
    mkdirSync(join(claims, '24000')); // another run between mkdir and writing its owner
    const script = `import { livePorts } from ${JSON.stringify(join(LIVE, 'lib.mjs'))}; process.stdout.write(String((await livePorts(['cdp'], { min: 24000, max: 24001 })).cdp) + '\\n');`;
    const got = Number(runNode(script, { IDX_LIVE_PORT_CLAIMS_DIR: claims }));
    expect(got).toBe(24001);
    rmSync(claims, { recursive: true, force: true });
  });
});

describe('live-lock.sh slots', () => {
  // IDX-690: no wall-clock thresholds and no "start the next one 150 ms later" ordering. Each job is started only once the
  // previous one is queued (its stderr says so), and every command logs its own start/end to one file, so order and
  // overlap are read from what happened, not from how fast a busy Mac forks bash.
  type Job = { queued: Promise<void>; running: Promise<void>; done: Promise<{ err: string }> };
  const run = (state: string, env: Record<string, string>, args: string[]): Job => {
    const p = spawn('bash', [join(LIVE, 'live-lock.sh'), ...args], { env: { ...process.env, IDX_LIVE_STATE_DIR: state, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    let onQueued!: () => void; let onRunning!: () => void;
    const queued = new Promise<void>((r) => { onQueued = r; });
    const running = new Promise<void>((r) => { onRunning = r; });
    p.stderr.on('data', (b) => { err += b; if (/ queued \(/.test(err)) onQueued(); if (/ running in slot /.test(err)) onRunning(); });
    const done = new Promise<{ err: string }>((resolve) => { p.on('close', () => { onQueued(); onRunning(); resolve({ err }); }); });
    return { queued, running, done };
  };
  /** A command that logs `start <name>` / `end <name>` around `body` (shell). */
  const logged = (log: string, name: string, body: string) => ['bash', '-c', `echo "start ${name}" >> "${log}"; ${body}; echo "end ${name}" >> "${log}"`];
  /** Shell: wait (capped at 20 s) until `file` exists. */
  const until = (file: string) => `for i in $(seq 1 400); do [ -e "${file}" ] && break; sleep 0.05; done`;
  const events = (log: string) => readFileSync(log, 'utf8').trim().split('\n');
  /** Most commands running at the same time, from the log. */
  const peak = (ev: string[]) => { let n = 0, max = 0; for (const e of ev) { n += e.startsWith('start ') ? 1 : -1; max = Math.max(max, n); } return max; };

  it('runs at most SLOTS at once, in arrival order, and frees every slot', async () => {
    const state = mkdtempSync(join(tmpdir(), 'idx-slots-'));
    const log = join(state, 'log');
    const jobs: Job[] = [];
    // t1 and t2 each hold their slot until the other has started too (a lock that ran them one at a time would leave them at
    // the 20 s cap, and the peak would be 1). t3 and t4 must wait for one of those slots.
    const mark = (n: number) => join(state, `started-t${n}`);
    const body = (i: number) => (i === 1 || i === 2 ? `touch "${mark(i)}"; ${until(mark(3 - i))}` : 'true');
    for (let i = 1; i <= 4; i++) {
      const j = run(state, { IDX_LIVE_SLOTS: '2' }, [`t${i}`, ...logged(log, `t${i}`, body(i))]);
      jobs.push(j);
      await j.queued; // arrival order is the order started
    }
    const done = await Promise.all(jobs.map((j) => j.done));
    const ev = events(log);
    expect(peak(ev)).toBe(2); // two at once, never three
    expect(ev.filter((e) => e.startsWith('start ')).map((e) => e.slice(6))).toEqual(['t1', 't2', 't3', 't4']); // FIFO
    expect(ev.indexOf('start t3')).toBeGreaterThan(Math.min(ev.indexOf('end t1'), ev.indexOf('end t2'))); // t3 waited for a slot
    const slot = (r: { err: string }) => Number(/running in slot (\d+)\//.exec(r.err)?.[1]);
    expect([slot(done[0]!), slot(done[1]!)].sort()).toEqual([1, 2]);
    expect(readdirSync(state).filter((f) => f.startsWith('slot-') || f.startsWith('res-'))).toEqual([]);
    rmSync(state, { recursive: true, force: true });
  }, 30000);

  it('an exclusive resource runs one at a time while other suites are not held up', async () => {
    const state = mkdtempSync(join(tmpdir(), 'idx-slots-'));
    const log = join(state, 'log');
    const freeStarted = join(state, 'free-started');
    // x1 holds the screen until the free suite has started: if the free one were held up by x1, x1 would sit at its cap.
    const a = run(state, { IDX_LIVE_SLOTS: '4' }, ['--exclusive=screen', 'x1', ...logged(log, 'x1', until(freeStarted))]);
    await a.running;
    const b = run(state, { IDX_LIVE_SLOTS: '4' }, ['--exclusive=screen', 'x2', ...logged(log, 'x2', 'true')]);
    await b.queued;
    const c = run(state, { IDX_LIVE_SLOTS: '4' }, ['free', ...logged(log, 'free', `touch "${freeStarted}"`)]);
    const [, rb] = await Promise.all([a.done, b.done, c.done]);
    const ev = events(log);
    expect(ev.indexOf('start free')).toBeLessThan(ev.indexOf('end x1')); // not held up by the screen
    expect(ev.indexOf('start x2')).toBeGreaterThan(ev.indexOf('end x1')); // one screen user at a time
    expect(rb.err).toMatch(/exclusive resource screen/);
    expect(existsSync(join(state, 'res-screen'))).toBe(false);
    rmSync(state, { recursive: true, force: true });
  }, 30000);

  it('LIVE_PRIORITY=release jumps ahead of normal waiters, FIFO inside a class', async () => {
    const state = mkdtempSync(join(tmpdir(), 'idx-slots-'));
    const log = join(state, 'log');
    const release = join(state, 'release-holder');
    const env = { IDX_LIVE_SLOTS: '1' };
    const holder = run(state, env, ['holder', ...logged(log, 'holder', until(release))]);
    await holder.running;
    const jobs: Job[] = [];
    for (const [label, extra] of [['n1', {}], ['n2', {}], ['r1', { LIVE_PRIORITY: 'release' }], ['r2', { LIVE_PRIORITY: 'release' }]] as const) {
      const j = run(state, { ...env, ...extra }, [label, ...logged(log, label, 'true')]);
      jobs.push(j);
      await j.queued;
    }
    writeFileSync(release, ''); // everyone is in the queue: let the holder finish
    await Promise.all([holder.done, ...jobs.map((j) => j.done)]);
    expect(events(log).filter((e) => e.startsWith('start ')).map((e) => e.slice(6))).toEqual(['holder', 'r1', 'r2', 'n1', 'n2']);
    rmSync(state, { recursive: true, force: true });
  }, 30000);

  it('a slot whose owner died is freed', async () => {
    const state = mkdtempSync(join(tmpdir(), 'idx-slots-'));
    const fake = join(state, 'slot-1');
    execFileSync('mkdir', ['-p', fake]);
    execFileSync('bash', ['-c', `echo "999999 ghost 00:00:00" > ${fake}/owner`]);
    const r = await run(state, { IDX_LIVE_SLOTS: '1' }, ['after-ghost', 'true']).done;
    expect(r.err).toMatch(/running in slot 1\/1/);
    rmSync(state, { recursive: true, force: true });
  }, 20000);
});
