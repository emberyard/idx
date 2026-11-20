import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DRAFT_STASH } from '#config';
import { stashPop, stashPush, stashed, useStash } from './stash';

/** IDX-1196: a stashed draft is per chat, capped, and still in memory when storage is full or corrupt. */

const key = (id: string) => DRAFT_STASH.keyPrefix + id;
const draft = (text: string) => ({ text, attachments: [] as [] });

beforeEach(() => {
  localStorage.clear();
  useStash.setState({ byKey: {} });
});

describe('draft stash', () => {
  it('drops a corrupt entry, ignores a draft that is not text plus attachments, and caps per chat', () => {
    localStorage.setItem(key('s'), '{');
    expect(stashed('s')).toEqual([]);
    localStorage.setItem(key('t'), JSON.stringify([
      { text: 'ok', attachments: [{ kind: 'file', path: '/a', name: 'a.txt' }] },
      { text: 'no-attachments' },
      { attachments: [] },
      'x',
    ]));
    useStash.setState({ byKey: {} });
    expect(stashed('t')).toEqual([{ text: 'ok', attachments: [{ kind: 'file', path: '/a', name: 'a.txt' }] }]);

    useStash.setState({ byKey: {} });
    localStorage.clear();
    for (let i = 0; i < DRAFT_STASH.maxPerChat + 2; i++) stashPush('s', draft(`d${i}`));
    const kept = stashed('s').map((d) => d.text);
    expect(kept).toHaveLength(DRAFT_STASH.maxPerChat);
    expect(kept[0]).toBe('d2');
    expect(kept.at(-1)).toBe(`d${DRAFT_STASH.maxPerChat + 1}`);
  });

  it('chats do not share a stash, the last pop removes the entry, and a full store keeps the draft in memory', () => {
    stashPush('a', draft('A'));
    stashPush('b', { text: 'B', attachments: [{ kind: 'file', path: '/b', name: 'b.txt' }] });
    expect(stashPop('a')?.text).toBe('A');
    expect(stashPop('a')).toBeNull();
    expect(localStorage.getItem(key('a'))).toBeNull();
    expect(stashPop('b')?.attachments).toEqual([{ kind: 'file', path: '/b', name: 'b.txt' }]);

    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(() => stashPush('full', draft('mem'))).not.toThrow();
    expect(stashed('full')[0]?.text).toBe('mem');
    expect(localStorage.getItem(key('full'))).toBeNull();
    expect(stashPop('full')?.text).toBe('mem');
    setItem.mockRestore();
  });
});
