import { LAYOUT } from '#config';
import { describe, expect, it } from 'vitest';
import { columnsFromSaved, columnsToSaved, reconcileColumns, visibleSlots, withChatInColumn, withoutColumn } from './columns';
import { columnPlan, dragWeights } from '../shell/layout';

const all = () => true;

describe('ticket 217 chat columns: the model', () => {
  it('the focused slot always shows the chat in front (a sidebar click replaces it in place)', () => {
    const c = reconcileColumns({ slots: ['a', 'b'], focus: 0 }, 'c', all);
    expect(c).toEqual({ slots: ['c', 'b'], focus: 0 });
  });
  it('a chat already in another column takes focus instead of being duplicated or replacing the focused one', () => {
    const c = reconcileColumns({ slots: ['a', 'b'], focus: 0 }, 'b', all);
    expect(c).toEqual({ slots: ['a', 'b'], focus: 1 });
  });
  it('a New chat (draft) takes the focused slot, or focuses the draft column that exists', () => {
    expect(reconcileColumns({ slots: ['a', 'b'], focus: 1 }, null, all)).toEqual({ slots: ['a', null], focus: 1 });
    expect(reconcileColumns({ slots: ['a', null], focus: 0 }, null, all)).toEqual({ slots: ['a', null], focus: 1 });
  });
  it('an archived or popped-out chat leaves its column; the focus follows its slot', () => {
    const valid = (id: string) => id !== 'b';
    expect(reconcileColumns({ slots: ['a', 'b', 'c'], focus: 2 }, 'c', valid)).toEqual({ slots: ['a', 'c'], focus: 1 });
  });
  it('while the chat list is still loading (valid = null) nothing is dropped', () => {
    expect(reconcileColumns({ slots: ['a', 'b'], focus: 0 }, 'a', null)).toEqual({ slots: ['a', 'b'], focus: 0 });
  });
  it('returns the same object when nothing changed (no render loop)', () => {
    const prev = { slots: ['a', 'b'], focus: 1 };
    expect(reconcileColumns(prev, 'b', all)).toBe(prev);
  });
  it('never more than the configured number of columns', () => {
    const c = reconcileColumns({ slots: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], focus: 0 }, 'a', all);
    expect(c.slots.length).toBeLessThanOrEqual(LAYOUT.columns.max);
  });
  it('opening in a column adds it right of the focus and focuses it; a chat already open is only focused', () => {
    expect(withChatInColumn({ slots: ['a'], focus: 0 }, 'b')).toEqual({ slots: ['a', 'b'], focus: 1 });
    expect(withChatInColumn({ slots: ['a', 'b'], focus: 0 }, 'b')).toEqual({ slots: ['a', 'b'], focus: 1 });
    expect(withChatInColumn({ slots: ['a', 'c'], focus: 0 }, 'b')).toEqual({ slots: ['a', 'b', 'c'], focus: 1 });
  });
  it('a full row gives up the column farthest from the focus', () => {
    // ticket 1273: a row holds LAYOUT.columns.perRow chats; a full row gives up the farthest one.
    const full = ['a', 'b', 'c', 'x', 'y'].slice(0, LAYOUT.columns.perRow);
    const r = withChatInColumn({ slots: full, focus: 0 }, 'd');
    expect(r.slots).toHaveLength(LAYOUT.columns.perRow);
    expect(r.slots).toContain('a');
    expect(r.slots).toContain('d');
    expect(r.slots[r.focus]).toBe('d');
    expect(r.slots).not.toContain(full.at(-1));
  });
  it('closing a column moves focus to its neighbour; the last column never closes', () => {
    expect(withoutColumn({ slots: ['a', 'b', 'c'], focus: 1 }, 1)).toEqual({ slots: ['a', 'c'], focus: 1 });
    expect(withoutColumn({ slots: ['a', 'b', 'c'], focus: 2 }, 0)).toEqual({ slots: ['b', 'c'], focus: 1 });
    expect(withoutColumn({ slots: ['a', 'b'], focus: 1 }, 1)).toEqual({ slots: ['a'], focus: 0 });
    const one = { slots: ['a'], focus: 0 };
    expect(withoutColumn(one, 0)).toBe(one);
  });
  it('visible columns: a window of neighbours that always includes the focused one', () => {
    const cols = { slots: ['a', 'b', 'c'], focus: 2 };
    expect(visibleSlots(cols, 3)).toEqual([0, 1, 2]);
    expect(visibleSlots(cols, 2)).toEqual([1, 2]);
    expect(visibleSlots(cols, 1)).toEqual([2]);
    expect(visibleSlots({ slots: ['a', 'b', 'c'], focus: 0 }, 2)).toEqual([0, 1]);
    expect(visibleSlots({ slots: ['a'], focus: 0 }, 3)).toEqual([0]);
  });
  it('saved columns are validated (another build, hand edits) and one column is not saved', () => {
    const saved = columnsFromSaved({ p1: { slots: ['a', null, 'c'], focus: 1, weights: [1, 2, 1] }, p2: { slots: ['x'], focus: 0 }, gone: { slots: ['a', 'b'], focus: 0 }, p3: { slots: 'nope' }, p4: { slots: ['a', 'b'], focus: 9, weights: [0, 1] } }, ['p1', 'p2', 'p3', 'p4']);
    expect(saved).toEqual({ p1: { slots: ['a', null, 'c'], focus: 1, weights: [1, 2, 1] }, p4: { slots: ['a', 'b'], focus: 1 } });
    expect(columnsToSaved({ p1: { slots: ['a'], focus: 0 }, p2: { slots: ['a', 'b'], focus: 0 } })).toEqual({ p2: { slots: ['a', 'b'], focus: 0 } });
  });
});

describe('ticket 217 chat columns: the width plan', () => {
  const { minWidth, railWidth, perRow: max } = LAYOUT.columns;
  it('off, or not measured yet: one column, no rail', () => {
    expect(columnPlan(null, true)).toEqual({ fit: 1, rail: false });
    expect(columnPlan(5000, false)).toEqual({ fit: 1, rail: false });
  });
  it('steps down as the area narrows: three, two, one', () => {
    expect(columnPlan(minWidth * 3 - 1, true).fit).toBe(2);
    expect(columnPlan(minWidth - 1, true).fit).toBe(1);
    expect(columnPlan(minWidth * 2, true).fit).toBe(2);
    expect(columnPlan(minWidth * 9, true).fit).toBe(max);
  });
  it('the rail only takes width that still leaves two readable columns beside it', () => {
    expect(columnPlan(2 * minWidth + railWidth - 1, true, true).rail).toBe(false);
    const p = columnPlan(2 * minWidth + railWidth, true, true);
    expect(p).toEqual({ fit: 2, rail: true });
    expect(columnPlan(3 * minWidth + railWidth, true, true)).toEqual({ fit: 3, rail: true });
  });
  it('without a rail the whole area is for columns', () => {
    expect(columnPlan(3 * minWidth, true)).toEqual({ fit: 3, rail: false });
  });
  it('a divider drag changes only its pair and keeps both columns readable', () => {
    const w = dragWeights([1, 1, 1], [800, 800, 800], 0, 900);
    expect(w[0]! / w[1]!).toBeCloseTo(900 / 700);
    expect(w[2]).toBe(1);
    const clamped = dragWeights([1, 1], [800, 800], 0, 10);
    expect(clamped[0]! / clamped[1]!).toBeCloseTo(minWidth / (1600 - minWidth));
  });
});
