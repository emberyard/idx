import { GROUPS, LAYOUT } from '#config';
import { describe, expect, it } from 'vitest';
import { type ColumnsState, columnsFromSaved, columnsToSaved, reconcileColumns, withoutColumn } from './columns';
import { addChat, arrangeChats, arranged, basePlace, fits, insertLeaf, leafCount, moveChat, type Place, placeBoxes, placeChatAt, placeFromSaved, removeLeaf, shownPlace, withSizes } from './placement';

const wide = { width: 2200, height: 1200 };
const row = (...kids: Place[]): Place => ({ dir: 'row', kids, sizes: kids.map(() => 1) });
const col = (...kids: Place[]): Place => ({ dir: 'col', kids, sizes: kids.map(() => 1) });
const cols = (slots: (string | null)[], place?: Place, focus = 0): ColumnsState => ({ slots, focus, ...(place ? { place } : {}) });
const ok = (r: unknown): ColumnsState => { expect(typeof r).toBe('object'); return r as ColumnsState; };

describe('placing chats', () => {
  it('each edge of a chat: the new one stands there and takes the focus', () => {
    const one = cols(['a']);
    expect(placeChatAt(one, wide, 'b', 0, 'right')).toEqual({ slots: ['a', 'b'], focus: 1, place: row('chat', 'chat') });
    expect(placeChatAt(one, wide, 'b', 0, 'left')).toEqual({ slots: ['b', 'a'], focus: 0, place: row('chat', 'chat') });
    expect(placeChatAt(one, wide, 'b', 0, 'top')).toEqual({ slots: ['b', 'a'], focus: 0, place: col('chat', 'chat') });
    expect(placeChatAt(one, wide, 'b', 0, 'bottom')).toEqual({ slots: ['a', 'b'], focus: 1, place: col('chat', 'chat') });
  });
  it('under one chat of a plain row only that chat is split; beside it, it joins the row with half of its room', () => {
    const r = ok(placeChatAt(cols(['a', 'b']), wide, 'c', 0, 'bottom'));
    expect(r).toEqual({ slots: ['a', 'c', 'b'], focus: 1, place: row(col('chat', 'chat'), 'chat') });
    expect(insertLeaf(row('chat', 'chat'), 1, 'right')).toEqual({ dir: 'row', kids: ['chat', 'chat', 'chat'], sizes: [0.5, 0.25, 0.25].map((x) => x * 2) });
  });
  it('an open chat moves (it is never there twice), from either side', () => {
    const start = cols(['a', 'b', 'c'], row('chat', col('chat', 'chat')));
    const r = ok(placeChatAt(start, wide, 'a', 2, 'bottom'));
    expect(r.slots).toEqual(['b', 'c', 'a']); expect(r.focus).toBe(2); expect(leafCount(r.place!)).toBe(3);
    expect(ok(placeChatAt(start, wide, 'c', 0, 'left')).slots).toEqual(['c', 'a', 'b']);
  });
  it('the middle swaps two open chats and opens another one in place; the layout stays', () => {
    const p = row('chat', col('chat', 'chat'));
    expect(placeChatAt(cols(['a', 'b', 'c'], p), wide, 'a', 2, 'middle')).toEqual({ slots: ['c', 'b', 'a'], focus: 2, place: p });
    expect(placeChatAt(cols(['a', 'b', 'c'], p), wide, 'd', 1, 'middle')).toEqual({ slots: ['a', 'd', 'c'], focus: 1, place: p });
    expect(placeChatAt(cols(['a', 'b']), wide, 'b', 0, 'middle')).toEqual({ slots: ['b', 'a'], focus: 0 });
  });
  it('refuses: on itself, with no room, past the most one window shows', () => {
    expect(placeChatAt(cols(['a', 'b']), wide, 'a', 0, 'left')).toBe('same');
    expect(placeChatAt(cols(['a']), { width: 2 * GROUPS.placedMinWidth - 1, height: 900 }, 'b', 0, 'right')).toBe('noRoom');
    expect(placeChatAt(cols(['a']), { width: 900, height: 2 * GROUPS.chatMinHeight - 1 }, 'b', 0, 'bottom')).toBe('noRoom');
    expect(placeChatAt(cols(Array.from({ length: LAYOUT.columns.max }, (_, i) => `x${i}`)), { width: 9000, height: 3000 }, 'n', 0, 'right')).toBe('tooMany');
  });
  it('taking a chat out leaves no empty split', () => {
    expect(removeLeaf(row('chat', col('chat', 'chat')), 1)).toEqual(row('chat', 'chat'));
    expect(removeLeaf(col('chat', 'chat'), 0)).toBe('chat');
    expect(removeLeaf('chat', 0)).toBeNull();
  });
});

describe('boxes', () => {
  it('fill the area exactly with no overlap, whatever the layout; dividers keep the minimums', () => {
    const shapes: Place[] = [arranged(5, 'grid'), row('chat', col('chat', row('chat', 'chat'), 'chat')), col(row('chat', 'chat', 'chat'), 'chat')];
    for (const area of [{ width: 2317, height: 1203 }, { width: 1963, height: 991 }]) for (const p of shapes) {
      const { boxes, overflow } = placeBoxes(p, area);
      expect(overflow).toBe(false);
      expect(boxes).toHaveLength(leafCount(p));
      expect(boxes.reduce((n, b) => n + b.width * b.height, 0)).toBe(area.width * area.height);
      boxes.forEach((a, i) => {
        expect(a.width).toBeGreaterThanOrEqual(GROUPS.placedMinWidth); expect(a.height).toBeGreaterThanOrEqual(GROUPS.chatMinHeight);
        boxes.slice(i + 1).forEach((b) => expect(a.left + a.width <= b.left || b.left + b.width <= a.left || a.top + a.height <= b.top || b.top + b.height <= a.top).toBe(true));
      });
    }
    const wider = withSizes(shapes[1]!, [1], [5, 1, 1]);
    expect(placeBoxes(wider, { width: 2317, height: 1203 }).boxes[1]!.height).toBeGreaterThan(600);
  });
  it('a window too small for the layout shows rows that fit across; the saved layout is not changed', () => {
    const p = arranged(4, 'row');
    expect(fits(p, { width: 1020, height: 860 })).toBe(false);
    expect(shownPlace(p, { width: 1020, height: 860 })).toEqual(col(row('chat', 'chat'), row('chat', 'chat')));
    expect(shownPlace(p, wide)).toBe(p);
  });
  it('a plain row is read as the row it is, with its dragged widths', () => {
    expect(basePlace({ slots: ['a', 'b'], focus: 0, weights: [2, 1] }, wide)).toEqual({ dir: 'row', kids: ['chat', 'chat'], sizes: [2, 1] });
  });
});

describe('without the mouse', () => {
  it('arrange offers only shapes that fit and are not there already', () => {
    const c = cols(['a', 'b', 'c', 'd', 'e']);
    expect(arrangeChats(c, { width: 1700, height: 900 }, 'row')).toBeNull();
    expect(arrangeChats(c, { width: 1700, height: 900 }, 'grid')?.place).toEqual(arranged(5, 'grid'));
    expect(arrangeChats(cols(['a', 'b'], row('chat', 'chat')), wide, 'row')).toBeNull();
  });
  it('move: swaps with the chat on that side, else takes that whole side; null when it is there', () => {
    const grid = cols(['a', 'b', 'c', 'd'], arranged(4, 'grid'));
    expect(moveChat(grid, wide, 0, 'bottom')).toMatchObject({ slots: ['c', 'b', 'a', 'd'], focus: 2 });
    expect(moveChat(grid, wide, 3, 'left')).toMatchObject({ slots: ['a', 'b', 'd', 'c'], focus: 2 });
    const down = moveChat(cols(['a', 'b', 'c']), wide, 0, 'bottom')!;
    expect(down.slots).toEqual(['b', 'c', 'a']);
    expect(down.place).toMatchObject({ dir: 'col', kids: [row('chat', 'chat'), 'chat'] });
    expect(moveChat(down, wide, 2, 'bottom')).toBeNull();
    expect(moveChat(cols(['a', 'b']), wide, 0, 'left')).toBeNull();
  });
  it('one more chat goes where there is room, and with none takes the place of the farthest one', () => {
    expect(addChat(cols(['a', 'b'], row('chat', 'chat')), { width: 1000, height: 900 }, 'c')).toMatchObject({ slots: ['a', 'c', 'b'], focus: 1 });
    expect(addChat(cols(['a', 'b'], row('chat', 'chat')), { width: 900, height: 400 }, 'c')).toEqual(cols(['a', 'c'], row('chat', 'chat'), 1));
  });
});

describe('kept with the slots, and saved', () => {
  const p = row('chat', col('chat', 'chat'));
  it('a chat that closes or goes away takes its place with it; a chat opened in the focused slot keeps the layout', () => {
    expect(withoutColumn(cols(['a', 'b', 'c'], p), 1)).toEqual(cols(['a', 'c'], row('chat', 'chat')));
    expect(reconcileColumns(cols(['a', 'b', 'c'], p), 'a', (id) => id !== 'c')).toEqual(cols(['a', 'b'], row('chat', 'chat')));
    expect(reconcileColumns(cols(['a', 'b', 'c'], p), 'z', () => true)).toEqual(cols(['z', 'b', 'c'], p));
  });
  it('a filled view ends when another chat takes the focus, and stays when its new chat gets its id', () => {
    expect(reconcileColumns({ ...cols(['a', 'b'], row('chat', 'chat')), full: true }, 'b', null).full).toBeUndefined();
    expect(reconcileColumns({ ...cols([null, 'b'], row('chat', 'chat')), full: true }, 'n', null).full).toBe(true);
  });
  it('survives a save; the filled view is not saved; the old fields an older build reads are all there', () => {
    const saved = JSON.parse(JSON.stringify(columnsToSaved({ p1: { ...cols(['a', 'b', 'c'], p, 2), full: true } })));
    expect(saved.p1).toEqual({ slots: ['a', 'b', 'c'], focus: 2, place: p });
    expect(columnsFromSaved(saved, ['p1']).p1).toEqual(cols(['a', 'b', 'c'], p, 2));
  });
  it('a broken saved tree is dropped and the chats stay as a plain row', () => {
    for (const bad of [null, 'chat', { dir: 'x', kids: ['chat', 'chat'], sizes: [1, 1] }, { dir: 'row', kids: ['chat', 'chat'], sizes: [1, 0] }, { dir: 'row', kids: ['chat'], sizes: [1] }, { dir: 'row', kids: ['chat', 7], sizes: [1, 1] }, arranged(3, 'row')]) expect(placeFromSaved(bad, 2)).toBeUndefined();
    let deep: unknown = 'chat'; for (let i = 0; i < 50; i++) deep = { dir: i % 2 ? 'row' : 'col', kids: ['chat', deep], sizes: [1, 1] };
    expect(placeFromSaved(deep, 51)).toBeUndefined();
    expect(columnsFromSaved({ p1: { slots: ['a', 'b'], focus: 0, place: { dir: 'row' } } }, ['p1']).p1).toEqual(cols(['a', 'b']));
  });
});
