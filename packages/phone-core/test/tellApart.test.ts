import { describe, expect, it } from 'vitest';
import { tellApart } from '../src/chat-names.ts';

const row = (id: string, title: string, place: string, age = '1m') => ({ id, title, place, age });

describe('tellApart (ticket 2001)', () => {
  it('adds nothing to a title that stands alone', () => {
    expect(tellApart([row('a', 'One', 'idx'), row('b', 'Two', 'idx')]).size).toBe(0);
  });
  it('adds the project to two chats with one title, and the age only when the project matches too', () => {
    expect([...tellApart([row('a', 'Changelog', 'idx'), row('b', 'changelog ', 'site')])]).toEqual([['a', 'idx'], ['b', 'site']]);
    expect([...tellApart([row('a', 'Fix', 'idx', '1m'), row('b', 'Fix', 'idx', '2h'), row('c', 'Fix', 'site')]).values()]).toEqual(['idx · 1m', 'idx · 2h', 'site']);
  });
});
