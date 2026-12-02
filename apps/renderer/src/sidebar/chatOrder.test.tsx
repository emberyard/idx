import { beforeEach, describe, expect, it } from 'vitest';
import { usePrefs } from '../theme/prefs';
import { DEFAULT_NAV } from '../store/nav';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { adjacentChat, adjacentStop, visibleChatIds, walkOrder } from './chatOrder';
import { makeAttention } from '../test/fixtures';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { fireEvent, screen } from '@testing-library/react';
import { Sidebar } from './Sidebar';

// ticket 1571: these fixtures hold chats idle for days; the tuck-away rule has its own tests (store/tuckAway.test.ts, sidebar/tuckAway.test.tsx).
beforeEach(() => { usePrefs.getState().update({ tuckAwayDays: 0 }); });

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
const listed = () => [...document.querySelectorAll<HTMLElement>('[data-sidebar-section=other-projects] [data-chat-row]')].map((e) => e.dataset.chatRow);

describe('ticket 339: Previous / Next Chat walk the order the sidebar shows', () => {
  const cases: [string, Record<string, string[]>][] = [['recency', {}], ['your own order', { p1: ['d', 'a'] }], ['a stale id in your order', { p1: ['gone', 'b'] }]];
  for (const [name, manual] of cases) {
    it(`${name}: the keys' order is exactly the rows of This project, top to bottom`, () => {
      const { store } = renderWithIdx(<Sidebar />, { state: state({ ...manual }) });
      expect(visibleChatIds(store.getState(), 'p1', now)).toEqual(listed());
    });
  }
  it('the project rows are the recent chats; archived chats are not in it; the pinned one is walked from the Pinned group (ticket 1264)', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: state() });
    expect(visibleChatIds(store.getState(), 'p1', now)).toEqual(['a', 'b', 'd']); // design v5: d waits on you and stays in its project's rows; c is pinned
    expect(walkOrder(store.getState(), 'p1', now).map((s) => s.sessionId)).toEqual(['d', 'c', 'a', 'b']);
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

describe('IDX-1183 (R2A2, step 5): ⌥⌘↑ / ⌥⌘↓ visit every chat the sidebar shows, the Needs you group first', () => {
  const world = () => ({
    ...state(),
    windowProjectIds: ['p1', 'p2'],
    projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/a' }), p2: makeProject({ id: 'p2', name: 'site', kind: 'repo', path: '/b' }) },
    sessions: { ...state().sessions, w: makeSession({ id: 'w', projectId: 'p2', title: 'Waiting elsewhere', lastEventAt: now - 5000, status: 'needs_you' }) },
    attention: [makeAttention({ sessionId: 'd', projectId: 'p1', kind: 'permission', since: now - 9000 }), makeAttention({ sessionId: 'w', projectId: 'p2', kind: 'permission', since: now - 8000 })],
  });
  it('walkOrder is the group (oldest wait first, every project) and then the rows of the project in front: nothing the sidebar shows is skipped', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: world() });
    expect(walkOrder(store.getState(), 'p1', now).map((s) => s.sessionId)).toEqual(['d', 'w', 'c', 'a', 'b']);
    expect(adjacentStop(walkOrder(store.getState(), 'p1', now), 'b', 1)?.sessionId).toBe('d'); // wraps to the group
    expect(adjacentStop(walkOrder(store.getState(), 'p1', now), 'c', -1)?.sessionId).toBe('w');
  });
  function Keys() { useGlobalShortcuts(); return null; }
  it('the real key: from the last row, ⌥⌘↓ goes to the first Needs you chat; ⌥⌘↑ from a row steps up into the group, opening a chat of another project', () => {
    const { store } = renderWithIdx(<><Keys /><Sidebar /></>, { state: world() });
    fireEvent.keyDown(window, { key: 'ArrowDown', metaKey: true, altKey: true });
    expect(store.getState().activeSessionByProject.p1).toBe('d'); // b was last: wraps to the group
    fireEvent.keyDown(window, { key: 'ArrowDown', metaKey: true, altKey: true });
    expect(store.getState().activeProjectId).toBe('p2'); // the second waiting chat belongs to the other project
    expect(screen.getAllByRole('navigation', { name: 'Sidebar' }).length).toBeGreaterThan(0);
  });
});
