import { describe, expect, it } from 'vitest';
import { TIME_LEDGER } from '@idx/protocol/config-time-ledger';
import { SpanMachine, type OpenSpan } from '../src/time/span-machine.js';

const MIN = 60_000;
const LIMIT = TIME_LEDGER.idleLimitMs;

/** A machine whose writer keeps every span in memory, closed or open. */
function make() {
  const spans = new Map<string, OpenSpan & { end: number | null; endCause: string | null }>();
  let n = 0;
  const m = new SpanMachine({
    newId: () => `s${++n}`,
    chat: (id) => (id.startsWith('shell') ? undefined : { projectId: `p-${id}`, cli: 'claude', ticketKey: id === 'c1' ? 'IDX-732' : null, basis: id === 'term' ? 'output' : 'exact' }),
    windowProject: () => 'p-front',
    write: {
      open: (s) => { spans.set(s.id, { ...s, end: null, endCause: null }); },
      close: (id, end, endCause) => { const s = spans.get(id)!; s.end = end; s.endCause = endCause; },
    },
  });
  const of = (kind: string) => [...spans.values()].filter((s) => s.kind === kind);
  const active = (at: number, idleMs = 0) => m.presenceReport({ idleMs, locked: false, asleep: false, appFocused: true, at });
  return { m, spans, of, active };
}

describe('SpanMachine (IDX-732)', () => {
  it('focus = a window in front AND input within the idle limit; it ends at the last input when idle, never at the tick', () => {
    const { m, of, active } = make();
    active(0);
    m.focusReport('w1', true, 'c1', 0);
    expect(of('focus')).toHaveLength(1);
    expect(of('focus')[0]).toMatchObject({ start: 0, sessionId: 'c1', projectId: 'p-c1', ticketKey: 'IDX-732', windowId: 'w1', end: null });
    // 5 min later the presence says the last input was 4 min ago (idle over the 3 min limit): focus ends AT the last input (1 min).
    active(5 * MIN, 4 * MIN);
    const f = of('focus')[0]!;
    expect(f.end).toBe(1 * MIN);
    const idle = of('gap').find((g) => g.cause === 'idle')!;
    expect(idle).toMatchObject({ start: 1 * MIN, end: null });
    // input again at 9 min (reported at 9:10, idle 10 s): the idle gap ends at the input, a new focus starts there.
    active(9 * MIN + 10_000, 10_000);
    expect(idle.end).toBe(9 * MIN);
    expect(of('focus')[1]).toMatchObject({ start: 9 * MIN, end: null });
  });

  it('no focus without a fresh presence; a stale presence is an "IDX closed" gap', () => {
    const { m, of, active } = make();
    m.focusReport('w1', true, 'c1', 0);
    expect(of('focus')).toHaveLength(0); // no presence yet = unknown: nothing counted, no gap invented
    expect(of('gap')).toHaveLength(0);
    active(1000);
    expect(of('focus')).toHaveLength(1);
    m.tick(1000 + TIME_LEDGER.presenceStaleMs + 1);
    expect(of('focus')[0]!.end).toBe(1000);
    expect(of('gap')[0]).toMatchObject({ cause: 'closed', start: 1000 });
  });

  it('lock and sleep end focus and open their own gap; sleep also ends agent spans and wake starts them again', () => {
    const { m, of, active } = make();
    active(0);
    m.focusReport('w1', true, 'c1', 0);
    m.statusChange('c2', 'working', 0);
    m.presenceReport({ idleMs: 0, locked: true, asleep: false, at: 2 * MIN });
    expect(of('focus')[0]!.end).toBe(2 * MIN);
    expect(of('gap')[0]).toMatchObject({ cause: 'locked', start: 2 * MIN });
    expect(of('agent')[0]!.end).toBeNull(); // a locked screen does not stop an agent
    m.presenceReport({ idleMs: 0, locked: true, asleep: true, at: 3 * MIN });
    expect(of('agent')[0]).toMatchObject({ end: 3 * MIN, endCause: 'asleep' });
    expect(of('gap')[0]!.end).toBe(3 * MIN);
    expect(of('gap')[1]).toMatchObject({ cause: 'asleep', start: 3 * MIN });
    m.presenceReport({ idleMs: 0, locked: false, asleep: false, appFocused: true, at: 60 * MIN });
    expect(of('gap')[1]!.end).toBe(60 * MIN);
    expect(of('agent')[1]).toMatchObject({ sessionId: 'c2', start: 60 * MIN, end: null });
    expect(of('focus')[1]).toMatchObject({ start: 60 * MIN, sessionId: 'c1' });
  });

  it('agent spans per chat with how they ended; terminal chats judged from output keep that basis', () => {
    const { m, of } = make();
    m.statusChange('c1', 'working', 0);
    m.statusChange('term', 'working', 0);
    m.statusChange('c1', 'needs_you', 10_000);
    m.statusChange('term', 'idle', 20_000);
    expect(of('agent').map((a) => [a.sessionId, a.end, a.endCause, a.basis])).toEqual([['c1', 10_000, 'needs_you', 'exact'], ['term', 20_000, 'stopped', 'output']]);
  });

  it('waits are history: from the request to its answer, with how it cleared (answered / phone / dismissed / auto)', () => {
    const { m, of } = make();
    m.statusChange('a', 'needs_you', 1000);
    m.attention([{ sessionId: 'a', kind: 'permission', since: 1000 }], 1000);
    m.statusChange('a', 'working', 5000); // answered on the Mac: the turn goes on first, then the item clears
    m.attention([], 5000);
    m.attention([{ sessionId: 'b', kind: 'question', since: 6000 }], 6000);
    m.notePhone('b', 7000);
    m.attention([], 8000);
    m.attention([{ sessionId: 'c', kind: 'error', since: 9000 }], 9000);
    m.noteDismiss('c', 9500);
    m.attention([], 9500);
    m.attention([{ sessionId: 'd', kind: 'permission', since: 10_000 }], 10_000);
    m.attention([], 11_000); // went away by itself
    expect(of('wait').map((w) => [w.sessionId, w.cause, w.start, w.end, w.endCause])).toEqual([
      ['a', 'permission', 1000, 5000, 'answered'], ['b', 'question', 6000, 8000, 'phone'], ['c', 'error', 9000, 9500, 'dismissed'], ['d', 'permission', 10_000, 11_000, 'auto'],
    ]);
    // a "done" item (a finished reply) is not a wait
    m.attention([{ sessionId: 'e', kind: 'done', since: 12_000 }], 12_000);
    expect(of('wait')).toHaveLength(4);
  });

  it('a wait seen for the first time does not start before this recorder was awake', () => {
    const { m, of } = make();
    m.attention([{ sessionId: 'old', kind: 'permission', since: 1_000 }], 400_000);
    expect(of('wait')[0]).toMatchObject({ start: 400_000, end: null });
    m.statusChange('live', 'needs_you', 410_000);
    m.attention([{ sessionId: 'old', kind: 'permission', since: 1_000 }, { sessionId: 'live', kind: 'question', since: 410_000 }], 412_000);
    const live = of('wait').find((w) => w.sessionId === 'live');
    expect(live).toMatchObject({ start: 410_000 });
  });

  it('review = focus on a chat whose reply is finished, until the next turn starts or focus moves', () => {
    const { m, of, active } = make();
    active(0);
    m.statusChange('c1', 'done', 0);
    m.focusReport('w1', true, 'c1', 1000);
    expect(of('review')[0]).toMatchObject({ sessionId: 'c1', start: 1000, basis: 'derived' });
    m.statusChange('c1', 'working', 30_000); // you sent the next message
    expect(of('review')[0]!.end).toBe(30_000);
    m.statusChange('c1', 'done', 40_000);
    expect(of('review')[1]).toMatchObject({ start: 40_000 });
    m.focusReport('w1', true, 'c2', 50_000); // moved to another chat
    expect(of('review')[1]!.end).toBe(50_000);
    expect(of('focus').map((f) => [f.sessionId, f.start, f.end])).toEqual([['c1', 1000, 50_000], ['c2', 50_000, null]]);
  });

  it('a window that is not in front, or the app not focused, counts nothing; two windows never double count', () => {
    const { m, of, active } = make();
    active(0);
    m.focusReport('w1', true, 'c1', 0);
    m.focusReport('w2', true, null, 1000); // the other window became key (macOS has one)
    expect(of('focus').filter((f) => f.end === null)).toHaveLength(1);
    expect(of('focus')[1]).toMatchObject({ windowId: 'w2', sessionId: null, projectId: 'p-front' });
    m.presenceReport({ idleMs: 0, locked: false, asleep: false, appFocused: false, at: 2000 });
    expect(of('focus').every((f) => f.end !== null)).toBe(true);
  });

  it('recording off closes everything and writes one "off" gap; back on resumes what is true now', () => {
    const { m, of, active } = make();
    active(0);
    m.focusReport('w1', true, 'c1', 0);
    m.statusChange('c2', 'working', 0);
    m.attention([{ sessionId: 'c3', kind: 'question', since: 0 }], 0);
    m.stop(1000);
    expect([...of('focus'), ...of('agent'), ...of('wait')].every((s) => s.end === 1000)).toBe(true);
    expect(of('agent')[0]!.endCause).toBe('off');
    expect(of('gap')[0]).toMatchObject({ cause: 'off', start: 1000, end: null });
    m.statusChange('c4', 'working', 1500); // nothing opens while off
    expect(of('agent')).toHaveLength(1);
    active(2000);
    m.resume(2000);
    expect(of('gap')[0]!.end).toBe(2000);
    expect(of('agent').filter((a) => a.end === null).map((a) => a.sessionId).sort()).toEqual(['c2', 'c4']);
    expect(of('focus').at(-1)).toMatchObject({ start: 2000, end: null });
  });

  it('a frozen host (the Mac slept without a report) is an asleep gap; focus and agents end at the freeze', () => {
    const { m, of, active } = make();
    active(0);
    m.focusReport('w1', true, 'c1', 0);
    m.statusChange('c2', 'working', 0);
    m.frozen(10_000, 3_600_000);
    expect(of('focus')[0]!.end).toBe(10_000);
    expect(of('agent')[0]).toMatchObject({ end: 10_000, endCause: 'asleep' });
    expect(of('gap').find((g) => g.cause === 'asleep')).toMatchObject({ start: 10_000, end: 3_600_000 });
    expect(of('agent')[1]).toMatchObject({ start: 3_600_000, end: null });
  });

  it('idle exactly under the limit is still yours', () => {
    const { m, of, active } = make();
    active(0);
    m.focusReport('w1', true, 'c1', 0);
    active(LIMIT, LIMIT - 1);
    expect(of('focus')[0]!.end).toBeNull();
    active(LIMIT + 1, LIMIT);
    expect(of('focus')[0]!.end).toBe(1);
  });
});
