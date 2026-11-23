import { describe, expect, it, vi } from 'vitest';
import { closeAllInFocusedStrip, closeManyRows, lossCount, registerCloseAllScope, tabsToClose } from './tabClose';

const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
const row = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

describe('IDX-1374 tabsToClose', () => {
  it('others / right / all from a pivot, in strip order', () => {
    expect(ids(tabsToClose(row, 'b', 'others'))).toEqual(['a', 'c', 'd']);
    expect(ids(tabsToClose(row, 'b', 'right'))).toEqual(['c', 'd']);
    expect(ids(tabsToClose(row, 'b', 'all'))).toEqual(['a', 'b', 'c', 'd']);
    expect(tabsToClose(row, 'd', 'right')).toEqual([]);
  });
  it('an unknown pivot closes nothing except for Close all', () => {
    expect(tabsToClose(row, 'zz', 'others')).toEqual([]);
    expect(tabsToClose(row, 'zz', 'right')).toEqual([]);
    expect(ids(tabsToClose(row, 'zz', 'all'))).toEqual(['a', 'b', 'c', 'd']);
  });
  it('pinned tabs survive Close others, to the right and all', () => {
    const pinned = [{ id: 'a', pinned: true }, { id: 'b' }, { id: 'c', pinned: true }, { id: 'd' }];
    expect(ids(tabsToClose(pinned, 'b', 'others'))).toEqual(['d']);
    expect(ids(tabsToClose(pinned, 'a', 'right'))).toEqual(['b', 'd']);
    expect(ids(tabsToClose(pinned, 'b', 'all'))).toEqual(['b', 'd']);
  });
  it('closeManyRows leaves out rows that would close nothing', () => {
    expect(closeManyRows([{ id: 'a' }], 'a')).toEqual({ others: false, right: false, all: true });
    expect(closeManyRows(row, 'd')).toEqual({ others: true, right: false, all: true });
    expect(closeManyRows([{ id: 'a', pinned: true }], 'a')).toEqual({ others: false, right: false, all: false });
  });
});

describe('IDX-1374 lossCount', () => {
  it('counts the tabs that would lose work; sync and async answers', async () => {
    expect(await lossCount(['a', 'b', 'c'], (id) => id !== 'b')).toBe(2);
    expect(await lossCount(['a', 'b', 'c'], async (id) => id === 'c')).toBe(1);
    expect(await lossCount([], () => true)).toBe(0);
  });
  it('a tab whose answer fails counts as losing nothing (the single close does the same)', async () => {
    expect(await lossCount(['a', 'b'], (id) => (id === 'a' ? Promise.reject(new Error('host gone')) : true))).toBe(1);
    expect(await lossCount(['a'], () => { throw new Error('sync throw'); })).toBe(0);
  });
});

describe('IDX-1374 close-all key scopes', () => {
  it('runs the close-all of the strip holding the focused element, and nothing outside a strip', () => {
    const strip = document.createElement('div');
    strip.setAttribute('data-tab-close-scope', 's1');
    const inner = document.createElement('button');
    strip.appendChild(inner);
    const outside = document.createElement('button');
    document.body.append(strip, outside);
    const fn = vi.fn();
    const off = registerCloseAllScope('s1', fn);
    expect(closeAllInFocusedStrip(inner)).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(closeAllInFocusedStrip(outside)).toBe(false);
    expect(closeAllInFocusedStrip(null)).toBe(false);
    off();
    expect(closeAllInFocusedStrip(inner)).toBe(false);
    strip.remove(); outside.remove();
  });
});
