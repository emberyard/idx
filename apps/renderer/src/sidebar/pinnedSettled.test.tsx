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
    expect(sections.indexOf('pinned')).toBeLessThan(sections.indexOf('this-project'));
    const pinned = screen.getByRole('region', { name: 'Pinned' });
    expect([...pinned.querySelectorAll('[data-chat-row]')].map((e) => e.getAttribute('data-chat-row'))).toEqual(['c', 'b']);
    expect([...pinned.querySelectorAll('[data-row-place]')].map((e) => e.textContent)).toEqual(['website', 'idx']);
    expect(document.querySelector('[data-sidebar-section="this-project"] [data-chat-row="b"]')).toBeNull();
    expect(within(pinned).getByText('2')).toBeInTheDocument();
  });
  it('folds, and the fold is remembered', async () => {
    const user = userEvent.setup();
    renderWithIdx(<Sidebar />, { state });
    await user.click(screen.getByTestId('pinned-fold'));
    expect(screen.getByRole('region', { name: 'Pinned' }).querySelector('[data-chat-row]')).toBeNull();
    expect(usePrefs.getState().sidebarFolds.pinned).toBe(false);
  });
  it('a pinned chat that waits on you is in Needs you only; a project window lists only its own pinned chats', () => {
    expect(pinnedChatIds({ sessions, projects, pendingArchive: {} }, new Set(['c']))).toEqual(['b']);
    expect(pinnedChatIds({ sessions, projects, pendingArchive: {} }, new Set(), null, 'p2')).toEqual(['c']);
    expect(pinnedChatIds({ sessions, projects, pendingArchive: { b: true } }, new Set())).toEqual(['c']);
  });
  it('Needs you folds too (remembered) and keeps its count in the header', async () => {
    const user = userEvent.setup();
    renderWithIdx(<Sidebar />, { state });
    await user.click(screen.getByTestId('needs-you-fold'));
    const group = screen.getByRole('region', { name: 'Needs you' });
    expect(group.querySelector('[data-needs-row]')).toBeNull();
    expect(group.querySelector('[data-group-count="1"]')).not.toBeNull();
    expect(usePrefs.getState().sidebarFolds.needsYou).toBe(false);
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
  it('settled chats leave their project group for one folded "Settled N" group at the end; activity brings one back', async () => {
    const user = userEvent.setup();
    const { store } = renderWithIdx(<Sidebar />, { state });
    const group = screen.getByRole('region', { name: ALL_CHATS.copy.settledGroup });
    expect(group).toHaveAttribute('data-count', '1');
    expect(group.querySelector('[data-chat-row]')).toBeNull(); // folded by default
    expect(document.querySelector('[data-sidebar-section="this-project"] [data-chat-row="d"]')).toBeNull();
    expect(document.querySelector('[data-sidebar-section="this-project"] [data-chat-row="e"]')).not.toBeNull(); // working: never settled
    await user.click(screen.getByTestId('settled-fold'));
    expect(group.querySelector('[data-chat-row="d"]')).not.toBeNull();
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, d: { ...s.sessions.d!, lastActivityAt: Date.now() } } })));
    expect(screen.queryByRole('region', { name: ALL_CHATS.copy.settledGroup })).toBeNull();
    expect(document.querySelector('[data-sidebar-section="this-project"] [data-chat-row="d"]')).not.toBeNull();
    expect(usePrefs.getState().sidebarFolds.settled).toBe(true);
  });
  it('the list ends with View all chats, which opens the All chats page', async () => {
    const user = userEvent.setup();
    const { store } = renderWithIdx(<Sidebar />, { state });
    await user.click(screen.getByTestId('sidebar-view-all-chats'));
    expect(store.getState()).toMatchObject({ view: 'chats', chatsFor: null });
  });
});
