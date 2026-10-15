import { describe, expect, it } from 'vitest';
import { applyManualOrder, canMove, moveWithin, pruneManual } from './manualOrder';

describe('IDX-298 manual order', () => {
  it('manual ids come first in their order; everything else keeps the recency order; unknown ids are ignored', () => {
    expect(applyManualOrder(['a', 'b', 'c', 'd'], undefined)).toEqual(['a', 'b', 'c', 'd']);
    expect(applyManualOrder(['a', 'b', 'c', 'd'], ['c', 'x', 'a'])).toEqual(['c', 'a', 'b', 'd']);
    expect(applyManualOrder(['a', 'b'], ['b', 'b'])).toEqual(['b', 'a']);
  });

  it('Move to top records only that id: the rest stay in recency order', () => {
    expect(moveWithin(['a', 'b', 'c', 'd'], [], 'c', 'top')).toEqual(['c']);
    expect(applyManualOrder(['a', 'b', 'c', 'd'], ['c'])).toEqual(['c', 'a', 'b', 'd']);
    expect(moveWithin(['c', 'a', 'b', 'd'], ['c'], 'd', 'top')).toEqual(['d', 'c']);
  });

  it('up / down swap with the neighbour and record the order down to the lower position', () => {
    expect(moveWithin(['a', 'b', 'c', 'd'], [], 'c', 'up')).toEqual(['a', 'c', 'b']);
    expect(moveWithin(['a', 'b', 'c', 'd'], [], 'b', 'down')).toEqual(['a', 'c', 'b']);
    expect(applyManualOrder(['a', 'b', 'c', 'd'], ['a', 'c', 'b'])).toEqual(['a', 'c', 'b', 'd']);
  });

  it('the ends do nothing, and say so', () => {
    expect(moveWithin(['a', 'b'], [], 'a', 'up')).toBeNull();
    expect(moveWithin(['a', 'b'], [], 'b', 'down')).toBeNull();
    expect(moveWithin(['a', 'b'], [], 'a', 'top')).toBeNull();
    expect(canMove(['a', 'b'], 'b', 'up')).toBe(true);
    expect(canMove(['a', 'b'], 'zzz', 'up')).toBe(false);
  });

  it('drag: before / after a target, from above and from below', () => {
    const v = ['a', 'b', 'c', 'd'];
    expect(applyManualOrder(v, moveWithin(v, [], 'a', { after: 'c' })!)).toEqual(['b', 'c', 'a', 'd']);
    expect(applyManualOrder(v, moveWithin(v, [], 'd', { before: 'b' })!)).toEqual(['a', 'd', 'b', 'c']);
    expect(applyManualOrder(v, moveWithin(v, [], 'c', { before: 'a' })!)).toEqual(['c', 'a', 'b', 'd']);
    expect(moveWithin(v, [], 'b', { after: 'a' })).toBeNull();
    expect(moveWithin(v, [], 'b', { before: 'b' })).toBeNull();
  });

  it('ids of another group already in the list are kept after the new ones; prune drops what is gone', () => {
    expect(moveWithin(['a', 'b'], ['p', 'q'], 'b', 'top')).toEqual(['b', 'p', 'q']);
    expect(pruneManual(['a', 'gone', 'b'], (id) => id !== 'gone')).toEqual(['a', 'b']);
  });
});
