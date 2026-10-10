import { expect, it } from 'vitest';
import { placeFloating } from './floating';

const vp = { width: 1000, height: 800 };
it('places below the anchor, aligned to start', () => {
  const r = placeFloating({ left: 100, top: 100, width: 80, height: 32 }, { width: 200, height: 100 }, { side: 'bottom', align: 'start', viewport: vp });
  expect(r).toEqual({ left: 100, top: 138, side: 'bottom' });
});
it('flips to top when there is no room below', () => {
  const r = placeFloating({ left: 100, top: 750, width: 80, height: 32 }, { width: 200, height: 100 }, { side: 'bottom', align: 'start', viewport: vp });
  expect(r.side).toBe('top');
  expect(r.top).toBe(750 - 6 - 100);
});
it('clamps inside the viewport margin', () => {
  const r = placeFloating({ left: 950, top: 100, width: 40, height: 32 }, { width: 200, height: 100 }, { side: 'bottom', align: 'start', viewport: vp });
  expect(r.left).toBe(1000 - 8 - 200);
});
