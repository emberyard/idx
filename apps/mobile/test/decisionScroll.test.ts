import { describe, expect, it } from '@jest/globals';
import { decisionScroll } from '../src/screens/decisionScroll';

const base = { padBottom: 16, margin: 12 };

describe('where the thread scrolls to a decision', () => {
  it('shows the end when the whole card fits the view', () => {
    expect(decisionScroll({ ...base, contentH: 2000, viewH: 700, footerH: 400, cardY: 100, cardH: 300 })).toEqual({ kind: 'end' });
  });

  it('shows the card TOP when the card is taller than the view (iPhone SE with a long command)', () => {
    // card top inside the content = 2000 - 16 - 640 + 120 = 1464; keep 12 pt of air above it.
    expect(decisionScroll({ ...base, contentH: 2000, viewH: 400, footerH: 640, cardY: 120, cardH: 520 })).toEqual({ kind: 'offset', y: 1452 });
  });

  it('never scrolls above the start', () => {
    expect(decisionScroll({ ...base, contentH: 600, viewH: 300, footerH: 600, cardY: 0, cardH: 590 })).toEqual({ kind: 'offset', y: 0 });
  });

  it('a card that fits only without its air still counts as not fitting, so its top is kept', () => {
    expect(decisionScroll({ ...base, contentH: 1500, viewH: 400, footerH: 500, cardY: 50, cardH: 395 }).kind).toBe('offset');
  });
});
