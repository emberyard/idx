import { GROUPS, PANES } from '#config';
import { describe, expect, it } from 'vitest';
import { dragGroupWeights, minOf, planRow, shareWidths, splitGroup } from './groupBudget';

const o = { chatMin: GROUPS.chatMin, detailsPx: PANES.detailsRowWidth, paneMin: GROUPS.paneMin, chatIdeal: GROUPS.chatIdeal, colIdeal: PANES.colIdeal };
const full = { details: true, panes: true };
const panesOnly = { details: false, panes: true };
const detailsOnly = { details: true, panes: false };
const none = { details: false, panes: false };

/** The row widths at the owner's window sizes, after the sidebar (CSS px). */
const ROW = { w2560: 2560 - 320, w2226: 2226 - 320, w1440: 1440 - 280, min: 720 - 56 };

describe('chat group minimums', () => {
  it('the minimums are the owner\'s: chat 480, Details 300, pane area 360; a group\'s minimum is the sum of what it has open', () => {
    expect([GROUPS.chatMin, PANES.detailsRowWidth, GROUPS.paneMin]).toEqual([480, 300, 360]);
    expect(minOf(none, o)).toBe(480);
    expect(minOf(detailsOnly, o)).toBe(780);
    expect(minOf(panesOnly, o)).toBe(841);
    expect(minOf(full, o)).toBe(1141);
  });

  it('two chats with everything open do not fit at 2560 (2 x 1141 needs 2282, the row has 2240): the row scrolls, every region keeps its minimum', () => {
    const r = planRow(ROW.w2226, [full, full], 0, o);
    expect(r.overflow).toBe(true);
    for (const g of r.groups) { expect(g.chat).toBeGreaterThanOrEqual(480); expect(g.panes).toBeGreaterThanOrEqual(300 + 360); expect(g.width).toBeGreaterThanOrEqual(1141); }
    expect(r.width).toBeGreaterThan(ROW.w2226);
  });

  it('a row that fits shares the extra and fills exactly, nothing under its minimum', () => {
    const r = planRow(2500, [full, full], 0, o);
    expect(r.overflow).toBe(false);
    expect(r.groups.reduce((n, g) => n + g.width, 0)).toBe(2500);
    for (const g of r.groups) { expect(g.chat).toBeGreaterThanOrEqual(480); expect(g.panes).toBeGreaterThanOrEqual(661); expect(g.chat + g.panes).toBe(g.width); }
  });

  it('nothing is ever squeezed at any window width, with any mix of what is open', () => {
    const mixes = [[full, full], [full, none], [panesOnly, detailsOnly, full], [full, full, full]];
    for (const total of [600, 900, 1100, 1440, 1900, 2240, 3000]) {
      for (const needs of mixes) {
        const r = planRow(total, needs, 0, o);
        r.groups.forEach((g, i) => {
          expect(g.width, `${total}/${i}`).toBeGreaterThanOrEqual(minOf(needs[i]!, o));
          expect(g.chat).toBeGreaterThanOrEqual(480);
          if (needs[i]!.panes) expect(g.panes - (needs[i]!.details ? 300 : 0)).toBeGreaterThanOrEqual(361);
          expect(g.chat + g.panes).toBe(g.width);
        });
        expect(r.overflow).toBe(needs.reduce((a, n) => a + minOf(n, o), 0) > total);
      }
    }
  });

  it('a chat with Details only gives the rest to the chat', () => {
    const r = splitGroup(1200, detailsOnly, o);
    expect(r.panes).toBe(300);
    expect(r.chat).toBe(900);
  });

  it('two chats without panes at the minimum window scroll rather than go under the chat minimum', () => {
    const r = planRow(ROW.min, [none, none], 0, o);
    expect(r.overflow).toBe(true);
    expect(r.groups.map((g) => g.width)).toEqual([480, 480]);
  });

  it('dragged weights are followed, and a group they would push under its minimum is held there', () => {
    expect(shareWidths(1000, [430, 430], [1, 1])).toEqual([500, 500]);
    expect(shareWidths(1000, [430, 430], [9, 1])).toEqual([570, 430]);
    const w = dragGroupWeights([600, 600], [430, 430], 0, 100);
    expect(w).toEqual([430, 770]);
  });
});
