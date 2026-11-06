import { describe, expect, it } from 'vitest';
import { untilText } from './v2';

describe('untilText', () => {
  it('says nothing once the reset time has passed', () => {
    expect(untilText(1_000, 1_000)).toBeNull();
    expect(untilText(1_000, 5_000)).toBeNull();
  });

  it('rounds a short wait up to one minute', () => {
    expect(untilText(30_000, 0)).toBe('1 min');
  });
});
