import { afterEach, describe, expect, it } from 'vitest';
import { overlaps, useOverlayStore } from './overlay';

afterEach(() => { useOverlayStore.setState({ count: 0, areas: new Map() }); });

describe('ticket 556 overlay registry', () => {
  it('each registration is its own: closing one menu never drops another (count follows)', () => {
    const s = useOverlayStore.getState();
    const a = s.push(() => null);
    const b = s.push();
    expect(useOverlayStore.getState().count).toBe(2);
    useOverlayStore.getState().pop(a);
    expect([...useOverlayStore.getState().areas.keys()]).toEqual([b]);
    useOverlayStore.getState().pop(a); // twice: nothing more goes
    expect(useOverlayStore.getState().count).toBe(1);
    useOverlayStore.getState().pop(); // no id: the newest
    expect(useOverlayStore.getState().count).toBe(0);
  });

  it('overlap ignores a shared edge or a shadow-thin sliver; anything further in counts', () => {
    const page = { left: 600, top: 100, right: 1100, bottom: 800 };
    expect(overlaps({ left: 100, top: 200, right: 560, bottom: 300 }, page)).toBe(false);
    expect(overlaps({ left: 100, top: 200, right: 602, bottom: 300 }, page)).toBe(false);
    expect(overlaps({ left: 100, top: 200, right: 610, bottom: 300 }, page)).toBe(true);
    expect(overlaps({ left: 700, top: 0, right: 800, bottom: 101 }, page)).toBe(false);
    expect(overlaps({ left: 0, top: 0, right: 2000, bottom: 2000 }, page)).toBe(true);
  });
});
