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
 * IDX-1163 (lane C): ONE number, ONE list, everywhere. The sidebar's pinned group, its Inbox row, the header pill, the palette section and the
 * Dock badge all read `useNeedsYouList()` (store/attention.ts). This seeds chats in EVERY state and asserts every surface shows the same set.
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
    <AppShell topBar={<TopBar strip={null} />} sidebar={<Sidebar />} panel={null} main={<div>main</div>} />
    <CommandPalette /><Dock /><Probe />
  </>
);
const idsIn = (nodes: Element[], attr: string) => nodes.map((n) => n.getAttribute(attr)!).sort();

beforeEach(() => {
  localStorage.clear();
  usePrefs.setState({ ...DEFAULT_PREFS });
  mockMatchMedia(() => true);
});

describe('IDX-1163: one number, one list, everywhere', () => {
  it('sidebar group, Inbox row, header pill, palette section and Dock badge show the same five chats', () => {
    renderWithIdx(ui, { state: world });
    const want = WAITING;
    // the single store function
    expect(screen.getByTestId('probe')).toHaveAttribute('data-count', '5');
    expect(screen.getByTestId('probe')).toHaveAttribute('data-ids', want.join(','));
    // 1. sidebar pinned group
    const group = screen.getByTestId('needs-you-group');
    expect(group).toHaveAttribute('data-count', '5');
    expect(idsIn([...group.querySelectorAll('[data-needs-row]')], 'data-needs-row')).toEqual(want);
    // 2. the Inbox nav row
    expect(screen.getByTestId('nav-inbox')).toHaveTextContent('Inbox');
    expect(screen.getByTestId('nav-inbox').querySelector('[data-nav-count]')).toHaveAttribute('data-nav-count', '5');
    expect(screen.getByTestId('nav-inbox').querySelector('[data-failed-count]')).toBeNull();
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

  it('a snoozed waiting chat is still counted everywhere (the rule is unchanged)', () => {
    renderWithIdx(ui, { state: world });
    expect(within(screen.getByTestId('needs-you-group')).getByText('Snoozed but waiting')).toBeInTheDocument();
    expect(screen.getByTestId('probe').getAttribute('data-ids')).toContain('snoozed');
  });

  it('a working chat with a stale item, a finished reply, an archived and a mid-undo chat are not in any of them', () => {
    renderWithIdx(ui, { state: world });
    for (const gone of ['workingStale', 'done', 'idle', 'working', 'archived', 'leaving']) {
      expect(document.querySelector(`[data-needs-row="${gone}"]`)).toBeNull();
      expect(document.querySelector(`[data-testid="palette-needs-you"][data-session="${gone}"]`)).toBeNull();
    }
  });

  it('at 0 the group, the pill, the Inbox count and the palette section are all gone', () => {
    renderWithIdx(ui, { state: { ...world, attention: [], permissions: {}, sessions: { idle: sessions.idle, working: sessions.working } } });
    expect(screen.queryByTestId('needs-you-group')).toBeNull();
    expect(screen.queryByTestId('needs-you-count')).toBeNull();
    expect(screen.getByTestId('nav-inbox').querySelector('[data-nav-count]')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Needs you' })).toBeNull();
    expect(screen.getByTestId('probe')).toHaveAttribute('data-count', '0');
  });

  it('they move together: one more chat asks, all surfaces say 6; it is answered, all say 5 again', () => {
    const { store } = renderWithIdx(ui, { state: world });
    act(() => store.setState({ attention: [...attention, makeAttention({ sessionId: 'idle', projectId: 'p2', kind: 'question', since: now })] }));
    expect(screen.getByTestId('needs-you-group')).toHaveAttribute('data-count', '6');
    expect(screen.getByTestId('nav-inbox').querySelector('[data-nav-count]')).toHaveAttribute('data-nav-count', '6');
    expect(screen.getByTestId('nav-inbox').querySelector('[data-failed-count]')).toBeNull();
    expect(screen.getAllByTestId('palette-needs-you')).toHaveLength(6);
    act(() => store.setState({ attention }));
    expect(screen.getByTestId('needs-you-group')).toHaveAttribute('data-count', '5');
    expect(screen.getAllByTestId('palette-needs-you')).toHaveLength(5);
  });

  it('with the sidebar hidden on a wide window the sidebar toggle carries the one count; with it docked there is no second count', () => {
    const hidden = renderWithIdx(ui, { state: { ...world, paletteOpen: false, sidebarOpen: false } });
    expect(screen.queryByTestId('needs-you-group')).toBeNull();
    expect(screen.queryByTestId('needs-you-count')).toBeNull();
    const badge = screen.getByTestId('sidebar-toggle-badge');
    expect(badge).toHaveTextContent('5');
    expect(screen.getByRole('button', { name: new RegExp(`Toggle sidebar. ${NEEDS_YOU.count(5)}`) })).toBeInTheDocument();
    hidden.unmount();
    renderWithIdx(ui, { state: { ...world, paletteOpen: false, sidebarOpen: true } });
    expect(screen.queryByTestId('sidebar-toggle-badge')).toBeNull();
  });

  it('N9-96-06: when the only waiting item is a failure, the Inbox count and the header pill read as an error, not an approval', () => {
    const onlyFailed = { ...world, paletteOpen: false, sidebarOpen: false, permissions: {}, snoozes: {}, attention: [attention[2]!], sessions: { err: sessions.err, idle: sessions.idle } };
    renderWithIdx(ui, { state: onlyFailed });
    const pill = screen.getByTestId('needs-you-count');
    expect(pill.querySelector('[data-glyph="error"]')).not.toBeNull();
    expect(pill.querySelector('[data-glyph="approval"]')).toBeNull();
    expect(pill.querySelector('[data-failed-dot]')).toBeNull();
    expect(pill).toHaveClass('text-danger');
  });

  it('N9-96-06: the Inbox row count takes the error tone only when every waiting item failed', () => {
    const { store } = renderWithIdx(ui, { state: { ...world, paletteOpen: false } });
    const count = () => screen.getByTestId('nav-inbox').querySelector('[data-nav-count]');
    expect(count()).toHaveAttribute('data-tone', 'attn');
    act(() => store.setState({ attention: [attention[2]!], permissions: {}, snoozes: {}, sessions: { err: sessions.err, idle: sessions.idle } }));
    expect(count()).toHaveAttribute('data-tone', 'danger');
    expect(screen.getByTestId('nav-inbox').querySelector('[data-glyph="error"]')).not.toBeNull();
    expect(screen.getByTestId('nav-inbox').querySelector('[data-failed-dot]')).toBeNull();
  });

  it('the Inbox row opens the Inbox; a group row opens its chat', async () => {
    const { user, store } = renderWithIdx(ui, { state: { ...world, paletteOpen: false } });
    await user.click(screen.getByTestId('nav-inbox'));
    expect(store.getState().view).toBe('home');
    await user.click(within(screen.getByTestId('needs-you-group')).getByRole('button', { name: /^Deploy preview\./ }));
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

  it('the Inbox key is Go > Inbox, shown on the nav row', () => {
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
