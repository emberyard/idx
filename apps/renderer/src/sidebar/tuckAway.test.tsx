import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { DAY_MS, TUCK_AWAY } from '#config';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { navFromSaved } from '../store/nav';
import { usePrefs } from '../theme/prefs';
import { Appearance } from '../settings/pages/appearance';
import { Sidebar } from './Sidebar';
import { resetKept } from './listKeep';

/** ticket 1571: idle chats fold into "N older", a project of only idle chats shows closed, and the setting. */
const now = Date.now();
const chat = (pid: string, i: number, ago: number, extra: object = {}) => makeSession({ id: `${pid}c${i}`, projectId: pid, title: `Chat ${pid}${i}`, lastEventAt: now - ago, lastActivityAt: now - ago, createdAt: now - ago - 1000, ...extra });
const p1 = makeProject({ id: 'p1', name: 'live', kind: 'repo', path: '/code/live' });
const p2 = makeProject({ id: 'p2', name: 'idle-project', kind: 'repo', path: '/code/idle' });
const sessions = (list: ReturnType<typeof chat>[]) => Object.fromEntries(list.map((c) => [c.id, c]));
const base = { recentLoad: { status: 'ready' as const, error: null }, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], sessionsLoad: { p1: { status: 'ready' as const, error: null }, p2: { status: 'ready' as const, error: null } } };
const rows = (): string[] => [...document.querySelectorAll('[data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!);

beforeEach(() => { resetKept(); usePrefs.getState().update({ parked: {}, tuckAwayDays: null, tuckOpened: {}, turnMarks: {}, putAwayArchived: Date.now() }); });

describe('ticket 1571 tuck away in the sidebar', () => {
  const s = sessions([chat('p1', 1, 60_000), chat('p1', 2, 2 * DAY_MS), chat('p1', 3, 6 * DAY_MS), chat('p2', 1, 3 * DAY_MS), chat('p2', 2, 9 * DAY_MS)]);
  const state = (extra: object = {}) => ({ ...base, projects: { p1: p1, p2: p2 }, sessions: s, nav: navFromSaved({ expanded: ['p1', 'p2'] }), ...extra });

  it('a project list shows its fresh chats and one closed "N older" fold; opening it lists the rest as normal rows', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: state() });
    expect(rows()).toContain('p1c1');
    expect(rows()).not.toContain('p1c2');
    const fold = document.querySelector('[data-tucked-chats="p1"]') as HTMLElement;
    expect(within(fold).getByText(TUCK_AWAY.copy.row(2))).toBeInTheDocument();
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    await user.click(fold);
    expect(rows()).toEqual(expect.arrayContaining(['p1c1', 'p1c2', 'p1c3']));
  });

  it('Never lists everything and shows no fold; the chat itself is never changed', () => {
    usePrefs.getState().update({ tuckAwayDays: 0 });
    renderWithIdx(<Sidebar />, { state: state() });
    expect(document.querySelector('[data-tucked-chats]')).toBeNull();
    expect(rows()).toEqual(expect.arrayContaining(['p1c1', 'p1c2', 'p1c3']));
  });

  it('a chat that works or waits on you stays listed however old', () => {
    const w = sessions([chat('p1', 1, 60_000), chat('p1', 2, 5 * DAY_MS, { status: 'working' }), chat('p1', 3, 6 * DAY_MS)]);
    renderWithIdx(<Sidebar />, { state: state({ sessions: w, projects: { p1 } , windowProjectIds: ['p1'] }) });
    expect(rows()).toContain('p1c2');
    expect(rows()).not.toContain('p1c3');
  });

  it('a project whose chats are all older shows closed, stays in the list, and opens with a click that is remembered', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: state() });
    const line = document.querySelector('[data-project-row="p2"]') as HTMLElement;
    expect(line).not.toBeNull();
    expect(line).not.toHaveAttribute('data-expanded');
    expect(rows()).not.toContain('p2c1');
    await user.click(line.querySelector('[data-project-open]') as HTMLElement);
    expect(usePrefs.getState().tuckOpened.p2).toBeGreaterThan(0);
    expect(document.querySelector('[data-project-row="p2"]')).toHaveAttribute('data-expanded');
  });

  it('a project with a fresh chat stays open', () => {
    renderWithIdx(<Sidebar />, { state: state({ sessions: { ...s, ...sessions([chat('p2', 3, 1000)]) } }) });
    expect(document.querySelector('[data-project-row="p2"]')).toHaveAttribute('data-expanded');
  });
});

describe('ticket 1571 setting', () => {
  it('Tuck away chats idle for: Never, 1, 3 or 7 days; 1 is the default and stores nothing', async () => {
    const client = createFakeHost({ 'settings.get': () => ({}) as never, 'settings.set': () => ({}) as never } as never);
    const { user } = renderWithIdx(<Appearance />, { client });
    const group = await screen.findByRole('radiogroup', { name: TUCK_AWAY.copy.label });
    expect(within(group).getByRole('radio', { name: TUCK_AWAY.copy.days(1) })).toBeChecked();
    await user.click(within(group).getByRole('radio', { name: TUCK_AWAY.copy.days(3) }));
    expect(usePrefs.getState().tuckAwayDays).toBe(3);
    await user.click(within(group).getByRole('radio', { name: TUCK_AWAY.copy.never }));
    expect(usePrefs.getState().tuckAwayDays).toBe(0);
    await user.click(within(group).getByRole('radio', { name: TUCK_AWAY.copy.days(1) }));
    expect(usePrefs.getState().tuckAwayDays).toBeNull();
  });
});
