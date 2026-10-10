import { RENDERER } from '#config';
import { expect, it } from 'vitest';
import { makeProject } from '../test/fixtures';
import { windowLabel } from './windowLabel';

const projects = {
  a: makeProject({ id: 'a', name: 'site' }),
  b: makeProject({ id: 'b', name: 'idx' }),
  c: makeProject({ id: 'c', name: 'notes' }),
  z: makeProject({ id: 'z', name: 'old', archived: true }),
};
it('names a window after its projects, the first few then a count', () => {
  expect(RENDERER.windowLabelNames).toBe(2);
  expect(windowLabel(['a'], projects, 2)).toBe('site');
  expect(windowLabel(['a', 'b'], projects, 2)).toBe('site, idx');
  expect(windowLabel(['a', 'b', 'c'], projects, 2)).toBe('site, idx +1');
});
it('skips unknown and archived projects; an empty window falls back to its number', () => {
  expect(windowLabel(['z', 'gone', 'c'], projects, 3)).toBe('notes');
  expect(windowLabel([], projects, 3)).toBe('Window 3');
  expect(windowLabel(['z'], projects, 4)).toBe('Window 4');
});
