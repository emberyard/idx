import { BROWSER } from '#config';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bounds } from '../host/preload';
import { installResizeObserver } from '../test/resizeObserver';
import { NativeViewHost } from './NativeViewHost';

/*
 * IDX-1331: the page is placed where the pane box is, and follows it when the box moves without changing size (the owner's
 * report: the page drawn to one side of the Browser pane with an empty strip, until the pane was nudged).
 */

let rect = { x: 600, y: 120, width: 500, height: 700 };
let ro: ReturnType<typeof installResizeObserver>;
let frames: FrameRequestCallback[] = [];
/** Runs the frames asked for so far, `n` times over (a settle run asks for one frame at a time). */
const runFrames = (n: number) => act(() => { for (let i = 0; i < n; i++) { const now = frames; frames = []; for (const f of now) f(0); } });

beforeEach(() => {
  rect = { x: 600, y: 120, width: 500, height: 700 };
  frames = [];
  ro = installResizeObserver();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { frames = []; });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const r = this.dataset.testid === 'native-view-host' ? rect : { x: 0, y: 0, width: 0, height: 0 };
    return { ...r, left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height, toJSON: () => ({}) } as DOMRect;
  });
});
afterEach(() => { ro.restore(); vi.restoreAllMocks(); });

const mount = () => {
  const place = vi.fn<(b: Bounds | null) => void>();
  const view = render(<div data-testid="work-area"><div data-testid="pane"><NativeViewHost place={place} /></div></div>);
  const last = () => place.mock.calls.at(-1)?.[0];
  return { place, last, ...view };
};
const REST = BROWSER.placeSettleFrames + 2;

describe('NativeViewHost: the page is where the pane box is', () => {
  it('first open: the page is placed on the pane box in the same commit', () => {
    const { last } = mount();
    expect(last()).toEqual({ x: 600, y: 120, width: 500, height: 700 });
  });

  it('the box moves and keeps its size when something beside it resizes (Details opens): the page follows', () => {
    const { place, last, getByTestId } = mount();
    runFrames(REST);
    place.mockClear();
    // The column beside the pane took 300 px: the pane's own size is the same, so its own observer has nothing to report.
    rect = { ...rect, x: 300 };
    ro.resizeAll(900, (el) => el === getByTestId('work-area'));
    expect(last()).toEqual({ x: 300, y: 120, width: 500, height: 700 });
  });

  it('a slide that moves the box by transform: the page follows it frame by frame and rests where it ends', () => {
    const { place, last, getByTestId } = mount();
    runFrames(REST);
    place.mockClear();
    fireEvent(getByTestId('pane'), new Event('animationstart', { bubbles: true }));
    for (const x of [612, 608, 604, 600]) { rect = { ...rect, x }; runFrames(1); expect(last()).toEqual({ x, y: 120, width: 500, height: 700 }); }
    const during = place.mock.calls.length;
    runFrames(REST);
    // At rest it is sent once more (main keeps the box in the window's units, so a zoom that landed meanwhile is applied) and then stops.
    expect(place.mock.calls.length).toBe(during + 1);
    expect(last()).toEqual({ x: 600, y: 120, width: 500, height: 700 });
    runFrames(REST);
    expect(place.mock.calls.length).toBe(during + 1);
    expect(frames.length).toBe(0);
  });

  it('a slide somewhere else in the app starts no watch', () => {
    const { place } = mount();
    runFrames(REST);
    place.mockClear();
    const other = document.createElement('div');
    document.body.append(other);
    fireEvent(other, new Event('transitionend', { bubbles: true }));
    runFrames(REST);
    expect(place).not.toHaveBeenCalled();
    other.remove();
  });

  it('the window changes size or zoom: the box is read again at once and once more when it has come to rest', () => {
    const { place, last } = mount();
    runFrames(REST);
    place.mockClear();
    rect = { x: 520, y: 104, width: 434, height: 608 }; // the layout the new zoom gives
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(last()).toEqual({ x: 520, y: 104, width: 434, height: 608 });
    // The zoom lands in the layout a frame after the event that announced it.
    rect = { x: 452, y: 90, width: 378, height: 529 };
    runFrames(REST);
    expect(last()).toEqual({ x: 452, y: 90, width: 378, height: 529 });
  });

  it('a layout that never rests stops being watched at the cap', () => {
    const { place } = mount();
    place.mockClear();
    for (let i = 0; i < BROWSER.placeSettleMaxFrames + 20; i++) { rect = { ...rect, x: 600 + (i % 2) }; runFrames(1); }
    expect(frames.length).toBe(0);
    expect(place.mock.calls.length).toBeLessThanOrEqual(BROWSER.placeSettleMaxFrames + 3);
  });

  it('gone from the page: the page is hidden', () => {
    const { last, unmount } = mount();
    unmount();
    expect(last()).toBeNull();
  });
});
