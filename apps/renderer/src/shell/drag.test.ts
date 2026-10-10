import { expect, it } from 'vitest';
import { classifyDragEnd, indexFromPointer } from './drag';

const win = { x: 100, y: 100, width: 800, height: 600 };
it('a drop outside every window with no drop target makes a new window', () => {
  expect(classifyDragEnd({ dropEffect: 'none', screenX: 50, screenY: 50 }, win)).toBe('new-window');
  expect(classifyDragEnd({ dropEffect: 'none', screenX: 300, screenY: 300 }, win)).toBe('none');
  expect(classifyDragEnd({ dropEffect: 'move', screenX: 50, screenY: 50 }, win)).toBe('none');
});
it('finds the insertion index from tab midpoints', () => {
  const rects = [{ left: 0, width: 100 }, { left: 100, width: 100 }, { left: 200, width: 100 }];
  expect(indexFromPointer(10, rects)).toBe(0);
  expect(indexFromPointer(160, rects)).toBe(2);
  expect(indexFromPointer(999, rects)).toBe(3);
});
