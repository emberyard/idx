import { describe, expect, it } from 'vitest';
import { FINISH_NOTICE } from '@idx/protocol/config';
import type { SessionStatus } from '@idx/protocol/schemas';
import { FinishNotices, finishBody } from '../src/attention/finish-notices.js';

/** One chat, a fake clock and the notices it got. */
function world(reply: string | null = 'Done the thing. More detail here.') {
  const w = { t: 0, status: 'idle' as SessionStatus, result: 'none' as 'unread' | 'seen' | 'none', used: false, helpers: false, jobs: false, sent: [] as string[] };
  const make = (): FinishNotices => new FinishNotices({
    now: () => w.t,
    look: () => ({ status: w.status, projectId: 'p1', result: w.result }),
    usedMacSince: () => w.used,
    holding: () => ({ helpers: w.helpers, jobs: w.jobs }),
    reply: () => reply,
    send: (n) => w.sent.push(n.body),
    setInterval: () => 1,
    clearInterval: () => undefined,
  });
  let f = make();
  const run = (ms: number): void => { for (let at = 0; at < ms; at += FINISH_NOTICE.tickMs) { w.t += FINISH_NOTICE.tickMs; f.tick(); } };
  const status = (s: SessionStatus): void => {
    w.status = s;
    if (s === 'done') { w.result = 'unread'; w.used = false; }
    f.observe('session.event', { sessionId: 's1', event: { type: 'status', status: s } });
  };
  const turn = (ms = 3000): void => { status('working'); run(ms); status('done'); };
  return {
    w, run, turn, status,
    send: () => f.owe('s1'),
    open: () => { if (w.result !== 'none') w.result = 'seen'; w.used = true; },
    restart: () => { f = make(); w.status = 'idle'; w.helpers = false; w.jobs = false; },
    get f() { return f; },
  };
}
const QUIET = FINISH_NOTICE.settleMs + 2 * FINISH_NOTICE.tickMs;

describe('IDX-1883 one notice per message the person sent', () => {
  it('14 turns the chat started by itself give no notice', () => {
    const c = world();
    for (let i = 0; i < 14; i++) { c.turn(); c.run(QUIET); }
    expect(c.w.sent).toEqual([]);
  });

  it('one message, five turns while a job runs: one notice, after the last', () => {
    const c = world();
    c.send();
    c.w.jobs = true;
    for (let i = 0; i < 5; i++) { c.turn(); c.run(QUIET); }
    expect(c.w.sent).toEqual([]);
    c.w.jobs = false;
    c.run(QUIET);
    expect(c.w.sent).toEqual(['Done the thing.']);
    for (let i = 0; i < 3; i++) { c.turn(); c.run(QUIET); }
    expect(c.w.sent).toHaveLength(1);
  });

  it('waits out the settle time: a hand-back a few seconds later is not a second notice', () => {
    const c = world();
    c.send();
    c.turn();
    c.run(FINISH_NOTICE.settleMs - 2 * FINISH_NOTICE.tickMs);
    c.turn();
    expect(c.w.sent).toEqual([]);
    c.run(QUIET);
    expect(c.w.sent).toHaveLength(1);
  });

  it('nothing is paid before the turn has started, however long the CLI takes', () => {
    const c = world();
    c.w.status = 'done';
    c.w.result = 'unread'; c.w.used = false;
    c.send();
    c.run(60_000);
    expect(c.w.sent).toEqual([]);
    c.turn();
    c.run(QUIET);
    expect(c.w.sent).toHaveLength(1);
  });

  it('a permission keeps it owed; the finish after the answer is told once', () => {
    const c = world();
    c.send();
    c.status('working');
    c.status('needs_you');
    c.run(5 * 60_000);
    expect(c.w.sent).toEqual([]);
    c.turn();
    c.run(QUIET);
    expect(c.w.sent).toHaveLength(1);
  });

  it('a failed turn says nothing, and the debt is paid when the work is carried on (ticket 1921)', () => {
    const c = world();
    c.send();
    c.status('working');
    c.status('error');
    c.run(QUIET);
    expect(c.w.sent).toEqual([]);
    c.turn();
    c.run(QUIET);
    expect(c.w.sent).toEqual(['Done the thing.']);
  });

  it('seen before it was told or stopped: nothing', () => {
    for (const end of [(c: ReturnType<typeof world>) => c.open(), (c: ReturnType<typeof world>) => c.f.forget('s1')]) {
      const c = world();
      c.send();
      c.turn();
      end(c);
      c.run(QUIET);
      expect(c.w.sent).toEqual([]);
      expect(c.f.pending).toBe(0);
    }
  });

  it('a focused window with nobody at it is not read: told. Judged (Good): nothing', () => {
    for (const [result, told] of [['seen', 1], ['none', 0]] as const) {
      const c = world();
      c.send();
      c.turn();
      c.w.result = result;
      c.run(QUIET);
      expect(c.w.sent).toHaveLength(told);
    }
  });

  it('a job that never ends holds it only up to the cap; a helper has its own, longer cap', () => {
    for (const [what, cap] of [['jobs', FINISH_NOTICE.maxJobHoldMs], ['helpers', FINISH_NOTICE.maxHelperHoldMs]] as const) {
      const c = world();
      c.send();
      c.w[what] = true;
      c.turn();
      c.run(cap - 10_000);
      expect(c.w.sent).toEqual([]);
      c.run(10_000 + QUIET);
      expect(c.w.sent).toHaveLength(1);
    }
  });

  it('a restart drops what was owed: no burst at start-up', () => {
    const c = world();
    c.send();
    c.turn();
    c.restart();
    c.run(60_000);
    c.turn();
    c.run(QUIET);
    expect(c.w.sent).toEqual([]);
  });

  it('the body is the first sentence of the reply, capped, else Finished', () => {
    expect(finishBody('## Result\n\nThe **build** passes now. Next I looked at the docs.')).toBe('The build passes now.');
    expect(finishBody(null)).toBe(FINISH_NOTICE.fallbackBody);
    expect(finishBody('```\ncode only\n```')).toBe(FINISH_NOTICE.fallbackBody);
    expect(finishBody(`${'word '.repeat(80)}end.`).length).toBeLessThanOrEqual(FINISH_NOTICE.bodyMax);
  });

  it('seeded random order of events: never more notices than messages, never a missing one once all is quiet', () => {
    let quietChecks = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      let x = seed * 2654435761 % 2147483647 || 1;
      const rnd = (n: number): number => { x = (x * 48271) % 2147483647; return x % n; };
      const c = world();
      let messages = 0;
      // What the last message is still owed: none, or one that a turn has (not yet) answered.
      let expect1: { turned: boolean; seen: boolean; before: number } | null = null;
      const trace: string[] = [];
      let jobs = 0;
      const endJob = (): void => {
        jobs--; c.w.jobs = jobs > 0;
        c.w.result = 'unread'; c.w.used = false; // a finished job raises the unread mark
        if (expect1) expect1.seen = false;
      };
      for (let step = 0; step < 60; step++) {
        const e = ['send', 'start', 'end', 'jobStart', 'jobEnd', 'open', 'wait', 'restart'][rnd(step % 17 === 16 ? 8 : 7)]!;
        trace.push(e);
        const busy = c.w.status === 'working';
        if (e === 'send') { messages++; c.send(); expect1 = { turned: busy, seen: false, before: c.w.sent.length }; }
        else if (e === 'start' && !busy) { c.status('working'); if (expect1) { expect1.turned = true; expect1.seen = false; } }
        else if (e === 'end' && busy) c.status('done');
        else if (e === 'jobStart') { jobs++; c.w.jobs = true; }
        else if (e === 'jobEnd' && jobs > 0) endJob();
        // Seen with nothing left running: they have what they asked for. With a job still running they are told when it ends.
        else if (e === 'open') { c.open(); if (expect1?.turned && !busy) { if (jobs === 0) expect1 = null; else expect1.seen = true; } }
        else if (e === 'wait') c.run((1 + rnd(30)) * FINISH_NOTICE.tickMs);
        else if (e === 'restart') { c.restart(); jobs = 0; expect1 = null; }
        expect(c.w.sent.length, `seed ${seed}: ${trace.join(' ')}`).toBeLessThanOrEqual(messages);
      }
      if (c.w.status === 'working') c.status('done');
      while (jobs > 0) endJob();
      c.run(QUIET);
      expect(c.w.sent.length, `seed ${seed}`).toBeLessThanOrEqual(messages);
      if (expect1?.turned && !expect1.seen) {
        quietChecks++;
        expect(c.w.sent.length - expect1.before, `seed ${seed}: ${trace.join(' ')}`).toBe(1);
      }
    }
    expect(quietChecks).toBeGreaterThan(500);
  });
});
