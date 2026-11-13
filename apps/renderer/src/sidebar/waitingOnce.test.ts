import { describe, expect, it } from 'vitest';
import { withoutWaiting } from './waitingOnce';

/** IDX-1196: a chat that already sits in Needs you is left out of the project list, and a list with nobody waiting keeps its identity. */

interface Chat { id: string; title: string }

const a: Chat = { id: 'a', title: 'Alpha' };
const b: Chat = { id: 'b', title: 'Beta' };
const c: Chat = { id: 'c', title: 'Gamma' };

describe('withoutWaiting', () => {
  it('returns the same array when nothing is waiting', () => {
    const chats = [a, b];
    expect(withoutWaiting(chats, new Set())).toBe(chats);
  });

  it('returns the same array when the waiting set names chats that are not in this list', () => {
    const chats = [a, b];
    const waiting = new Set(['z', 'y']);
    expect(withoutWaiting(chats, waiting)).toBe(chats);
  });

  it('returns the same array for an empty list even when something else is waiting', () => {
    const chats: Chat[] = [];
    expect(withoutWaiting(chats, new Set(['a']))).toBe(chats);
  });

  it('drops only the waiting chats and keeps order of the rest', () => {
    const chats = [a, b, c];
    expect(withoutWaiting(chats, new Set(['b']))).toEqual([a, c]);
    expect(withoutWaiting(chats, new Set(['a', 'c']))).toEqual([b]);
  });

  it('returns a new empty array when every chat in the list is waiting', () => {
    const chats = [a, b];
    const out = withoutWaiting(chats, new Set(['a', 'b', 'z']));
    expect(out).toEqual([]);
    expect(out).not.toBe(chats);
  });

  it('a rapid second filter of the already-filtered list keeps that array when the waiter is gone from it', () => {
    const chats = [a, b, c];
    const once = withoutWaiting(chats, new Set(['a']));
    expect(withoutWaiting(once, new Set(['a']))).toBe(once);
  });
});
