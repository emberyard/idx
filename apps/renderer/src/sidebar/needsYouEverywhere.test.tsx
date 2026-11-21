import { act, screen, within } from '@testing-library/react';
import { keysFor, NEEDS_YOU } from '#config';
import { beforeEach, describe, expect, it } from 'vitest';
import { useNeedsYouSurfaces } from '../app/useNeedsYouSurfaces';
import { CommandPalette } from '../palette/CommandPalette';
import { AppShell } from '../shell/AppShell';
import { TopBar } from '../shell/TopBar';
import { useNeedsYouCount, useNeedsYouList } from '../store/attention';
import { DEFAULT_NAV } from '../store/nav';
import type { IdxState } from '../store/store';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { Sidebar } from './Sidebar';

/*
 * IDX-1163 (lane C): ONE number, ONE list, everywhere. The footer bell and its popover, the status strip, the palette section and the
 * Dock badge all read `useNeedsYouList()` (store/attention.ts). (Design v5 replaced the sidebar's Needs you group with the bell.) This seeds chats in EVERY state and asserts every surface shows the same set.
 */
const now = Date.now();
const MIN = 60_000;
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'billing', kind: 'repo', path: '/code/billing', lastOpenedAt: 30 }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/website', lastOpenedAt: 20 }),
};
const chat = (id: string, projectId: string, title: string, o: Partial<ReturnType<typeof makeSession>> = {}) =>
  makeSession({ id, projectId, title, lastEventAt: now - MIN, ...o });

/** Every state a chat can be in. The first five wait on you; the rest never do. */
const sessions = {
  // WAITING
  perm: chat('perm', 'p1', 'Run the migration'),
  ask: chat('ask', 'p1', 'Which database?'),
  err: chat('err', 'p2', 'Deploy preview'),
  statusOnly: chat('statusOnly', 'p2', 'Terminal prompt', { status: 'needs_you' }),
  snoozed: chat('snoozed', 'p1', 'Snoozed but waiting'),
  // NOT WAITING
  working: chat('working', 'p1', 'Busy chat', { status: 'working' }),
  workingStale: chat('workingStale', 'p1', 'Working with a stale item', { status: 'working' }),
  done: chat('done', 'p2', 'Finished reply', { status: 'done' }),
  idle: chat('idle', 'p2', 'Quiet chat'),
  archived: chat('archived', 'p1', 'Archived ask', { archived: true }),
  leaving: chat('leaving', 'p1', 'Being archived'),
};
const attention = [
  makeAttention({ sessionId: 'perm', projectId: 'p1', kind: 'permission', since: now - 9 * MIN }),
  makeAttention({ sessionId: 'ask', projectId: 'p1', kind: 'question', since: now - 8 * MIN }),
  makeAttention({ sessionId: 'err', projectId: 'p2', kind: 'error', since: now - 7 * MIN, summary: 'Build failed' }),
  makeAttention({ sessionId: 'snoozed', projectId: 'p1', kind: 'permission', since: now - 6 * MIN }),
  makeAttention({ sessionId: 'workingStale', projectId: 'p1', kind: 'error', since: now - 5 * MIN }),
  makeAttention({ sessionId: 'done', projectId: 'p2', kind: 'done', since: now - 4 * MIN }),
  makeAttention({ sessionId: 'archived', projectId: 'p1', kind: 'permission', since: now - 3 * MIN }),
  makeAttention({ sessionId: 'leaving', projectId: 'p1', kind: 'permission', since: now - 2 * MIN }),
];
const permissions = {
  perm: [makePermission({ id: 'r1', sessionId: 'perm', ts: now - 9 * MIN, risk: { level: 'safe', reason: 'Reads files' } })],
  snoozed: [makePermission({ id: 'r2', sessionId: 'snoozed', ts: now - 6 * MIN, risk: { level: 'serious', reason: 'Deletes data' } })],
};
const WAITING = ['perm', 'ask', 'err', 'snoozed', 'statusOnly'].sort();

const world: Partial<IdxState> = {
  ...ready, projects, sessions, attention, permissions,
  activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'idle' },
  nav: { ...DEFAULT_NAV, expanded: ['p1', 'p2'] },
  snoozes: { snoozed: { sessionId: 'snoozed', projectId: 'p1', wakeAt: now + 60 * MIN, since: now } },
  pendingArchive: { leaving: true },
  paletteOpen: true,
};

function Dock() { useNeedsYouSurfaces(); return null; }
function Probe() { const n = useNeedsYouCount(); const l = useNeedsYouList(); return <i data-testid="probe" data-count={n} data-ids={l.map((e) => e.sessionId).sort().join(',')} />; }
const ui = (
  <>
    <AppShell topBar={<TopBar />} sidebar={<Sidebar />} panel={null} main={<div>main</div>} />
    <CommandPalette /><Dock /><Probe />
  </>
);
const strip = () => screen.getByTestId('status-strip').querySelector('[data-status-counts]') as HTMLElement;
const idsIn = (nodes: Element[], attr: string) => nodes.map((n) => n.getAttribute(attr)!).sort();
const bellBlocks = () => [...document.querySelectorAll('[data-bell-block]')];

beforeEach(() => {
  localStorage.clear();
  usePrefs.setState({ ...DEFAULT_PREFS });
  mockMatchMedia(() => true);
});

describe('IDX-1163: one number, one list, everywhere', () => {
  it('bell, status strip count, header pill, palette section and Dock badge show the same five chats', async () => {
    const { user } = renderWithIdx(ui, { state: world });
    const want = WAITING;
    // the single store function
    expect(screen.getByTestId('probe')).toHaveAttribute('data-count', '5');
    expect(screen.getByTestId('probe')).toHaveAttribute('data-ids', want.join(','));
    // 1. the bell: its count, and the popover's blocks (the sidebar no longer has a group of its own)
    expect(screen.queryByTestId('needs-you-group')).toBeNull();
    expect(screen.getByTestId('attention-badge')).toHaveTextContent('5');
    await user.click(screen.getByTestId('attention-bell'));
    expect(screen.getByTestId('bell-header')).toHaveTextContent('Needs you · 5');
    expect(idsIn(bellBlocks(), 'data-bell-block')).toEqual(want);
    // 2. the window status strip's count (the Inbox nav row is gone, ticket 1259)
    expect(screen.queryByTestId('nav-inbox')).toBeNull();
    expect(strip()).toHaveTextContent('5 need you');
    // 3. the top bar has no pill (one place for the count: the sidebar group and the Inbox)
    expect(screen.queryByTestId('needs-you-count')).toBeNull();
    // 4. palette section: first heading, every waiting chat
    const section = screen.getByRole('group', { name: 'Needs you' });
    const rows = [...section.querySelectorAll('[data-testid="palette-needs-you"]')];
    expect(rows).toHaveLength(5);
    expect(idsIn(rows, 'data-session')).toEqual(want);
    expect(screen.getAllByRole('group')[0]).toBe(section);
    // 5. Dock badge: the ids reported to the main process
    expect(pm().reportNeedsYou).toHaveBeenLastCalledWith(expect.arrayContaining(want));
    expect(vi5(pm().reportNeedsYou)).toHaveLength(5);
  });

  it('a snoozed waiting chat is still counted everywhere (the rule is unchanged)', async () => {
    const { user } = renderWithIdx(ui, { state: world });
    await user.click(screen.getByTestId('attention-bell'));
    expect(within(screen.getByTestId('bell-popover')).getByText('Snoozed but waiting')).toBeInTheDocument();
    expect(screen.getByTestId('probe').getAttribute('data-ids')).toContain('snoozed');
  });

  it('a working chat with a stale item, a finished reply, an archived and a mid-undo chat are not in any of them', async () => {
    const { user } = renderWithIdx(ui, { state: world });
    await user.click(screen.getByTestId('attention-bell'));
    for (const gone of ['workingStale', 'done', 'idle', 'working', 'archived', 'leaving']) {
      expect(document.querySelector(`[data-bell-block="${gone}"]`)).toBeNull();
      expect(document.querySelector(`[data-testid="palette-needs-you"][data-session="${gone}"]`)).toBeNull();
    }
  });

  it('at 0 the bell count, the pill, the status strip count and the palette section are all gone', () => {
    renderWithIdx(ui, { state: { ...world, attention: [], permissions: {}, sessions: { idle: sessions.idle, working: sessions.working } } });
    expect(screen.queryByTestId('attention-badge')).toBeNull();
    expect(screen.queryByTestId('needs-you-count')).toBeNull();
    expect(strip()).not.toHaveTextContent(/need(s)? you/);
    expect(screen.queryByRole('group', { name: 'Needs you' })).toBeNull();
    expect(screen.getByTestId('probe')).toHaveAttribute('data-count', '0');
  });

  it('they move together: one more chat asks, all surfaces say 6; it is answered, all say 5 again', () => {
    const { store } = renderWithIdx(ui, { state: world });
    act(() => store.setState({ attention: [...attention, makeAttention({ sessionId: 'idle', projectId: 'p2', kind: 'question', since: now })] }));
    expect(screen.getByTestId('attention-badge')).toHaveTextContent('6');
    expect(strip()).toHaveTextContent('6 need you');
    expect(screen.getAllByTestId('palette-needs-you')).toHaveLength(6);
    act(() => store.setState({ attention }));
    expect(screen.getByTestId('attention-badge')).toHaveTextContent('5');
    expect(screen.getAllByTestId('palette-needs-you')).toHaveLength(5);
  });

  it('with the sidebar hidden on a wide window the sidebar toggle carries the one count; with it docked there is no second count', () => {
    const hidden = renderWithIdx(ui, { state: { ...world, paletteOpen: false, sidebarOpen: false } });
    expect(screen.queryByTestId('needs-you-count')).toBeNull();
    const badge = screen.getByTestId('sidebar-toggle-badge');
    expect(badge).toHaveTextContent('5');
    expect(screen.getByRole('button', { name: new RegExp(`Toggle sidebar. ${NEEDS_YOU.count(5)}`) })).toBeInTheDocument();
    hidden.unmount();
    renderWithIdx(ui, { state: { ...world, paletteOpen: false, sidebarOpen: true } });
    expect(screen.queryByTestId('sidebar-toggle-badge')).toBeNull();
  });

  it('N9-96-06: when the only waiting item is a failure, the sidebar-toggle count (sidebar hidden) reads as an error, not as a request', () => {
    const onlyFailed = { ...world, paletteOpen: false, sidebarOpen: false, permissions: {}, snoozes: {}, attention: [attention[2]!], sessions: { err: sessions.err, idle: sessions.idle } };
    renderWithIdx(ui, { state: onlyFailed });
    const badge = screen.getByTestId('sidebar-toggle-badge');
    expect(badge).toHaveAttribute('data-tone', 'danger');
    expect(badge).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: /Toggle sidebar\. 1 needs you, 1 failed/ })).toBeInTheDocument();
  });

  it('N9-96-06: the status strip count follows the waiting list down to one failed chat (the Inbox row and its error tone are gone)', () => {
    const { store } = renderWithIdx(ui, { state: { ...world, paletteOpen: false } });
    expect(strip()).toHaveTextContent('5 need you');
    act(() => store.setState({ attention: [attention[2]!], permissions: {}, snoozes: {}, sessions: { err: sessions.err, idle: sessions.idle } }));
    expect(strip()).toHaveTextContent('1 needs you');
    expect(screen.getByTestId('attention-badge')).toHaveTextContent('1');
    expect(screen.queryByTestId('nav-inbox')).toBeNull();
  });

  it('the status strip counts button opens the Inbox; a bell block opens its chat', async () => {
    const { user, store } = renderWithIdx(ui, { state: { ...world, paletteOpen: false } });
    await user.click(strip());
    expect(store.getState().view).toBe('home');
    await user.click(screen.getByTestId('attention-bell'));
    await user.click(within(document.querySelector('[data-bell-block="err"]') as HTMLElement).getByTestId('bell-title'));
    expect(store.getState().activeSessionByProject.p2).toBe('err');
  });

  it('the old routes are gone from the sidebar: no Home row, no Board row, no Watch list, no approvals rail', () => {
    renderWithIdx(ui, { state: { ...world, paletteOpen: false } });
    const side = screen.getByRole('navigation', { name: 'Sidebar' });
    expect(within(side).queryByRole('button', { name: /^Home\b/ })).toBeNull();
    expect(within(side).queryByRole('button', { name: /^Board\b/ })).toBeNull();
    expect(screen.queryByTestId('approvals-rail')).toBeNull();
    expect(screen.queryByTestId('needs-you-sheet')).toBeNull();
    expect(document.querySelector('[data-watch-list]')).toBeNull();
  });

  it('the Inbox key is Go > Inbox (the nav row is gone; the key and palette entry stay)', () => {
    expect(keysFor('inbox.go')).toBeTruthy();
  });
});

describe('the palette finds the Inbox by its name and its old word', () => {
  for (const q of ['inbox', 'home']) {
    it(`"${q}" lists the Inbox command and Enter opens it`, async () => {
      const { user, store } = renderWithIdx(<CommandPalette />, { state: { paletteOpen: true, projects, sessions: { idle: sessions.idle }, activeProjectId: 'p1' } });
      await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), q);
      const first = screen.getAllByRole('option').find((o) => /^Inbox/.test(o.textContent ?? ''));
      expect(first).toBeDefined();
      expect(screen.queryByRole('option', { name: /^Board/ })).toBeNull();
      await user.click(first!);
      expect(store.getState().view).toBe('home');
    });
  }
  it('typing "needs" lists the waiting chats; a name narrows them', async () => {
    const { user } = renderWithIdx(<CommandPalette />, { state: world });
    const input = screen.getByRole('textbox', { name: 'Search projects, chats and commands' });
    await user.type(input, 'migration');
    expect(within(screen.getByRole('group', { name: 'Needs you' })).getAllByTestId('palette-needs-you')).toHaveLength(1);
  });
});

/** The ids the Dock badge was last told about. */
function vi5(fn: unknown): string[] {
  const calls = (fn as { mock: { calls: string[][][] } }).mock.calls;
  return calls[calls.length - 1]![0]!;
}
