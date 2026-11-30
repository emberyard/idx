import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import {
  plainPreview, bulkPlan, EMPTY_SELECTION, filterChats, filterCounts, keepShown, listChats, liveItems, NO_PROJECT, selectAll, selectRange, toggleOne, toItem,
} from './allChats';

const now = 1_800_000_000_000;
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }),
  p2: makeProject({ id: 'p2', name: 'billing', kind: 'repo' }),
  q1: makeProject({ id: 'q1', name: 'hi', kind: 'sandbox' }),
  gone: makeProject({ id: 'gone', name: 'old', kind: 'repo', archived: true }),
};
const s = (id: string, projectId: string, title: string, min: number, o: Parameters<typeof makeSession>[0] = {}) =>
  makeSession({ id, projectId, title, titleSource: 'user', createdAt: now - min * 60_000 - 1, lastEventAt: now - min * 60_000, lastActivityAt: now - min * 60_000, ...o });
const sessions = {
  a: s('a', 'p1', 'Fix login', 5),
  b: s('b', 'p1', 'Add billing export', 1, { status: 'working' }),
  c: s('c', 'p2', 'Zebra stripes', 30, { pinned: true, preview: 'make the table rows striped' }),
  d: s('d', 'p2', 'Approve deploy', 60),
  e: s('e', 'q1', 'hi', 2),
  t: s('t', 'p1', 'terminal', 1, { kind: 'shell' }),
  x: s('x', 'p1', 'Archived one', 1, { archived: true }),
  y: s('y', 'p1', 'Being archived', 1),
  z: s('z', 'gone', 'In an archived project', 1),
};
const waiting = new Set(['d']);
const items = liveItems({ sessions, projects, pendingArchive: { y: true }, profiles: [] }, waiting, new Set(['a']));
const ids = (list: { id: string }[]) => list.map((c) => c.id);
const q = { filter: 'all' as const, projectId: null, agent: null, query: '' };

describe('ticket 1264 All chats: what is listed', () => {
  it('every chat in every project, never a terminal, an archived chat, one being archived or one in an archived project', () => {
    expect(ids(items).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(items.find((c) => c.id === 'e')).toMatchObject({ quick: true, projectName: 'No project' });
    expect(items.find((c) => c.id === 'a')).toMatchObject({ settled: true, waiting: false });
  });
  it('sorts by latest activity first (default), by name, by project (no project last)', () => {
    expect(ids(listChats(items, q, 'recent'))).toEqual(['b', 'e', 'a', 'c', 'd']);
    expect(ids(listChats(items, q, 'name'))).toEqual(['b', 'd', 'a', 'e', 'c']);
    expect(ids(listChats(items, q, 'project'))).toEqual(['c', 'd', 'b', 'a', 'e']);
  });
  it('filters: Active = working or waiting; Needs you; Pinned; Settled; Archived lists archived chats only', () => {
    expect(ids(filterChats(items, { ...q, filter: 'active' })).sort()).toEqual(['b', 'd']);
    expect(ids(filterChats(items, { ...q, filter: 'needsYou' }))).toEqual(['d']);
    expect(ids(filterChats(items, { ...q, filter: 'pinned' }))).toEqual(['c']);
    expect(ids(filterChats(items, { ...q, filter: 'settled' }))).toEqual(['a']);
    expect(filterChats(items, { ...q, filter: 'archived' })).toEqual([]);
    const archived = [toItem(sessions.x, projects.p1, waiting, [])];
    expect(ids(filterChats(archived, { ...q, filter: 'archived' }))).toEqual(['x']);
    expect(filterChats(archived, q)).toEqual([]);
  });
  it('the project filter (one project, or No project) and the CLI filter narrow the list and the counts', () => {
    expect(ids(filterChats(items, { ...q, projectId: 'p2' })).sort()).toEqual(['c', 'd']);
    expect(ids(filterChats(items, { ...q, projectId: NO_PROJECT }))).toEqual(['e']);
    expect(filterChats(items, { ...q, agent: 'gemini' })).toEqual([]);
    expect(filterCounts(items, 'p2', null)).toMatchObject({ all: 2, active: 1, needsYou: 1, pinned: 1, settled: 0 });
  });
  it('search: every word must match, in the title, project, first message or CLI; a message hit from the index counts too', () => {
    expect(ids(filterChats(items, { ...q, query: 'billing' })).sort()).toEqual(['b', 'c', 'd']); // b by title, c and d by project
    expect(ids(filterChats(items, { ...q, query: 'striped rows' }))).toEqual(['c']);
    expect(ids(filterChats(items, { ...q, query: 'nothing here' }))).toEqual([]);
    expect(ids(filterChats(items, { ...q, query: 'nothing here', hits: new Map([['a', '…nothing here…']]) }))).toEqual(['a']);
  });
});

describe('ticket 1264 All chats: select many', () => {
  const order = ['b', 'e', 'a', 'c', 'd'];
  it('a click toggles one and sets the anchor; Shift-click adds the range from the anchor; ⌘A all, again none', () => {
    let sel = toggleOne(EMPTY_SELECTION, 'e');
    sel = selectRange(sel, order, 'c');
    expect([...sel.ids].sort()).toEqual(['a', 'c', 'e']);
    expect(sel.anchor).toBe('e');
    sel = toggleOne(sel, 'a');
    expect([...sel.ids].sort()).toEqual(['c', 'e']);
    expect([...selectAll(sel, order).ids].sort()).toEqual([...order].sort());
    expect(selectAll(selectAll(sel, order), order).ids.size).toBe(0);
    expect([...selectRange(EMPTY_SELECTION, order, 'a').ids]).toEqual(['a']); // no anchor: just that one
  });
  it('a filter change keeps only the chats still shown (never acts on rows you cannot see)', () => {
    const sel = selectAll(EMPTY_SELECTION, order);
    expect([...keepShown(sel, ['a', 'c']).ids].sort()).toEqual(['a', 'c']);
    expect(keepShown(sel, order)).toBe(sel);
  });
  it('the bulk plan: pin the unpinned, unpin the pinned, archive all but working chats (counted), restore archived ones', () => {
    const plan = bulkPlan(items, new Set(['a', 'b', 'c']));
    expect(plan).toEqual({ pin: ['a', 'b'], unpin: ['c'], archive: ['a', 'c'], restore: [], workingLeft: 1 });
    const archived = [toItem(sessions.x, projects.p1, waiting, [])];
    expect(bulkPlan(archived, new Set(['x']))).toEqual({ pin: [], unpin: [], archive: [], restore: ['x'], workingLeft: 0 });
  });
});

describe('ticket 1264 preview text', () => {
  it('shows a message as plain text (sweep D43)', () => {
    expect(plainPreview('## Different weights, same machine\n\n**Bold** and `code` and [a link](https://x.y)\n```ts\nconst a = 1;\n```')).toBe('Different weights, same machine\n\nBold and code and a link\n\nconst a = 1;');
  });
});
