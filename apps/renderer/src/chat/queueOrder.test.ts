import { describe, expect, it } from 'vitest';
import { movedQueue, queueFromKey, queueKey, queueOf, type QueueEntry } from './queueOrder';
import { makeMessage, textPart } from '../test/fixtures';

const q = (...s: string[]): QueueEntry[] => s.map((x) => ({ id: x.replace('!', ''), as: x.startsWith('!') ? 'now' : 'next' }));

describe('ticket 340: where a queued message may move', () => {
  it('earlier / later swap with the neighbour; the ends do not move', () => {
    expect(movedQueue(q('a', 'b', 'c'), 'b', 'earlier')).toEqual(['b', 'a', 'c']);
    expect(movedQueue(q('a', 'b', 'c'), 'b', 'later')).toEqual(['a', 'c', 'b']);
    expect(movedQueue(q('a', 'b', 'c'), 'a', 'earlier')).toBeNull();
    expect(movedQueue(q('a', 'b', 'c'), 'c', 'later')).toBeNull();
  });
  it('before / after another one (drag): lands exactly there, whichever way it came from', () => {
    expect(movedQueue(q('a', 'b', 'c', 'd'), 'a', { after: 'c' })).toEqual(['b', 'c', 'a', 'd']);
    expect(movedQueue(q('a', 'b', 'c', 'd'), 'a', { before: 'c' })).toEqual(['b', 'a', 'c', 'd']);
    expect(movedQueue(q('a', 'b', 'c', 'd'), 'd', { before: 'b' })).toEqual(['a', 'd', 'b', 'c']);
    expect(movedQueue(q('a', 'b', 'c', 'd'), 'd', { after: 'b' })).toEqual(['a', 'b', 'd', 'c']);
  });
  it('dropping where it already is, onto itself, or on an unknown id is no move', () => {
    expect(movedQueue(q('a', 'b', 'c'), 'b', { before: 'c' })).toBeNull();
    expect(movedQueue(q('a', 'b', 'c'), 'b', { after: 'a' })).toBeNull();
    expect(movedQueue(q('a', 'b', 'c'), 'b', { before: 'b' })).toBeNull();
    expect(movedQueue(q('a', 'b', 'c'), 'b', { before: 'zzz' })).toBeNull();
    expect(movedQueue(q('a', 'b'), 'zzz', 'later')).toBeNull();
  });
  it('a message sent with Send now never moves past one sent with Send (and the other way)', () => {
    expect(movedQueue(q('!a', 'b', 'c'), 'b', 'earlier')).toBeNull();
    expect(movedQueue(q('!a', 'b', 'c'), 'c', { before: 'b' })).toEqual(['!a'.replace('!', ''), 'c', 'b']);
    expect(movedQueue(q('!a', 'b', 'c'), 'c', { before: 'a' })).toBeNull();
  });
  it('the key round-trips the ids and how each was sent', () => {
    const msgs = [
      makeMessage({ id: 'u0', role: 'user', parts: [textPart('hi')] }),
      makeMessage({ id: 'x1', role: 'user', parts: [textPart('a')], queued: true, queuedAs: 'next' }),
      makeMessage({ id: 'y2', role: 'user', parts: [textPart('b')], queued: true, queuedAs: 'now' }),
    ];
    expect(queueOf(msgs)).toEqual([{ id: 'x1', as: 'next' }, { id: 'y2', as: 'now' }]);
    expect(queueFromKey(queueKey(msgs))).toEqual(queueOf(msgs));
    expect(queueFromKey(queueKey([]))).toEqual([]);
  });
});
