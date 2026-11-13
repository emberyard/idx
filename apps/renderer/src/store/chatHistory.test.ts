import { describe, expect, it } from 'vitest';
import { CHAT_HISTORY } from '#config';
import { layoutFromWire, layoutToWire } from '../host/client';
import { EMPTY_CHAT_HISTORY, historyFromSaved, moveTo, pushPlace, recordPlace, stepTarget, type ChatHistory } from './chatHistory';

const P = (projectId: string, sessionId: string | null = null) => ({ projectId, sessionId });
const all = () => true;
const build = (...places: ReturnType<typeof P>[]): ChatHistory => places.reduce((h, p) => recordPlace(h, p), EMPTY_CHAT_HISTORY);

describe('IDX-697: chat history trail', () => {
  it('records each new place, ignores the one you are on', () => {
    const h = build(P('p1', 'a'), P('p1', 'a'), P('p1', 'b'));
    expect(h.places).toEqual([P('p1', 'a'), P('p1', 'b')]);
    expect(h.index).toBe(1);
  });
  it('Back and Forward walk the trail without adding to it; a new place cuts off what was ahead', () => {
    let h = build(P('p1', 'a'), P('p1', 'b'), P('p2', 'c'));
    h = moveTo(h, stepTarget(h, -1, all)!.index);
    h = moveTo(h, stepTarget(h, -1, all)!.index);
    expect(h.places[h.index]).toEqual(P('p1', 'a'));
    expect(stepTarget(h, -1, all)).toBeNull();
    expect(stepTarget(h, 1, all)?.place).toEqual(P('p1', 'b'));
    h = recordPlace(h, P('p1', 'z'));
    expect(h.places).toEqual([P('p1', 'a'), P('p1', 'z')]);
    expect(stepTarget(h, 1, all)).toBeNull();
  });
  it('skips places that can no longer open', () => {
    const h = build(P('p1', 'a'), P('p1', 'gone'), P('p1', 'b'));
    expect(stepTarget(h, -1, (p) => p.sessionId !== 'gone')?.place).toEqual(P('p1', 'a'));
    expect(stepTarget(h, -1, () => false)).toBeNull();
  });
  it('is capped: the oldest places fall off', () => {
    let h = EMPTY_CHAT_HISTORY;
    for (let i = 0; i < CHAT_HISTORY.max + 10; i++) h = pushPlace(h, P('p', `s${i}`));
    expect(h.places).toHaveLength(CHAT_HISTORY.max);
    expect(h.places[0]).toEqual(P('p', 's10'));
    expect(h.index).toBe(CHAT_HISTORY.max - 1);
    expect(pushPlace(EMPTY_CHAT_HISTORY, P('p', 'x'), 1).places).toHaveLength(1);
  });
  it('a blank composer that gets its chat is replaced by it, not kept as a stop', () => {
    const h = build(P('p1', 'a'), P('p1', null), P('p1', 'new'));
    expect(h.places).toEqual([P('p1', 'a'), P('p1', 'new')]);
    // but a blank composer you went to from a chat of another project stays
    expect(build(P('p1', 'a'), P('p2', null)).places).toEqual([P('p1', 'a'), P('p2', null)]);
  });
  it('replaces a blank of this project even when it is not the tip', () => {
    let h = pushPlace(build(P('p1', 'a'), P('p1', null)), P('p1', 'b'));
    expect(h.places).toEqual([P('p1', 'a'), P('p1', null), P('p1', 'b')]);
    h = moveTo(h, 1);
    expect(h.places[h.index]).toEqual(P('p1', null));
    h = recordPlace(h, P('p1', 'c'));
    expect(h.places.some((p) => p.projectId === 'p1' && p.sessionId === null)).toBe(false);
  });
  it('reads a saved trail, dropping junk and clamping the index', () => {
    expect(historyFromSaved(undefined)).toBe(EMPTY_CHAT_HISTORY);
    expect(historyFromSaved({ places: 'x' })).toBe(EMPTY_CHAT_HISTORY);
    const h = historyFromSaved({ places: [P('p1', 'a'), { projectId: 3 }, null, { projectId: 'p2', sessionId: '' }], index: 99 });
    expect(h.places).toEqual([P('p1', 'a'), P('p2', null)]);
    expect(h.index).toBe(1);
    const long = historyFromSaved({ places: Array.from({ length: 80 }, (_, i) => P('p', `s${i}`)), index: 79 });
    expect(long.places).toHaveLength(CHAT_HISTORY.max);
    expect(long.places.at(-1)).toEqual(P('p', 's79'));
    expect(long.index).toBe(CHAT_HISTORY.max - 1);
    const junkFirst = historyFromSaved({ places: [{ projectId: 3 }, P('p1', 'A'), P('p1', 'B')], index: 1 });
    expect(junkFirst.places).toEqual([P('p1', 'A'), P('p1', 'B')]);
    expect(junkFirst.index).toBe(0);
  });
  it('survives a window restore: written with the layout and read back', () => {
    const h = build(P('p1', 'a'), P('p2', 'b'));
    const wire = layoutToWire({ sidebarOpen: true, rightPanel: { open: false, tab: 'files' }, chatHistory: h });
    expect(layoutFromWire(JSON.parse(JSON.stringify(wire))).chatHistory).toEqual(h);
    expect(layoutFromWire(undefined).chatHistory).toBeUndefined();
  });
});
