import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * ticket 1402 (owner: "Op…5.5 · Claud…" with plenty of room). Measured in the real app (live:claudeaccts, 2560 and 1440 wide): the model
 * name's box was 47.05 px, "Claude" draws 47.05 px, yet the chip read "Cl…de", because the room was read from `clientWidth`, which rounds
 * 47.05 down to 47. A text that fits exactly is never cut; one that really runs past its box still is.
 */
// The text is measured on a canvas outside jsdom: a fake one that draws "Claude" 47.05 px wide (the real app's number).
Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (fit test)', configurable: true });
const fakeCtx = { font: '', letterSpacing: '0px', measureText: (s: string) => ({ width: s === 'Claude' ? 47.05 : s.length * 7.5 }) };
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeCtx as never);
const { ModelName } = await import('./ModelName');
const { MiddleText } = await import('./MiddleText');

let boxW = 47.05;
const textW = (el: Element): number => (el.textContent === 'Claude' ? 47.05 : (el.textContent ?? '').length * 7.5);
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeCtx as never);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.hasAttribute('data-model-name') || this.hasAttribute('data-middle-cut') || this.className.includes('overflow-hidden') ? Math.floor(boxW) : 0; });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const w = this.className.includes('overflow-hidden') ? boxW : textW(this);
    return { width: w, height: 16, top: 0, left: 0, right: w, bottom: 16, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
});
afterEach(() => { boxW = 47.05; });

describe('ticket 1402 a name that fits exactly is never cut', () => {
  it('ModelName: "Claude" in a 47.05 px box (clientWidth 47) stays whole', () => {
    const { container } = render(<ModelName text="Claude" />);
    expect(container.querySelector('[data-middle-text]')?.textContent).toBe('Claude');
    expect(container.querySelector('[data-middle-cut]')).toBeNull();
  });
  it('ModelName: a text half a pixel past its box is cut (no letter is ever clipped)', () => {
    boxW = 46.55;
    const { container } = render(<ModelName text="Claude" />);
    expect(container.querySelector('[data-middle-cut]')).not.toBeNull();
  });
  it('MiddleText: a text half a pixel past its box is cut', () => {
    boxW = 46.55;
    const { container } = render(<MiddleText text="Claude" />);
    expect(container.querySelector('[data-middle-cut]')).not.toBeNull();
  });
  it('ModelName: a box really too narrow still cuts', () => {
    boxW = 30.4;
    const { container } = render(<ModelName text="Claude" />);
    expect(container.querySelector('[data-middle-cut]')).not.toBeNull();
  });
  it('MiddleText: the same exact fit stays whole', () => {
    const { container } = render(<MiddleText text="Claude" />);
    expect(container.querySelector('[data-middle-cut]')).toBeNull();
  });
});
