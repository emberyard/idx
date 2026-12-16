import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ALL_CHATS } from '#config';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { navFromSaved } from '../store/nav';
import { usePrefs } from '../theme/prefs';
import { pinnedProjectIds } from '../store/selectors';
import { isSettled, SETTLE_RULE, type SettleFacts } from './settled';
import { Sidebar } from './Sidebar';

const now = Date.now();
const DAY = 24 * 60 * 60_000;
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30 }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/website', lastOpenedAt: 20 }),
};
const at = (ms: number) => ({ createdAt: now - ms - 1, updatedAt: now - ms, lastEventAt: now - ms, lastActivityAt: now - ms });
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', ...at(60_000) }),
  b: makeSession({ id: 'b', projectId: 'p1', title: 'Old pinned plan', pinned: true, ...at(9 * DAY) }),
  c: makeSession({ id: 'c', projectId: 'p2', title: 'Hero copy pinned', pinned: true, ...at(5_000) }),
  d: makeSession({ id: 'd', projectId: 'p1', title: 'Shipped last week', status: 'done', ...at(4 * DAY) }),
  e: makeSession({ id: 'e', projectId: 'p1', title: 'Still working after days', status: 'working', ...at(4 * DAY) }),
  f: makeSession({ id: 'f', projectId: 'p1', title: 'Asks you, quiet for days', ...at(5 * DAY) }),
};
const state = {
  ...ready, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'a' },
  attention: [makeAttention({ sessionId: 'f', projectId: 'p1', kind: 'permission', since: now - 5 * DAY })],
};

beforeEach(() => { SETTLE_RULE.on = true; });
afterEach(() => { SETTLE_RULE.on = false; });

describe('ticket 1728 pinned chats stay in their project', () => {
  it('a pinned chat is the first row of its own project, with its pin mark, and there is no top-level Pinned group', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, nav: navFromSaved({ expanded: ['p1', 'p2'] }) } });
    expect(screen.queryByRole('region', { name: 'Pinned' })).toBeNull();
    expect(document.querySelector('[data-sidebar-section="pinned"]')).toBeNull();
    const rowsOf = (id: string) => [...document.querySelectorAll(`[data-project-row="${id}"] [data-chat-row]`)].map((e) => e.getAttribute('data-chat-row'));
    expect(rowsOf('p1')[0]).toBe('b'); // older than the rest, still first: pinned
    expect(rowsOf('p2')).toEqual(['c']);
    expect(document.querySelector('[data-chat-row="b"] [role="img"][aria-label="Pinned"]')).not.toBeNull();
  });
  it('a project whose tab is closed but that holds a pinned chat is still listed', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, windowProjectIds: ['p1'] } });
    expect(document.querySelector('[data-project-row="p2"]')).not.toBeNull();
    expect(pinnedProjectIds({ sessions, pendingArchive: {} }).sort()).toEqual(['p1', 'p2']);
    expect(pinnedProjectIds({ sessions, pendingArchive: { b: true, c: true } })).toEqual([]);
  });
  it('a pinned chat with no project is first under Chats', () => {
    const q = { ...state, projects: { ...projects, q1: makeProject({ id: 'q1', name: 'Quick one', kind: 'sandbox', createdAt: 1 }), q2: makeProject({ id: 'q2', name: 'Quick two', kind: 'sandbox', createdAt: 2 }) },
      sessions: { ...sessions, s1: makeSession({ id: 's1', projectId: 'q1', title: 'Older pinned loose', pinned: true, ...at(DAY) }), s2: makeSession({ id: 's2', projectId: 'q2', title: 'Newer loose', ...at(1000) }) } };
    renderWithIdx(<Sidebar />, { state: q as never });
    const rows = [...document.querySelectorAll('[data-quick-chat]')].map((e) => e.getAttribute('data-quick-chat'));
    expect(rows.slice(0, 2)).toEqual(['q1', 'q2']);
  });
  it('a project with no pinned chat and a closed tab is not listed', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, windowProjectIds: ['p1'], sessions: { ...sessions, c: { ...sessions.c, pinned: false } } } });
    expect(document.querySelector('[data-project-row="p2"]')).toBeNull();
  });
});

describe('ticket 1264 Settled', () => {
  const facts = (o: Partial<SettleFacts> = {}): SettleFacts => ({ waiting: new Set(), unread: new Set(), front: new Set(), snoozed: new Set(), marks: {}, merged: new Map(), now, ...o });
  it('the rule: finished and quiet for two days, or its pull request merged and an hour quiet; never working, waiting, unread, pinned, flagged or in front', () => {
    expect(isSettled(sessions.d, facts())).toBe(true);
    expect(isSettled(sessions.a, facts())).toBe(false); // a minute ago
    expect(isSettled(sessions.e, facts())).toBe(false); // working
    expect(isSettled(sessions.f, facts({ waiting: new Set(['f']) }))).toBe(false);
    expect(isSettled(sessions.d, facts({ unread: new Set(['d']) }))).toBe(false);
    expect(isSettled(sessions.d, facts({ front: new Set(['d']) }))).toBe(false);
    expect(isSettled(sessions.d, facts({ marks: { d: { flagAt: now } } as never }))).toBe(false);
    expect(isSettled(sessions.b, facts())).toBe(false); // pinned
    const merged = makeSession({ id: 'm', projectId: 'p1', ...at(2 * 60 * 60_000) });
    expect(isSettled(merged, facts())).toBe(false);
    expect(isSettled(merged, facts({ merged: new Map([['m', now - 3 * 60 * 60_000]]) }))).toBe(true);
    expect(isSettled(merged, facts({ merged: new Map([['m', now - 3 * 60 * 60_000]]), now: now - 90 * 60_000 }))).toBe(false); // not quiet an hour yet
  });
  it('design v5: the sidebar has no Earlier group; a settled chat is listed in its project like any other', () => {
    renderWithIdx(<Sidebar />, { state });
    expect(screen.queryByRole('region', { name: ALL_CHATS.copy.settledGroup })).toBeNull();
    expect(screen.queryByTestId('settled-fold')).toBeNull();
    expect(document.querySelector('[data-sidebar-section="other-projects"] [data-chat-row="d"]')).not.toBeNull();
    expect(document.querySelector('[data-sidebar-section="other-projects"] [data-chat-row="e"]')).not.toBeNull();
  });
  it('the Chats header menu has an All chats entry, which opens the All chats page', async () => {
    const user = userEvent.setup();
    // ticket 1580: the Chats side counts and opens the chats with no project, so it needs one.
    const withQuick = { ...state, projects: { ...projects, q1: makeProject({ id: 'q1', name: 'Quick', kind: 'sandbox' }) }, sessions: { ...sessions, q: makeSession({ id: 'q', projectId: 'q1', title: 'Quick one', ...at(1000) }) } };
    const { store } = renderWithIdx(<Sidebar />, { state: withQuick });
    await user.click(screen.getByTestId('chats-head-menu'));
    await user.click(await screen.findByRole('menuitem', { name: /^All chats/ }));
    expect(store.getState()).toMatchObject({ view: 'chats', chatsFor: null, chatsNoProject: true });
  });
});
