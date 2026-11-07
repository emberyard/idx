import { expect, it } from 'vitest';
import { tailForIndex, tailStart } from './transcriptWindow';

it('mounts only the tail', () => {
  expect(tailStart(200, 48)).toBe(152);
  expect(tailStart(10, 48)).toBe(0);
  expect(tailStart(0, 48)).toBe(0);
});

it('grows the tail so a searched row is mounted', () => {
  expect(tailForIndex(200, 10, 32)).toBe(200);
  expect(tailForIndex(200, 180, 32)).toBe(52);
  expect(tailForIndex(200, -1, 32)).toBe(32);
});
