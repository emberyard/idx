import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import { Sidebar } from './Sidebar';
import { merge } from './stableOrder';
import { resetKept } from './listKeep';
import { usePrefs } from '../theme/prefs';
import { mockMatchMedia } from '../test/media';

/*
 * IDX-1183 fix round 2 (R2A): the sidebar's behaviour, driven by real pointer and key events.
 * UX-17 / UX-18 / UX-59 / UX-60, R2-20 / R2-23 / R2-24, RM-22 / RM-25 / RM-28.
 */
const now = Date.now();
const MIN = 60_000;
const p1 = makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' });
const p2 = makeProject({ id: 'p2', name: 'web', kind: 'repo', path: '/code/web' });
const chat = (id: string, title: string, ago: number, o: object = {}) => makeSession({ id, projectId: 'p1', title, titleSource: 'user', createdAt: now - ago * MIN, lastEventAt: now - ago * MIN, ...o });
const world = (sessions: Record<string, ReturnType<typeof makeSession>>, extra: object = {}) => ({
  recentLoad: { status: 'ready' as const, error: null },
  projects: { p1, p2 }, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'a' },
  sessionsLoad: { p1: { status: 'ready' as const, error: null } },
  nav: { ...DEFAULT_NAV, expanded: ['p1', 'p2'] },
  ...extra,
});
const rows = (): string[] => [...document.querySelectorAll('[data-sidebar-section="other-projects"] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!);
const base = () => ({ a: chat('a', 'Alpha', 5), b: chat('b', 'Beta', 10), c: chat('c', 'Gamma', 20) });

beforeEach(() => { resetKept(); usePrefs.getState().update({ parked: {}, chatListPerProject: 10 }); });

describe('UX-18: one stable tree, newest first', () => {
  it('merge: a row the list never showed and that sorts first goes to the top while the pointer holds; a returning row is appended', () => {
    const fresh = new Set(['n']);
    expect(merge(['a', 'b'], ['n', 'a', 'b'], true, fresh)).toEqual(['n', 'a', 'b']);
    expect(merge(['a', 'b'], ['n', 'a', 'b'], true, new Set())).toEqual(['a', 'b', 'n']); // seen before (answered, woken): no jump
    expect(merge(['a', 'b'], ['a', 'n', 'b'], true, fresh)).toEqual(['a', 'b', 'n']); // not ahead of every row: appended
    expect(merge(['a', 'b'], ['n', 'a', 'b'], false, fresh)).toEqual(['n', 'a', 'b']);
  });

  it('a chat you just started is the FIRST row of its project, even while the pointer is in the sidebar (it was appended at the bottom)', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: world(base()) });
    expect(rows()).toEqual(['a', 'b', 'c']);
    await user.hover(screen.getByRole('navigation', { name: 'Sidebar' })); // the pointer is in the list: rows must not reshuffle
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, n: chat('n', 'Newest', 0) } })));
    expect(rows()).toEqual(['n', 'a', 'b', 'c']);
  });

  it('a chat that waits and is then answered never jumps the list under the pointer', async () => {
    const st = world({ ...base(), w: chat('w', 'Waits', 1) });
    const { user, store } = renderWithIdx(<Sidebar />, { state: st });
    expect(rows()).toEqual(['w', 'a', 'b', 'c']);
    act(() => store.setState({ attention: [makeAttention({ sessionId: 'w', projectId: 'p1', kind: 'question', since: now })], sessions: { ...st.sessions, w: { ...st.sessions.w!, status: 'needs_you' } } }));
    expect(rows()).toEqual(['w', 'a', 'b', 'c']); // design v5: it keeps its row (and wears the amber dot)
    await user.hover(screen.getByRole('navigation', { name: 'Sidebar' }));
    act(() => store.setState({ attention: [], sessions: { ...st.sessions } }));
    expect(rows()).toEqual(['w', 'a', 'b', 'c']); // answered: nothing moved under the pointer
  });

  it('a put-away chat that wakes is appended, so rows under the pointer keep their place', async () => {
    const z = { sessionId: 'z', projectId: 'p1', wakeAt: null, createdAt: now };
    const st = world({ ...base(), z: chat('z', 'Snoozed', 2) }, { snoozes: { z } });
    const { user, store } = renderWithIdx(<Sidebar />, { state: st });
    expect(rows()).toEqual(['a', 'b', 'c']);
    await user.hover(screen.getByRole('navigation', { name: 'Sidebar' }));
    act(() => store.setState({ snoozes: {} }));
    expect(rows()).toEqual(['a', 'b', 'c', 'z']);
  });
});

describe('RM-22 / R2-20: a waiting chat is listed once', () => {
  it('design v5: it is in its project list once with the amber dot, and the project row shows no count', () => {
    renderWithIdx(<Sidebar />, { state: world({ ...base(), w: chat('w', 'Please answer', 1, { status: 'needs_you' }) }, { attention: [makeAttention({ sessionId: 'w', projectId: 'p1', kind: 'question', since: now })] }) });
    // ticket 1563: once in its project list, and once more in the Needs you section above it.
    expect(screen.getAllByText('Please answer')).toHaveLength(2);
    expect(within(screen.getByRole('region', { name: 'Next up' })).getAllByText('Please answer')).toHaveLength(1);
    expect(rows()).toEqual(['w', 'a', 'b', 'c']);
    expect(document.querySelector('[data-chat-row="w"] [data-row-mark-kind="needs"]')).not.toBeNull();
    expect(document.querySelector('[data-project-row="p2"] [data-badge-tone]')).toBeNull();
  });
});

describe('UX-17: clicking a project line toggles it in place', () => {
  it('a click shows its chats, another hides them; the chat in front does not change', async () => {
    const st = world({ ...base(), x: makeSession({ id: 'x', projectId: 'p2', title: 'Web chat', titleSource: 'user', createdAt: now - MIN, lastEventAt: now - MIN }) }, { nav: { ...DEFAULT_NAV, expanded: [] } });
    const { user, store } = renderWithIdx(<Sidebar />, { state: st });
    expect(screen.queryByText('Web chat')).toBeNull();
    await user.click(document.querySelector<HTMLElement>('[data-project-row="p2"] [data-project-open]')!);
    expect(await screen.findByText('Web chat')).toBeInTheDocument();
    expect(store.getState().activeProjectId).toBe('p1');
    await user.click(document.querySelector<HTMLElement>('[data-project-row="p2"] [data-project-open]')!);
    expect(screen.queryByText('Web chat')).toBeNull();
  });
});

describe('UX-59 / UX-60: the sidebar is two Tab stops (nav, then chats), moved with the arrow keys', () => {
  const nav = () => screen.getByRole('navigation', { name: 'Sidebar' });
  const stops = () => [...nav().querySelectorAll<HTMLElement>('button, a[href]')].filter((el) => el.getAttribute('tabindex') === '0');

  it('two controls are in the Tab order: the nav row and the selected chat; row actions are not', async () => {
    renderWithIdx(<Sidebar />, { state: world(base()) });
    await waitFor(() => expect(stops()).toHaveLength(2));
    const row = document.querySelector('[data-chat-row="b"]')!;
    expect(within(row as HTMLElement).getByRole('button', { name: 'Chat actions' })).toHaveAttribute('tabindex', '-1');
    expect(stops().some((el) => el.closest('[data-roving="nav"]'))).toBe(true);
    expect(stops().find((el) => el.closest('[data-chat-row]'))!.closest('[data-chat-row]')).toHaveAttribute('data-chat-row', 'a');
  });

  it('Tab enters nav then the chat list; arrows, Home and End stay on chat rows; Enter opens; Tab leaves', async () => {
    const { user, store } = renderWithIdx(<><button>before</button><Sidebar /><button>after</button></>, { state: world(base()) });
    await waitFor(() => expect(stops()).toHaveLength(2));
    await user.tab(); // before
    await user.tab(); // nav stop
    expect(document.activeElement!.closest('[data-roving="nav"]')).not.toBeNull();
    await user.tab(); // selected chat
    expect(document.activeElement!.closest('[data-chat-row]')).toHaveAttribute('data-chat-row', 'a');
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement!.closest('[data-chat-row]')).toHaveAttribute('data-chat-row', 'b');
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement!.closest('[data-chat-row]')).toHaveAttribute('data-chat-row', 'c');
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement!.closest('[data-chat-row]')).toHaveAttribute('data-chat-row', 'b');
    await user.keyboard('{Enter}');
    expect(store.getState().activeSessionByProject.p1).toBe('b');
    await user.keyboard('{Home}');
    expect(document.activeElement!.closest('[data-chat-row]')).not.toBeNull();
    expect(document.activeElement!.textContent).not.toMatch(/New chat/);
    await user.keyboard('{End}');
    // ticket 1264: the last stop of the chat list is View all chats.
    expect(document.activeElement!.closest('[data-chat-row], [data-all-chats-line]')).not.toBeNull();
    // The foot's five icons are ordinary Tab stops, after the chat list.
    await user.tab();
    expect(screen.getByTestId('nav-inbox')).toHaveFocus();
    for (let i = 0; i < 4; i++) await user.tab();
    expect(screen.getByTestId('phone-entry-button')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'after' })).toHaveFocus();
    for (let i = 0; i < 6; i++) await user.tab({ shift: true });
    expect(document.activeElement!.closest('[data-chat-row], [data-all-chats-line]')).not.toBeNull();
  });

  it('typing the start of a title jumps to that chat row', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: world(base()) });
    await waitFor(() => expect(stops()).toHaveLength(2));
    await user.tab();
    await user.tab();
    await user.keyboard('g');
    expect(document.activeElement!.closest('[data-chat-row]')).toHaveAttribute('data-chat-row', 'c');
  });

  it('the Resize sidebar handle is not a Tab stop (it took focus with no ring)', async () => {
    mockMatchMedia(() => true);
    const { AppShell } = await import('../shell/AppShell');
    renderWithIdx(<AppShell topBar={<div>top</div>} sidebar={<Sidebar />} panel={null} main={<div>main</div>} />, { state: world(base()) });
    expect(screen.getByRole('separator', { name: 'Resize sidebar' })).toHaveAttribute('tabindex', '-1');
  });
});

describe('RM-25 / RM-28 / R2-23: quieter rows, Activity as a row', () => {
  it('a chat row shows no age at rest (it is revealed on hover) and no state word', () => {
    renderWithIdx(<Sidebar />, { state: world(base()) });
    const row = document.querySelector('[data-chat-row="b"]')!;
    expect(row.querySelector('[data-r1] [data-row-age-rest]')).not.toBeNull(); // ticket 1757: the time is the row's fixed R1 column
    expect(row.querySelector('[data-state-word]')).toBeNull();
  });

  it('Activity is a worded row in the nav list, not a footer icon (owner pick, 26 Nov)', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: world(base()) });
    const footer = document.querySelector('footer')!;
    expect(within(footer).queryByRole('button', { name: 'Usage and activity' })).toBeNull();
    await user.click(screen.getByTestId('nav-activity'));
    expect(store.getState().view).toBe('activity');
  });
});
