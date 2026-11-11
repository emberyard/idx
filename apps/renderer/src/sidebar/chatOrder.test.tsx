import { describe, expect, it } from 'vitest';
import { DEFAULT_NAV } from '../store/nav';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { adjacentChat, visibleChatIds } from './chatOrder';
import { Sidebar } from './Sidebar';

const now = Date.now();
const state = (chats: Record<string, string[]> = {}) => ({
  recentLoad: { status: 'ready' as const, error: null },
  activeProjectId: 'p1', windowProjectIds: ['p1'], activeSessionByProject: { p1: 'b' },
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/a' }) },
  nav: { ...DEFAULT_NAV, order: { ...DEFAULT_NAV.order, chats } },
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p1', title: 'Alpha', lastEventAt: now }),
    b: makeSession({ id: 'b', projectId: 'p1', title: 'Beta', lastEventAt: now - 1000 }),
    c: makeSession({ id: 'c', projectId: 'p1', title: 'Gamma', lastEventAt: now - 2000, pinned: true }),
    d: makeSession({ id: 'd', projectId: 'p1', title: 'Delta', lastEventAt: now - 3000, status: 'needs_you' }),
    e: makeSession({ id: 'e', projectId: 'p1', title: 'Echo', lastEventAt: now - 4000, archived: true }),
  },
});
const listed = () => [...document.querySelectorAll<HTMLElement>('[data-sidebar-section=this-project] [data-chat-row]')].map((e) => e.dataset.chatRow);

describe('ticket 339: Previous / Next Chat walk the order the sidebar shows', () => {
  const cases: [string, Record<string, string[]>][] = [['recency', {}], ['your own order', { p1: ['d', 'a'] }], ['a stale id in your order', { p1: ['gone', 'b'] }]];
  for (const [name, manual] of cases) {
    it(`${name}: the keys' order is exactly the rows of This project, top to bottom`, () => {
      const { store } = renderWithIdx(<Sidebar />, { state: state({ ...manual }) });
      expect(visibleChatIds(store.getState(), 'p1', now)).toEqual(listed());
    });
  }
  it('pinned first, then recent; archived chats are not in it', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: state() });
    expect(visibleChatIds(store.getState(), 'p1', now)).toEqual(['c', 'a', 'b']); // IDX-1183: d waits on you, so it is in the Needs you group
  });
  it('adjacentChat wraps, starts at the ends when nothing is in front, and is null for no chats', () => {
    expect(adjacentChat(['x', 'y', 'z'], 'z', 1)).toBe('x');
    expect(adjacentChat(['x', 'y', 'z'], 'x', -1)).toBe('z');
    expect(adjacentChat(['x', 'y', 'z'], null, 1)).toBe('x');
    expect(adjacentChat(['x', 'y', 'z'], null, -1)).toBe('z');
    expect(adjacentChat(['x', 'y', 'z'], 'gone', 1)).toBe('x');
    expect(adjacentChat([], 'x', 1)).toBeNull();
  });
});
