import { GROUPS, PANES } from '#config';
import { describe, expect, it } from 'vitest';
import { dragGroupWeights, foldCols, planRow, shareWidths, splitGroup } from './groupBudget';

const o = { chatMin: GROUPS.chatMin, paneMin: GROUPS.paneMin, chatIdeal: GROUPS.chatIdeal, colIdeal: PANES.colIdeal, infoIdeal: PANES.infoIdeal };
const tool = (cols: number) => ({ cols, infoFirst: false });
const details = { cols: 1, infoFirst: true };
const none = { cols: 0, infoFirst: false };

/** The row widths at the owner's window sizes, after the sidebar (CSS px). */
const ROW = { w2226: 2226 - 320, w1920: 1920 - 280, w1440: 1440 - 280, min: 720 - 56 };

describe('ticket 1273 chat group budget', () => {
  it('two chats each with a browser at 2226: five regions, nothing under its minimum, the row fills exactly', () => {
    const r = planRow(ROW.w2226, [tool(1), tool(1)], 0, o);
    expect(r.overflow).toBe(false);
    expect(r.groups.map((g) => g.cols)).toEqual([1, 1]);
    expect(r.groups.reduce((n, g) => n + g.width, 0)).toBe(ROW.w2226);
    for (const g of r.groups) { expect(g.chat).toBeGreaterThanOrEqual(GROUPS.chatMin); expect(g.panes).toBeGreaterThanOrEqual(GROUPS.paneMin); expect(g.chat + g.panes).toBe(g.width); }
  });

  it('a chat with Details only gives the rest to the chat (Details stays a reading strip)', () => {
    const r = planRow(ROW.w2226, [details, tool(1)], 1, o);
    expect(r.groups[0]!.panes).toBe(Math.max(PANES.infoIdeal, GROUPS.paneMin));
    expect(r.groups[0]!.chat).toBeGreaterThan(r.groups[0]!.panes);
  });

  it('two chats with two pane columns each at 1920: columns fold into tabs, the group away from the focus first, until the row fits', () => {
    expect(foldCols(ROW.w1920 + GROUPS.paneMin, [tool(2), tool(2)], 0, o)).toEqual([2, 1]);
    const r = planRow(ROW.w1920, [tool(2), tool(2)], 0, o);
    expect(r.groups.map((g) => g.cols)).toEqual([1, 1]);
    expect(r.overflow).toBe(false);
    expect(r.groups.every((g) => g.chat >= GROUPS.chatMin)).toBe(true);
  });

  it('three chats with a pane each at 2226 do not fit side by side: the row scrolls, every chat keeps its minimum', () => {
    const r = planRow(ROW.w2226, [tool(1), details, tool(1)], 1, o);
    expect(r.overflow).toBe(true);
    expect(r.groups.every((g) => g.chat >= GROUPS.chatMin && g.panes >= GROUPS.paneMin)).toBe(true);
  });

  it('four chats with panes at 1440: everything folds to one pane column, then the row scrolls sideways; nothing is crushed', () => {
    const r = planRow(ROW.w1440, [tool(2), tool(1), tool(1), details], 1, o);
    expect(r.groups.every((g) => g.cols <= 1)).toBe(true);
    expect(r.overflow).toBe(true);
    expect(r.width).toBeGreaterThan(ROW.w1440);
    for (const g of r.groups) { expect(g.chat).toBeGreaterThanOrEqual(GROUPS.chatMin); if (g.cols) expect(g.panes).toBeGreaterThanOrEqual(GROUPS.paneMin); }
  });

  it('two chats without panes at the minimum window scroll rather than go under the chat minimum', () => {
    const r = planRow(ROW.min, [none, none], 0, o);
    expect(r.overflow).toBe(true);
    expect(r.groups.map((g) => g.width)).toEqual([GROUPS.chatMin, GROUPS.chatMin]);
  });

  it('dragged weights are followed, and a group they would push under its minimum is held there', () => {
    expect(shareWidths(1000, [430, 430], [1, 1])).toEqual([500, 500]);
    expect(shareWidths(1000, [430, 430], [9, 1])).toEqual([570, 430]);
    const w = dragGroupWeights([600, 600], [430, 430], 0, 100);
    expect(w).toEqual([430, 770]);
  });

  it('inside a group the panes take their ideal and the chat never goes under its minimum', () => {
    const s = splitGroup(GROUPS.chatMin + GROUPS.paneMin, tool(1), 1, o);
    expect(s).toEqual({ chat: GROUPS.chatMin, panes: GROUPS.paneMin });
    expect(splitGroup(800, none, 0, o)).toEqual({ chat: 800, panes: 0 });
  });
});
