import { expect, it } from 'vitest';
import { fuzzyScore } from './fuzzy';

it('matches subsequences and ranks prefix/word starts higher', () => {
  expect(fuzzyScore('xyz', 'idx')).toBeNull();
  expect(fuzzyScore('', 'anything')).toBe(0);
  const prefix = fuzzyScore('wor', 'workbench')!;
  const middle = fuzzyScore('ben', 'workbench')!;
  expect(prefix).toBeGreaterThan(middle);
  expect(fuzzyScore('gj', 'greet.js')).not.toBeNull();
  expect(fuzzyScore('GREET', 'greet.js')).not.toBeNull();
});
