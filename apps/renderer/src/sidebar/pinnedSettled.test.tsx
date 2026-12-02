import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ALL_CHATS } from '#config';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { pinnedChatIds } from './pinned';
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

describe('ticket 1264 Pinned group', () => {
  it('pinned chats from every project, newest activity first, in one group above the projects, with the project name; not repeated in the project', () => {
    renderWithIdx(<Sidebar />, { state });
    const sections = [...document.querySelectorAll('[data-sidebar-section]')].map((e) => e.getAttribute('data-sidebar-section'));
    expect(sections.indexOf('pinned')).toBeLessThan(sections.indexOf('other-projects'));
    const pinned = screen.getByRole('region', { name: 'Pinned' });
    expect([...pinned.querySelectorAll('[data-chat-row]')].map((e) => e.getAttribute('data-chat-row'))).toEqual(['c', 'b']);
    expect([...pinned.querySelectorAll('[data-row-place]')].map((e) => e.textContent)).toEqual(['website', 'idx']);
    expect(document.querySelector('[data-sidebar-section="other-projects"] [data-chat-row="b"]')).toBeNull();
  });
  it('design v5: Pinned is a plain label over its rows; it has no fold button', () => {
    renderWithIdx(<Sidebar />, { state });
    expect(screen.queryByTestId('pinned-fold')).toBeNull();
    const group = screen.getByRole('region', { name: 'Pinned' });
    expect(group.querySelector('[data-section-head="pinned"]')).toHaveTextContent('Pinned');
    expect(group.querySelectorAll('[data-chat-row]').length).toBeGreaterThan(0);
  });
  it('a pinned chat that waits on you is in Needs you only; a project window lists only its own pinned chats', () => {
    expect(pinnedChatIds({ sessions, projects, pendingArchive: {} }, new Set(['c']))).toEqual(['b']);
    expect(pinnedChatIds({ sessions, projects, pendingArchive: {} }, new Set(), null, 'p2')).toEqual(['c']);
    expect(pinnedChatIds({ sessions, projects, pendingArchive: { b: true } }, new Set())).toEqual(['c']);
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
  it('the list ends with the All chats row, which opens the All chats page', async () => {
    usePrefs.getState().update({ sidebarSide: 'chats' });
    const user = userEvent.setup();
    // ticket 1580: the Chats side counts and opens the chats with no project, so it needs one.
    const withQuick = { ...state, projects: { ...projects, q1: makeProject({ id: 'q1', name: 'Quick', kind: 'sandbox' }) }, sessions: { ...sessions, q: makeSession({ id: 'q', projectId: 'q1', title: 'Quick one', ...at(1000) }) } };
    const { store } = renderWithIdx(<Sidebar />, { state: withQuick });
    await user.click(screen.getByTestId('sidebar-view-all-chats'));
    expect(store.getState()).toMatchObject({ view: 'chats', chatsFor: null, chatsNoProject: true });
  });
});
