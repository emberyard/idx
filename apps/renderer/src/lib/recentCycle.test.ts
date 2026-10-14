import { describe, expect, it } from 'vitest';
import { nextRecent, recentOrder, touchMru } from './recentCycle';

describe('recent cycle (⌃Tab)', () => {
  it('orders by use, drops closed tabs, appends never-used ones', () => {
    expect(recentOrder(['c', 'x', 'a'], ['a', 'b', 'c'])).toEqual(['c', 'a', 'b']);
  });
  it('touching moves a project to the front once', () => {
    expect(touchMru(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b']);
  });
  it('forward goes to the second most recent first, wraps; back goes to the oldest', () => {
    expect(nextRecent(3, 0, 1)).toBe(1);
    expect(nextRecent(3, 2, 1)).toBe(0);
    expect(nextRecent(3, 0, -1)).toBe(2);
  });
});
