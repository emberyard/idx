import { describe, expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession, T0 } from '../test/fixtures';
import { groupSessions, nextAttention, stripOrder } from './selectors';

const DAY = 86_400_000;
it('groups sessions into Needs you / Working / Idle / Settled', () => {
  const now = T0 + 3 * DAY;
  const g = groupSessions([
    makeSession({ id: 'n', status: 'needs_you', lastEventAt: now }),
    makeSession({ id: 'e', status: 'error', lastEventAt: now - 10 }),
    makeSession({ id: 'w', status: 'working', lastEventAt: now }),
    makeSession({ id: 'i', status: 'done', lastEventAt: now - 1000 }),
    makeSession({ id: 'old', status: 'done', lastEventAt: now - 2 * DAY }),
    makeSession({ id: 'pin', status: 'idle', lastEventAt: now - 2 * DAY, pinned: true }),
    makeSession({ id: 'arch', status: 'idle', archived: true, lastEventAt: now }),
  ], now, DAY);
  expect(g.needsYou.map((s) => s.id)).toEqual(['n', 'e']);
  expect(g.working.map((s) => s.id)).toEqual(['w']);
  expect(g.idle.map((s) => s.id)).toEqual(['pin', 'i']);
  expect(g.settled.map((s) => s.id)).toEqual(['old']);
});
it('cycles only attention that needs you (permission / question / error), oldest first', () => {
  const items = [
    makeAttention({ sessionId: 'done1', kind: 'done', since: 1 }),
    makeAttention({ sessionId: 'q', kind: 'question', since: 5 }),
    makeAttention({ sessionId: 'p', kind: 'permission', since: 3 }),
  ];
  expect(nextAttention(items, null)?.sessionId).toBe('p');
  expect(nextAttention(items, 'p')?.sessionId).toBe('q');
  expect(nextAttention(items, 'q')?.sessionId).toBe('p');
  expect(nextAttention([makeAttention({ sessionId: 'done1', kind: 'done', since: 1 })], null)).toBeNull();
  expect(nextAttention([], null)).toBeNull();
});

describe('stripOrder', () => {
  it('real projects first, then sandboxes, each in window order; unknown/archived dropped', () => {
    const projects = {
      a: makeProject({ id: 'a' }), b: makeProject({ id: 'b', kind: 'repo' }), c: makeProject({ id: 'c', archived: true }),
      d: makeProject({ id: 'd', kind: 'repo' }),
    };
    expect(stripOrder({ windowProjectIds: ['a', 'b', 'c', 'x', 'd'], projects })).toEqual(['b', 'd', 'a']);
  });
});
