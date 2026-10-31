import { describe, expect, it } from 'vitest';
import { createSwipeTracker } from './swipeTracker';

const cfg = { minDeltaX: 100, maxDriftRatio: 0.5, settleMs: 300, verticalLockPx: 30 };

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
  it('IDX-715: a vertical scroll that curves sideways at the end is still a scroll (every event counts, dx = 0 too)', () => {
    const t = createSwipeTracker(cfg);
    const fired: (number | null)[] = [];
    let now = 0;
    for (let i = 0; i < 30; i++) fired.push(t.feed(0, 60, (now += 16)));
    for (let i = 0; i < 8; i++) fired.push(t.feed(-25, 3, (now += 16)));
    expect(fired.filter((x) => x !== null)).toEqual([]);
  });
  it('IDX-715: up/down movement before the sideways distance is reached locks the gesture as a scroll', () => {
    const t = createSwipeTracker(cfg);
    expect(t.feed(-10, 40, 0)).toBeNull();
    // Even a strong sideways run later in the same gesture does not fire.
    expect([-80, -80, -80].map((dx, i) => t.feed(dx, 0, 16 * (i + 1)))).toEqual([null, null, null]);
    // A new gesture after a real pause is judged afresh.
    expect(t.feed(-150, 0, 2_000)).toBe(-1);
  });
  it('IDX-715: a long scroll keeps one gesture alive (no reset in the middle), so its sideways tail cannot fire', () => {
    const t = createSwipeTracker(cfg);
    let now = 0;
    for (let i = 0; i < 100; i++) t.feed(0, 30, (now += 16));
    expect(t.feed(-200, 0, (now += 16))).toBeNull();
  });
  it('small drifts under the distance do not fire', () => {
    const t = createSwipeTracker(cfg);
    expect(t.feed(-60, 0, 0)).toBeNull();
    expect(t.feed(-30, 0, 1_000)).toBeNull();
  });
});
