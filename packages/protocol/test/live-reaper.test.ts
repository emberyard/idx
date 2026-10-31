// IDX-435: a live run reaps the scratch app it launched even when the harness throws, kills only exact pids / groups it owns,
// and fails loudly when anything carrying its marker outlives it. Fake child + fake process table; one real throw-before-close run.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REAPER = join(new URL('../../../', import.meta.url).pathname, 'scripts/live/reaper.mjs');
// Same as live-ports: FORCE_COLOR makes console.log(pid) an ANSI-coloured number, so the parent reads NaN. CI is uncoloured.
const childEnv = () => {
  const env = { ...process.env };
  delete env.FORCE_COLOR;
  env.NO_COLOR = '1';
  return env;
};
const { createGuard, parsePs, MARKER_ENV, TAG_ENV, taggedRows, sweepTag, watchHarness } = (await import(/* @vite-ignore */ REAPER)) as {
  createGuard: (d: Record<string, unknown>) => any; parsePs: (t: string) => { pid: number; pgid: number; command: string }[]; MARKER_ENV: string; TAG_ENV: string;
  taggedRows: (rows: Row[], tag: string, self?: number[]) => Row[]; sweepTag: (tag: string, d: Record<string, unknown>) => Row[]; watchHarness: (pid: number, runId: string, d: Record<string, unknown>) => number[];
};
type Row = { pid: number; pgid: number; command: string };

class FakeChild extends EventEmitter {
  exitCode: number | null = null; signalCode: string | null = null;
  constructor(public pid: number) { super(); }
}
const setup = (table: { pid: number; pgid: number; command: string }[] = []) => {
  const sent: [number, string][] = [];
  const guard = createGuard({ runId: 'r1', dirs: ['/scratch/run1'], rows: () => table, kill: (p: number, s: string) => { sent.push([p, s]); }, selfPid: 100, selfPgid: 100 });
  return { guard, sent, table };
};

describe('live reaper', () => {
  it('parses ps rows', () => {
    expect(parsePs('  12  12 /app/IDX Dev . A=b\n 7 1 sh -c x\n\n')).toEqual([{ pid: 12, pgid: 12, command: '/app/IDX Dev . A=b' }, { pid: 7, pgid: 1, command: 'sh -c x' }]);
  });
  it('reaps a tracked child by its group and pid, and only a live one by pid', () => {
    const { guard, sent } = setup();
    guard.track(new FakeChild(500));
    const dead = new FakeChild(600); dead.exitCode = 0; guard.track(dead);
    expect(guard.reapAll()).toEqual([-500, 500, -600]);
    expect(sent).toEqual([[-500, 'SIGKILL'], [500, 'SIGKILL'], [-600, 'SIGKILL']]);
  });
  it('never signals pid 1, the harness itself or its group', () => {
    const { guard, sent } = setup();
    for (const pid of [1, 0, 100, 100]) guard.track(new FakeChild(pid));
    guard.reapAll();
    expect(sent).toEqual([]);
  });
  it('a kill that fails (already gone) is not an error', () => {
    const guard = createGuard({ runId: 'r', rows: () => [], kill: () => { throw Object.assign(new Error('x'), { code: 'ESRCH' }); }, selfPid: 100, selfPgid: 100 });
    guard.track(new FakeChild(500));
    expect(guard.reapAll()).toEqual([]);
  });
  it('final check reports and kills only rows with this run\'s marker or scratch dir', () => {
    const { guard, sent } = setup([
      { pid: 900, pgid: 900, command: `/x/IDX Dev . ${MARKER_ENV}=r1 HOME=/h` },
      { pid: 901, pgid: 900, command: 'host --data /scratch/run1/data' },
      { pid: 902, pgid: 902, command: `/x/IDX Dev . ${MARKER_ENV}=r2` }, // another run: untouched
      { pid: 903, pgid: 903, command: '/Applications/IDX.app/IDX' }, // the real app: untouched
      { pid: 904, pgid: 900, command: `crashpad_handler ${MARKER_ENV}=r1` },
      { pid: 905, pgid: 905, command: `gone <defunct> ${MARKER_ENV}=r1` },
      { pid: 100, pgid: 100, command: `harness ${MARKER_ENV}=r1` }, // itself
    ]);
    const left = guard.finalCheck({ graceMs: 0 });
    expect(left.map((r: { pid: number }) => r.pid)).toEqual([900, 901]);
    expect(sent.map(([p]) => p).sort()).toEqual([-900, -900, -900, 900, 901, 904]);
    expect(sent.every(([, s]) => s === 'SIGKILL')).toBe(true);
    expect(sent.some(([p]) => [902, 903, 905, 100, -902, -903].includes(p))).toBe(false);
  });
  it('final check passes when nothing carries the marker', () => {
    expect(setup([{ pid: 903, pgid: 903, command: '/Applications/IDX.app/IDX' }]).guard.finalCheck({ graceMs: 0 })).toEqual([]);
  });
  it('waits a grace period for stragglers to leave on their own', () => {
    let calls = 0; const sleeps: number[] = [];
    const guard = createGuard({ runId: 'r1', rows: () => (++calls < 3 ? [{ pid: 9, pgid: 9, command: `x ${MARKER_ENV}=r1` }] : []), kill: () => {}, selfPid: 1, selfPgid: 1, sleepMs: (ms: number) => sleeps.push(ms) });
    expect(guard.finalCheck({ graceMs: 3000 })).toEqual([]);
    expect(sleeps).toEqual([250, 250]);
  });

  it('a harness that throws before close() still leaves no app behind, and exits 1', () => {
    const script = `
      import { spawn } from 'node:child_process';
      import { runGuard, MARKER_ENV } from ${JSON.stringify(REAPER)};
      const guard = runGuard('/nonexistent-scratch');
      const app = guard.track(spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore', env: { ...process.env, [MARKER_ENV]: guard.runId } }));
      process.stdout.write(String(app.pid) + '\\n');
      throw new Error('harness blew up before close()');
    `;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: childEnv() });
    const pid = Number(r.stdout.trim());
    expect(pid).toBeGreaterThan(1);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('harness blew up');
    // a killed process whose parent is gone may linger as a zombie until init reaps it: that is dead
    const alive = (() => { try { process.kill(pid, 0); } catch { return false; } try { return !/^\d+ \(.*\) [ZX]/.test(readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return true; } })();
    if (alive) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
    expect(alive).toBe(false);
  });
  it('IDX-567: close() and dropAfterCrash() leave the app group alone (the host outlives its app and the next launch adopts it); only harness exit reaps it', () => {
    const lib = readFileSync(join(new URL('../../../', import.meta.url).pathname, 'scripts/live/lib.mjs'), 'utf8');
    const body = lib.slice(lib.indexOf('const close = async'), lib.indexOf('return { app, main, t0'));
    expect(body).not.toMatch(/guard\.reap(All)?\(/);
  });
  it('IDX-567: an exited app whose group still holds an adopted host is reaped by group at harness exit', () => {
    const { guard, sent } = setup();
    const app = new FakeChild(700); app.exitCode = 0; guard.track(app);
    guard.reapAll();
    expect(sent).toEqual([[-700, 'SIGKILL']]);
  });
});

describe('IDX-591: the process listing shows the run marker', () => {
  it('a live child that carries the marker in its environment is found by the listing (the macOS -axeww -o form did not show it)', async () => {
    const { psRows } = (await import(/* @vite-ignore */ REAPER)) as { psRows: () => { pid: number; command: string }[] };
    const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},20000)'], { env: { ...process.env, IDX_LIVE_RUN: 'ps-args-test-591' }, stdio: 'ignore' });
    try {
      await new Promise((r) => setTimeout(r, 300));
      const row = psRows().find((r) => r.pid === child.pid);
      expect(row?.command).toContain('IDX_LIVE_RUN=ps-args-test-591');
    } finally { child.kill('SIGKILL'); }
  });
});

describe('IDX-491: tag sweep and watchdog', () => {
  const T = TAG_ENV;
  const table: Row[] = [
    { pid: 800, pgid: 800, command: `/x/Electron . ${T}=lock-1-9 HOME=/h` },
    { pid: 801, pgid: 800, command: `host main.js ${T}=lock-1-9` },
    { pid: 802, pgid: 802, command: `/x/Electron . ${T}=lock-1-99 HOME=/h` }, // a longer tag that starts the same: another run
    { pid: 803, pgid: 803, command: '/Applications/Real.app/Real' }, // the real app and the runners: no tag
    { pid: 804, pgid: 804, command: `ps -axww -E ${T}=lock-1-9` },
    { pid: 805, pgid: 805, command: `gone <defunct> ${T}=lock-1-9` },
    { pid: 100, pgid: 100, command: `sweeper ${T}=lock-1-9` },
  ];
  it('matches the whole tag only, never itself, a zombie or the process listing', () => {
    expect(taggedRows(table, 'lock-1-9', [100]).map((r) => r.pid)).toEqual([800, 801]);
    expect(taggedRows(table, '', [100])).toEqual([]);
  });
  it('sweep kills survivors by exact pid only (no group, no name), returns them, and passes when none', () => {
    const sent: [number, string][] = [];
    const left = sweepTag('lock-1-9', { rows: () => table, kill: (p: number, s: string) => sent.push([p, s]), selfPids: [100], graceMs: 0 });
    expect(left.map((r) => r.pid)).toEqual([800, 801]);
    expect(sent).toEqual([[800, 'SIGKILL'], [801, 'SIGKILL']]);
    const none: [number, string][] = [];
    expect(sweepTag('nobody-0-0', { rows: () => table, kill: (p: number, s: string) => none.push([p, s]), selfPids: [100], graceMs: 0 })).toEqual([]);
    expect(none).toEqual([]);
  });
  it('sweep waits for stragglers to leave by themselves and does not report a crashpad handler', () => {
    let n = 0;
    const rows = () => (++n < 3 ? [{ pid: 9, pgid: 9, command: `x ${T}=t-1-1` }] : [{ pid: 10, pgid: 10, command: `crashpad_handler ${T}=t-1-1` }]);
    expect(sweepTag('t-1-1', { rows, kill: () => {}, sleepMs: () => {}, graceMs: 3000 })).toEqual([]);
  });
  it('the watchdog does nothing while the harness lives and kills only the dead run\'s marked pids (never a group) once it is gone', () => {
    let aliveFor = 3; const sent: [number, string][] = [];
    const rows = () => [
      { pid: 900, pgid: 50, command: `Electron ${MARKER_ENV}=runA` }, { pid: 901, pgid: 50, command: `host ${MARKER_ENV}=runA` },
      { pid: 902, pgid: 50, command: `Electron ${MARKER_ENV}=runB` }, { pid: 903, pgid: 50, command: 'Real app' },
    ];
    const killed = watchHarness(77, 'runA', { alive: () => aliveFor-- > 0, rows, kill: (p: number, s: string) => sent.push([p, s]), sleepMs: () => {}, selfPids: [] });
    expect(aliveFor).toBeLessThan(0);
    expect(new Set(killed)).toEqual(new Set([900, 901]));
    expect(sent.every(([p, sig]) => p > 0 && sig === 'SIGKILL')).toBe(true);
    expect(sent.some(([p]) => [902, 903].includes(p))).toBe(false);
  });
  it('the watchdog gives up after its cap when the harness never dies', () => {
    let t = 0;
    expect(watchHarness(77, 'r', { alive: () => true, rows: () => [], kill: () => {}, sleepMs: () => { t += 1000; }, now: () => t, capMs: 5000 })).toEqual([]);
  });
  it('a harness killed with SIGKILL (no handlers run) still leaves nothing: the watchdog reaps its marked app', async () => {
    const script = `
      import { spawn } from 'node:child_process';
      import { runGuard, MARKER_ENV } from ${JSON.stringify(REAPER)};
      const guard = runGuard('/nonexistent-scratch-491');
      const app = guard.track(spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore', env: { ...process.env, [MARKER_ENV]: guard.runId } }), { detached: false });
      process.stdout.write(String(app.pid) + '\\n');
      setTimeout(() => {}, 120000);
    `;
    const harness = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'], env: childEnv() });
    const appPid = await new Promise<number>((r) => harness.stdout.once('data', (b) => r(Number(String(b).trim()))));
    const isAlive = () => { try { process.kill(appPid, 0); } catch { return false; } return true; };
    try {
      expect(isAlive()).toBe(true);
      harness.kill('SIGKILL');
      for (let i = 0; i < 100 && isAlive(); i++) await new Promise((r) => setTimeout(r, 100));
      expect(isAlive()).toBe(false);
    } finally { try { process.kill(appPid, 'SIGKILL'); } catch { /* gone */ } }
  }, 20000);
});
