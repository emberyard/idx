import { afterEach, describe, expect, it, vi } from 'vitest';
import { freshOrphanState, orphanStep, startOrphanWatch, type OrphanWatchDeps } from '../src/lifecycle/orphan-watch.js';

/** IDX-1334: what a host does once its desktop is gone; the rule is written out in orphan-watch.ts. */
const S = 1000; const H = 3_600_000;
type D = Parameters<typeof orphanStep>[0];
const gone = (over: Partial<D> = {}): D => ({
  ppid: () => 1, startPpid: 500, fullClients: () => 0, busy: () => [], oldDesktopKnocked: () => false,
  lockPid: () => 42, alive: () => true, selfPid: 42, graceMs: 20 * S, capMs: 6 * H, capNoteMs: H, ...over,
});
/** Steps every 2 s from `from` to `to`; returns the first stop (time and reason) and every note. */
function run(d: D, to: number, s = freshOrphanState(), from = 0): { stopAt: number | null; why: string | null; notes: string[] } {
  const notes: string[] = [];
  for (let t = from; t <= to; t += 2 * S) {
    const r = orphanStep(d, s, t);
    if (r.note) notes.push(r.note);
    if (r.stop) return { stopAt: t, why: r.stop, notes };
  }
  return { stopAt: null, why: null, notes };
}
afterEach(() => { vi.useRealTimers(); });

describe('IDX-1334 orphan host rule', () => {
  it('with its desktop alive it never stops, busy or not', () => {
    expect(run(gone({ ppid: () => 500 }), 2 * H).stopAt).toBeNull();
  });
  it('an adopted host (a relaunched desktop connected with the full token) never stops', () => {
    expect(run(gone({ fullClients: () => 1 }), 2 * H).stopAt).toBeNull();
  });
  it('idle with no desktop: stops 20 s after the desktop went', () => {
    const r = run(gone(), H);
    expect(r.stopAt).toBe(20 * S);
    expect(r.why).toMatch(/no work has run for 20 s/);
  });
  it.each([
    ['a chat turn running (workers and try lanes are chats)', '1 chat turn(s) running'],
    ['an approval waiting', '1 approval(s) or question(s) waiting'],
    ['a scheduled run open', '1 scheduled run(s) open'],
    ['a phone connection', '1 phone connection(s)'],
  ])('%s keeps it running; it stops 20 s after that ends', (_name, what) => {
    let busy = [what];
    const d = gone({ busy: () => busy });
    const s = freshOrphanState();
    expect(run(d, 10 * 60 * S, s).stopAt).toBeNull();
    busy = [];
    const r = run(d, 20 * 60 * S, s, 10 * 60 * S + 2 * S);
    expect(r.stopAt).toBe(10 * 60 * S + 2 * S + 20 * S);
  });
  it('it waits for the LAST piece of work: a turn ending while an approval still waits does not start the 20 s', () => {
    let busy = ['turn', 'approval'];
    const d = gone({ busy: () => busy });
    const s = freshOrphanState();
    run(d, 60 * S, s);
    busy = ['approval'];
    expect(run(d, 5 * 60 * S, s, 62 * S).stopAt).toBeNull();
    busy = [];
    expect(run(d, 10 * 60 * S, s, 5 * 60 * S + 2 * S).stopAt).toBe(5 * 60 * S + 2 * S + 20 * S);
  });
  it('work still running past 6 h is never killed; the log gets one line per hour', () => {
    const r = run(gone({ busy: () => ['1 chat turn(s) running'] }), 9 * H);
    expect(r.stopAt).toBeNull();
    expect(r.notes).toHaveLength(4); // 6 h, 7 h, 8 h, 9 h
    expect(r.notes[0]).toMatch(/running without a window for 6 h: 1 chat turn\(s\) running/);
  });
  it('host.json naming another LIVE process stops it at once, even with work running and a desktop', () => {
    expect(run(gone({ ppid: () => 500, busy: () => ['turn'], lockPid: () => 77 }), 10 * S)).toMatchObject({ stopAt: 0, why: expect.stringMatching(/pid 77/) });
  });
  it('host.json naming a dead process, or missing, does not stop it', () => {
    expect(run(gone({ ppid: () => 500, lockPid: () => 77, alive: () => false }), H).stopAt).toBeNull();
    expect(run(gone({ ppid: () => 500, lockPid: () => null }), H).stopAt).toBeNull();
  });
  it('an older desktop knocking stops it at once when the desktop is gone, even with work running', () => {
    expect(run(gone({ busy: () => ['turn'], oldDesktopKnocked: () => true }), 10 * S)).toMatchObject({ stopAt: 0, why: expect.stringMatching(/older version/) });
    expect(run(gone({ ppid: () => 500, oldDesktopKnocked: () => true }), H).stopAt).toBeNull(); // its own desktop is there: not an orphan
  });
  it('the watch calls stop once, then stops polling', async () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    let t = 0;
    const deps: OrphanWatchDeps = { ...gone(), intervalMs: 2 * S, now: () => t, log: () => {}, stop };
    startOrphanWatch(deps);
    for (let i = 0; i < 40; i++) { t += 2 * S; await vi.advanceTimersByTimeAsync(2 * S); }
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
