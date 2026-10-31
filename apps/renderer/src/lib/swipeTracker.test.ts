import { describe, expect, it } from 'vitest';
import { createSwipeTracker } from './swipeTracker';

const cfg = { minDeltaX: 100, maxDriftRatio: 0.5, settleMs: 300 };

describe('IDX-697: two-finger swipe', () => {
  it('a sideways run fires once: swipe right = Back (-1), swipe left = Forward (1)', () => {
    const t = createSwipeTracker(cfg);
    const out = [-30, -40, -50, -60, -70].map((dx, i) => t.feed(dx, 2, i * 16));
    expect(out.filter((x) => x !== null)).toEqual([-1]);
    const u = createSwipeTracker(cfg);
    expect([40, 40, 40].map((dx, i) => u.feed(dx, 0, i * 16))).toEqual([null, null, 1]);
  });
  it('the momentum tail of the same gesture does not fire again; a new gesture after a pause does', () => {
    const t = createSwipeTracker(cfg);
    expect(t.feed(-120, 0, 0)).toBe(-1);
    for (let i = 1; i < 20; i++) expect(t.feed(-20, 0, i * 16)).toBeNull();
    expect(t.feed(-120, 0, 20 * 16 + 1_000)).toBe(-1);
  });
  it('a mostly vertical scroll never counts, even with sideways noise', () => {
    const t = createSwipeTracker(cfg);
    let fired = 0;
    for (let i = 0; i < 40; i++) if (t.feed(-5, 60, i * 16)) fired++;
    expect(fired).toBe(0);
  });
  it('a gesture claimed by something that scrolls sideways does not fire', () => {
    const t = createSwipeTracker(cfg);
    t.claim(0);
    expect(t.feed(-300, 0, 16)).toBeNull();
    expect(t.feed(-300, 0, 2_000)).toBe(-1);
  });
  it('small drifts under the distance do not fire', () => {
    const t = createSwipeTracker(cfg);
    expect(t.feed(-60, 0, 0)).toBeNull();
    expect(t.feed(-30, 0, 1_000)).toBeNull();
  });
});
