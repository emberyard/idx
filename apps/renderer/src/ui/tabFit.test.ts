import { describe, expect, it } from 'vitest';
import { fitMiddle, fitModelName, layoutTabs, TAB, tabKeepsIcon, tabNaturalWidth, tabTextWidth } from './tabFit';

// ticket 1338: an even-width stand-in font (7 px a letter), so widths are exact in a test.
const m = (s: string): number => s.length * 7;
const NAME = 'PaymentSummaryPanel.tsx';

describe('ticket 1338: a name cut in the middle to the width it has', () => {
  for (const tab of [60, 96, 140, 220]) {
    it(`a ${tab} px tab: the cut fills the room, keeps the whole extension, and is never wider than the room`, () => {
      const avail = tabTextWidth(tab, false);
      const cut = fitMiddle(NAME, avail, m);
      expect(m(cut)).toBeLessThanOrEqual(Math.max(avail, m('P….tsx')));
      expect(cut.endsWith('.tsx')).toBe(true);
      if (cut !== NAME) {
        const [head, tail] = cut.split('…') as [string, string];
        expect(NAME.startsWith(head)).toBe(true);
        expect(NAME.endsWith(tail)).toBe(true);
        // It fills the room: one more letter would not fit.
        const stemTail = tail.slice(0, -'.tsx'.length);
        expect(m(`${NAME.slice(0, head.length + 1)}…${NAME.slice(-(stemTail.length + 1 + 4))}`)).toBeGreaterThan(avail);
        expect(Math.abs(head.length - stemTail.length)).toBeLessThanOrEqual(1);
      }
    });
  }
  it('at 96 px a name shows its start, "…", its end and the whole extension; at 220 px a short name shows whole', () => {
    expect(fitMiddle(NAME, tabTextWidth(96, false), m)).toMatch(/^Pa.*….+\.tsx$/);
    expect(fitMiddle('a.ts', tabTextWidth(220, false), m)).toBe('a.ts');
  });
  it('a long extension-less name keeps both ends', () => {
    expect(fitMiddle('4722216a9c0e5b31d8f7a2c4e9b0fb', 70, m)).toMatch(/^4722.*….*b0fb$/);
  });
});

describe('ticket 1338 rule (b): the tab in front keeps its width longest', () => {
  const front = tabNaturalWidth(m('formatCurrency.ts'), true);
  const other = tabNaturalWidth(m('release-notes-winter-sale.md'), false);
  it('with room, every tab is its natural width (capped at the max)', () => {
    expect(layoutTabs([other, front], 1, 10_000, TAB.gap)).toEqual([Math.min(Math.ceil(other), TAB.max), Math.min(Math.ceil(front), TAB.max)]);
  });
  it('short of room, the other tabs level down to the minimum before the front tab shrinks', () => {
    const naturals = [other, other, front, other];
    const room = Math.min(front, TAB.max) + 3 * 150 + 3 * TAB.gap;
    const w = layoutTabs(naturals, 2, room, TAB.gap);
    expect(w[2]).toBe(Math.min(Math.ceil(front), TAB.max));
    expect(w[0]).toBeLessThanOrEqual(150); expect(w[0]).toBeGreaterThanOrEqual(TAB.min);
    expect(w.reduce((a, b) => a + b, 0) + 3 * TAB.gap).toBeLessThanOrEqual(room);
    // Tighter: the others sit at the minimum, and only then the front tab gives way.
    const tight = layoutTabs(naturals, 2, 3 * TAB.min + (TAB.min + 8) + 3 * TAB.gap, TAB.gap);
    expect([tight[0], tight[1], tight[3]]).toEqual([TAB.min, TAB.min, TAB.min]);
    expect(tight[2]).toBeLessThanOrEqual(TAB.min + 8);
    expect(tight[2]).toBeGreaterThanOrEqual(TAB.min);
  });
  it('no tab is ever under the minimum or over the maximum', () => {
    const w = layoutTabs([40, 900, 300], 0, 200, TAB.gap);
    for (const x of w) { expect(x).toBeGreaterThanOrEqual(TAB.min); expect(x).toBeLessThanOrEqual(TAB.max); }
  });
});

describe('a tab at its minimum width keeps a readable name', () => {
  // The squeezed rule of the clip check: a cut name under 64 px reads as squeezed. The tab in front (with its close button) is the tightest.
  it('the tab in front, at the minimum, leaves at least 64 px for its name; the others more', () => {
    expect(tabTextWidth(TAB.min, true)).toBeGreaterThanOrEqual(64);
    expect(tabTextWidth(TAB.min, false)).toBeGreaterThanOrEqual(64);
  });
});

describe('ticket 1551: a row too short for one tab keeps the name, not the icon', () => {
  it('the icon goes only when the measured room is under the tab minimum', () => {
    expect(tabKeepsIcon(TAB.min - 1)).toBe(false);
    expect(tabKeepsIcon(TAB.min)).toBe(true);
    expect(tabKeepsIcon(400)).toBe(true);
    expect(tabKeepsIcon(0)).toBe(true); // not measured yet
  });
});

describe('ticket 1824: the harness word goes first from a model name', () => {
  it('"Gemini 4 Neon" beside a Gemini chip shows "4 Neon", not "G…emini 4 Neon" or "Gemini… Neon"', () => {
    expect(fitModelName('Gemini 4 Neon', 7 * 7, m, 'Gemini')).toBe('4 Neon');
    expect(fitModelName('Gemini 4 Neon', 13 * 7, m, 'Gemini')).toBe('Gemini 4 Neon');
    expect(fitModelName('Opus 5.5', 4 * 7, m, 'Gemini')).toBe(fitModelName('Opus 5.5', 4 * 7, m));
  });
});
