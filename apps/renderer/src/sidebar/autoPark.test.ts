import { describe, expect, it } from 'vitest';
import { AUTO_PARK, DAY_MS } from '#config';
import { makeSession } from '../test/fixtures';
import { autoParkCandidates, autoUnparkOnActivity, type AutoParkInput } from './autoPark';

/** ticket 705 O4: the auto-park rule and its exceptions. */

const NOW = 1_000 * DAY_MS;
const HOUR = 3_600_000;
const old = NOW - (AUTO_PARK.idleDays + 1) * DAY_MS;
const input = (o: Partial<AutoParkInput> = {}): AutoParkInput => ({
  sessions: [], blocked: new Set(), parked: {}, marks: {}, snoozed: new Set(), stamps: {}, merged: new Map(), keep: new Set(), allows: () => true, now: NOW, ...o,
});
const ids = (i: AutoParkInput) => autoParkCandidates(i).map((p) => `${p.id}:${p.reason}`);

describe('auto-park candidates', () => {
  it('parks a chat idle 7 days or quiet after merging its PR', () => {
    const idle = makeSession({ id: 'idle', lastEventAt: old, lastActivityAt: old });
    const fresh = makeSession({ id: 'fresh', lastEventAt: NOW - DAY_MS, lastActivityAt: NOW - DAY_MS });
    const merged = makeSession({ id: 'merged', lastEventAt: NOW - 2 * HOUR, lastActivityAt: NOW - 2 * HOUR });
    expect(ids(input({ sessions: [idle, fresh, merged], merged: new Map([['merged', NOW - 2 * HOUR - 60_000]]) }))).toEqual(['idle:idle', 'merged:merged']);
  });
  it('never a chat that works, waits on you, is flagged, pinned, snoozed, archived, a shell, in front or out of the Limited projects', () => {
    const at = { lastEventAt: old, lastActivityAt: old };
    const sessions = [
      makeSession({ id: 'working', status: 'working', ...at }),
      makeSession({ id: 'waiting', ...at }),
      makeSession({ id: 'flagged', ...at }),
      makeSession({ id: 'pinned', pinned: true, ...at }),
      makeSession({ id: 'snoozed', ...at }),
      makeSession({ id: 'archived', archived: true, ...at }),
      makeSession({ id: 'shell', kind: 'shell', ...at }),
      makeSession({ id: 'front', ...at }),
      makeSession({ id: 'elsewhere', projectId: 'p2', ...at }),
      makeSession({ id: 'parked', ...at }),
    ];
    expect(ids(input({
      sessions, blocked: new Set(['waiting']), marks: { flagged: { flagAt: 1 } }, snoozed: new Set(['snoozed']), keep: new Set(['front']),
      parked: { parked: 5 }, allows: (p) => p === 'p1',
    }))).toEqual([]);
  });
  it('a merged chat still in use, or merged a moment ago, stays', () => {
    const talking = makeSession({ id: 't', lastEventAt: NOW - 2 * HOUR, lastActivityAt: NOW - 2 * HOUR });
    const just = makeSession({ id: 'j', lastEventAt: NOW - 10 * 60_000, lastActivityAt: NOW - 10 * 60_000 });
    expect(ids(input({ sessions: [talking, just], merged: new Map([['t', NOW - 30 * HOUR], ['j', NOW - 11 * 60_000]]) }))).toEqual([]);
  });
  it('a chat brought back (Undo or by hand) is not parked again until it has new activity', () => {
    const s = makeSession({ id: 's', lastEventAt: old, lastActivityAt: old });
    expect(ids(input({ sessions: [s], stamps: { s: old + 1 } }))).toEqual([]);
    const later = makeSession({ id: 's', lastEventAt: old + 5, lastActivityAt: old + 5 });
    expect(ids(input({ sessions: [later], stamps: { s: old + 1 } }))).toEqual(['s:idle']);
  });
});

describe('back on activity', () => {
  it('an auto-parked chat with new activity comes back; one parked by hand is left alone', () => {
    const a = makeSession({ id: 'a', lastActivityAt: 200, lastEventAt: 200 });
    const b = makeSession({ id: 'b', lastActivityAt: 50, lastEventAt: 50 });
    const hand = makeSession({ id: 'h', lastActivityAt: 300, lastEventAt: 300 });
    expect(autoUnparkOnActivity({ a: 100, b: 100, h: 250 }, { a: 100, b: 100, h: 90 }, { a, b, h: hand })).toEqual(['a']);
  });
});
