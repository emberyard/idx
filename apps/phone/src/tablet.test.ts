import { describe, expect, it } from 'vitest';
import { TABLET_SPLIT_PX, tabletSplits } from './tablet';

describe('tablet list and detail', () => {
  it('splits from 768 px and stays one column on a phone', () => {
    expect(TABLET_SPLIT_PX).toBe(768);
    expect(tabletSplits(390)).toBe(false);
    expect(tabletSplits(767)).toBe(false);
    expect(tabletSplits(768)).toBe(true);
    expect(tabletSplits(1024)).toBe(true);
  });
});
