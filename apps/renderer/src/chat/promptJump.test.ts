import { describe, expect, it } from 'vitest';
import { jumpPrompt, pickPrompt } from './promptJump';

describe('ticket 356 pickPrompt', () => {
  const tops = [-900, -400, 10, 300, 800]; // the third is at the edge (within the margin): you are at it
  it('previous: the last prompt above the one you are at; next: the first below it', () => {
    expect(pickPrompt(tops, -1)).toBe(2);
    expect(pickPrompt(tops, 1)).toBe(3);
    expect(pickPrompt([-900, -400], -1)).toBe(1);
  });
  it('nothing further gives null', () => {
    expect(pickPrompt([300, 800], -1)).toBeNull();
    expect(pickPrompt([-900, -400], 1)).toBeNull();
    expect(pickPrompt([], -1)).toBeNull();
  });
});

describe('ticket 356 jumpPrompt', () => {
  function scroller(tops: number[]) {
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 5000 });
    el.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
    for (const t of tops) { const r = document.createElement('div'); r.setAttribute('data-user-row', ''); r.getBoundingClientRect = () => ({ top: t }) as DOMRect; el.append(r); }
    return el;
  }
  it('scrolls the chosen prompt to just under the top edge; at the ends it goes to the top or the bottom', () => {
    const el = scroller([-400, 300]);
    el.scrollTop = 1000;
    expect(jumpPrompt(el, 1)).toBe('prompt');
    expect(el.scrollTop).toBe(1000 + 300 - 24);
    const first = scroller([300]);
    first.scrollTop = 80;
    expect(jumpPrompt(first, -1)).toBe('top');
    expect(first.scrollTop).toBe(0);
    const last = scroller([-300]);
    expect(jumpPrompt(last, 1)).toBe('bottom');
    expect(last.scrollTop).toBe(5000);
  });
});
