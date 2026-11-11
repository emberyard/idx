import { expect, it } from 'vitest';
import { placeFloating } from './floating';

const vp = { width: 1000, height: 800 };
it('places below the anchor, aligned to start', () => {
  const r = placeFloating({ left: 100, top: 100, width: 80, height: 32 }, { width: 200, height: 100 }, { side: 'bottom', align: 'start', viewport: vp });
  expect(r).toEqual({ left: 100, top: 138, side: 'bottom', maxHeight: 800 - 8 - 138, maxWidth: 1000 - 16 });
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

// ticket 76: collision-aware placement.
it('flips up from a bottom-edge control (composer) and caps to the room above', () => {
  const a = { left: 100, top: 760, width: 80, height: 28 };
  const r = placeFloating(a, { width: 200, height: 300 }, { side: 'bottom', align: 'start', viewport: vp });
  expect(r.side).toBe('top');
  expect(r.maxHeight).toBe(760 - 6 - 44); // ticket 82: stops below the top bar
  expect(r.top).toBe(760 - 6 - 300);
});
it('keeps the preferred side when it fits', () => {
  const r = placeFloating({ left: 100, top: 400, width: 80, height: 32 }, { width: 200, height: 300 }, { side: 'top', align: 'start', viewport: vp });
  expect(r.side).toBe('top');
  expect(r.top).toBe(400 - 6 - 300);
});
it('when neither side fits, takes the side with more room and caps maxHeight to it', () => {
  const short = { width: 1000, height: 400 };
  const below = placeFloating({ left: 100, top: 100, width: 80, height: 32 }, { width: 200, height: 600 }, { side: 'top', align: 'start', viewport: short });
  expect(below.side).toBe('bottom');
  expect(below.maxHeight).toBe(400 - 8 - (132 + 6));
  expect(below.top).toBe(138);
  const above = placeFloating({ left: 100, top: 300, width: 80, height: 32 }, { width: 200, height: 600 }, { side: 'bottom', align: 'start', viewport: short });
  expect(above.side).toBe('top');
  expect(above.maxHeight).toBe(300 - 6 - 44);
  // Capped to the room: top edge sits just below the top bar, never off-screen or under the window buttons.
  expect(above.top).toBe(44);
});
it('shifts inside the viewport on the left edge and when wider than the viewport', () => {
  expect(placeFloating({ left: 2, top: 100, width: 40, height: 32 }, { width: 200, height: 100 }, { side: 'bottom', align: 'end', viewport: vp }).left).toBe(8);
  expect(placeFloating({ left: 100, top: 100, width: 40, height: 32 }, { width: 2000, height: 100 }, { side: 'bottom', align: 'start', viewport: vp }).left).toBe(8);
});
it('maxHeight is never negative for an anchor at the very edge', () => {
  const r = placeFloating({ left: 100, top: 0, width: 80, height: 800 }, { width: 200, height: 100 }, { side: 'bottom', align: 'start', viewport: vp });
  expect(r.maxHeight).toBe(0);
  expect(r.top).toBeGreaterThanOrEqual(8);
});

// ticket 82: narrow and short windows.
it('caps width to the viewport and keeps a wide menu fully on-screen (520px window)', () => {
  const narrow = { width: 520, height: 760 };
  const r = placeFloating({ left: 90, top: 420, width: 80, height: 28 }, { width: 640, height: 260 }, { side: 'top', align: 'start', viewport: narrow });
  expect(r.maxWidth).toBe(520 - 16);
  expect(r.left).toBe(8);
  expect(r.left + Math.min(640, r.maxWidth)).toBeLessThanOrEqual(520 - 8);
});
it('never places an upward menu under the top bar / window buttons', () => {
  const r = placeFloating({ left: 30, top: 420, width: 80, height: 28 }, { width: 300, height: 900 }, { side: 'top', align: 'start', viewport: { width: 520, height: 760 } });
  expect(r.side).toBe('top');
  expect(r.top).toBe(44);
  expect(r.top + r.maxHeight).toBe(420 - 6);
});
it('a tiny viewport falls back to the plain margin at the top', () => {
  const r = placeFloating({ left: 30, top: 120, width: 80, height: 28 }, { width: 100, height: 400 }, { side: 'top', align: 'start', viewport: { width: 300, height: 150 } });
  expect(r.top).toBe(8);
});

// IDX-523: the right panel's own menus sit at the window's right edge and low in a short window.
it('a menu from a control at the right edge of the window shifts left to stay fully inside, next to the trigger', () => {
  const trigger = { left: 975, top: 60, width: 28, height: 28 };
  const r = placeFloating(trigger, { width: 240, height: 200 }, { side: 'bottom', align: 'start', viewport: vp });
  expect(r.left + 240).toBeLessThanOrEqual(vp.width - 8);
  expect(r.left).toBeLessThan(trigger.left + trigger.width);
  expect(r.top).toBe(60 + 28 + 6);
});

{
  it('ticket 1183: a menu from a chip inside the message box uses the box edge, not the chip edge, as the anchor', async () => {
    const { avoidBox } = await import('./floating');
    const box = document.createElement('div'); box.className = 'composer-surface';
    const chip = document.createElement('button'); box.append(chip); document.body.append(box);
    box.getBoundingClientRect = () => ({ left: 100, top: 700, width: 800, height: 120, right: 900, bottom: 820, x: 100, y: 700, toJSON: () => ({}) });
    const r = avoidBox(chip, { left: 140, top: 780, width: 60, height: 28 });
    expect(r).toEqual({ left: 140, width: 60, top: 700, height: 120 });
    const free = document.createElement('button'); document.body.append(free);
    expect(avoidBox(free, { left: 1, top: 2, width: 3, height: 4 })).toEqual({ left: 1, top: 2, width: 3, height: 4 });
    box.remove(); free.remove();
  });
}
