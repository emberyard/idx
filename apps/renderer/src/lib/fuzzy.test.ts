import { expect, it } from 'vitest';
import { fuzzyMatch, fuzzyScore } from './fuzzy';

it('matches subsequences and ranks prefix/word starts higher', () => {
  expect(fuzzyScore('xyz', 'idx')).toBeNull();
  expect(fuzzyScore('', 'anything')).toBe(0);
  const prefix = fuzzyScore('wor', 'workbench')!;
  const middle = fuzzyScore('ben', 'workbench')!;
  expect(prefix).toBeGreaterThan(middle);
  expect(fuzzyScore('gj', 'greet.js')).not.toBeNull();
  expect(fuzzyScore('GREET', 'greet.js')).not.toBeNull();
});

it('says which characters matched (ticket 1786)', () => {
  expect(fuzzyMatch('gj', 'greet.js')?.at).toEqual([0, 6]);
  expect(fuzzyMatch('xyz', 'idx')).toBeNull();
  expect(fuzzyMatch('', 'idx')).toEqual({ score: 0, at: [] });
  expect(fuzzyMatch('gj', 'greet.js')?.score).toBe(fuzzyScore('gj', 'greet.js'));
});
