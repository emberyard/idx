import { describe, expect, it } from 'vitest';
import type { RecallHit } from '../host/rpc';
import { makeProject, makeSession } from '../test/fixtures';
import { filterCounts, listChats, liveItems, plainPreview, toOutsideItem } from './allChats';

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
const st = { sessions, projects, pendingArchive: { y: true }, profiles: [] };
const items = liveItems(st, waiting);
const hit = (id: string, over: Partial<RecallHit> = {}): RecallHit => ({
  id, cli: 'claude', nativeId: `n-${id}`, title: `Outside ${id}`, folder: '/code/idx', startedAt: now - 9e6, updatedAt: now - 3 * 60_000, agent: false,
  seq: 0, role: 'user', snippet: 'first words', matches: [], hits: 0, ts: 0, repeats: [], ...over,
});
const ids = (list: { id: string }[]) => list.map((c) => c.id);

describe('ticket 1580 All chats: what is listed', () => {
  it('every chat in every project, never a terminal, an archived chat, one being archived or one in an archived project; one project when asked', () => {
    expect(ids(items).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(ids(liveItems(st, waiting, 'p2')).sort()).toEqual(['c', 'd']);
    expect(items.find((c) => c.id === 'e')).toMatchObject({ quick: true, projectName: 'No project', kind: 'app' });
  });
  it('the line under a title is the summary or the stored preview, and nothing when there is none (never invented)', () => {
    expect(items.find((c) => c.id === 'c')?.summary).toBe('make the table rows striped');
    expect(items.find((c) => c.id === 'a')?.summary).toBe('');
    expect(toOutsideItem(hit('1')).summary).toBe('');
  });
  it('an outside chat is marked outside, carries its CLI and folder, and is newest-first among the rest', () => {
    const o = toOutsideItem(hit('1'));
    expect(o).toMatchObject({ kind: 'outside', agent: 'claude', projectName: 'idx', pinned: false, waiting: false });
    expect(ids(listChats([...items, o], { filter: 'all', query: '' }))).toEqual(['b', 'e', 'outside:1', 'a', 'c', 'd']);
  });
  it('filters: In the app, Outside, Needs you, Pinned', () => {
    const all = [...items, toOutsideItem(hit('1'))];
    expect(ids(listChats(all, { filter: 'app', query: '' })).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(ids(listChats(all, { filter: 'outside', query: '' }))).toEqual(['outside:1']);
    expect(ids(listChats(all, { filter: 'needsYou', query: '' }))).toEqual(['d']);
    expect(ids(listChats(all, { filter: 'pinned', query: '' }))).toEqual(['c']);
  });
  it('search: every word must match in the title, the one line of what the chat did or the project name', () => {
    expect(ids(listChats(items, { filter: 'all', query: 'billing export' }))).toEqual(['b']);
    expect(ids(listChats(items, { filter: 'all', query: 'striped rows' }))).toEqual(['c']);
    expect(listChats(items, { filter: 'all', query: 'nothing here' })).toEqual([]);
  });
  it('IDX-1711: a project name finds that project\'s chats, newest first, its tab open or closed', () => {
    expect(ids(listChats(items, { filter: 'all', query: 'billing' }))).toEqual(['b', 'c', 'd']);
    expect(items.find((c) => c.id === 'c')).toMatchObject({ projectName: 'billing' });
  });
  it('the pills count what the list shows; the index count stands in for outside chats not read yet', () => {
    const all = [...items, toOutsideItem(hit('1'))];
    expect(filterCounts(all)).toEqual({ all: 6, app: 5, outside: 1, needsYou: 1, pinned: 1 });
    expect(filterCounts(all, '', 35)).toEqual({ all: 40, app: 5, outside: 35, needsYou: 1, pinned: 1 });
    expect(filterCounts(all, 'export', 35)).toMatchObject({ all: 1, outside: 0 });
  });
});

describe('ticket 1264 preview text', () => {
  it('shows a message as plain text (sweep D43)', () => {
    expect(plainPreview('## Different weights, same machine\n\n**Bold** and `code` and [a link](https://x.y)\n```ts\nconst a = 1;\n```')).toBe('Different weights, same machine\n\nBold and code and a link\n\nconst a = 1;');
  });
});
