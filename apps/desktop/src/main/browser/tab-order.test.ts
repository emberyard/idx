import { describe, expect, it } from 'vitest';
import { movedTabs } from './tab-order';

describe('ticket 341: browser tab order', () => {
  const ids = ['a', 'b', 'c', 'd'];
  it('one place left or right; the ends stay', () => {
    expect(movedTabs(ids, 'b', { by: -1 })).toEqual(['b', 'a', 'c', 'd']);
    expect(movedTabs(ids, 'b', { by: 1 })).toEqual(['a', 'c', 'b', 'd']);
    expect(movedTabs(ids, 'a', { by: -1 })).toBeNull();
    expect(movedTabs(ids, 'd', { by: 1 })).toBeNull();
  });
  it('before / after another tab, from either side', () => {
    expect(movedTabs(ids, 'a', { after: 'c' })).toEqual(['b', 'c', 'a', 'd']);
    expect(movedTabs(ids, 'a', { before: 'c' })).toEqual(['b', 'a', 'c', 'd']);
    expect(movedTabs(ids, 'd', { before: 'b' })).toEqual(['a', 'd', 'b', 'c']);
    expect(movedTabs(ids, 'd', { after: 'b' })).toEqual(['a', 'b', 'd', 'c']);
  });
  it('no move: where it already is, onto itself, an unknown tab', () => {
    expect(movedTabs(ids, 'b', { before: 'c' })).toBeNull();
    expect(movedTabs(ids, 'b', { after: 'a' })).toBeNull();
    expect(movedTabs(ids, 'b', { before: 'b' })).toBeNull();
    expect(movedTabs(ids, 'b', { before: 'zzz' })).toBeNull();
    expect(movedTabs(ids, 'zzz', { by: 1 })).toBeNull();
  });
});
