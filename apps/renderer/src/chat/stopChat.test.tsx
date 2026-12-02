import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePrefs } from '../theme/prefs';
import type { MenuCommand } from '../host/preload';
import { getPreloadMock as pm } from '../test/preloadMock';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { CHAT_STOP } from '#config';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { Sidebar } from '../sidebar/Sidebar';
import { DEFAULT_NAV } from '../store/nav';
import { applySessionEvent } from '../store/reduce';
import { noteAutoStops, loadLive } from '../store/hydrate';
import { useToasts } from '../ui/Toast';
import { StopChatDialogs, useClosingHelp, useStopChatConfirm } from './stopChat';
import { SessionHeader } from './SessionHeader';

// ticket 1571: this fixture holds chats idle for a long time; the tuck-away rule has its own tests (sidebar/tuckAway.test.tsx).
beforeEach(() => { usePrefs.getState().update({ tuckAwayDays: 0 }); });

const now = Date.now();
const state = (live: Record<string, true>) => ({
  activeProjectId: 'p1', windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
  sessionsLoad: { p1: { status: 'ready' as const, error: null } },
  activeSessionByProject: { p1: 'a' },
  nav: { ...DEFAULT_NAV, expanded: ['p1'] },
  live,
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', status: 'idle', lastEventAt: now, providerSessionId: 'prov-a' }),
    b: makeSession({ id: 'b', projectId: 'p1', title: 'Write docs', status: 'idle', lastEventAt: now - 1000, providerSessionId: 'prov-b' }),
    c: makeSession({ id: 'c', projectId: 'p1', title: 'Fresh one', status: 'idle', lastEventAt: now - 2000 }),
  },
});
const rowDots = (title: string) => within(screen.getByRole('button', { name: new RegExp(title) })).getAllByRole('img')[0]!;
const openMenu = (title: string) => {
  const row = screen.getByRole('button', { name: new RegExp(title) });
  fireEvent.contextMenu(row);
  return screen.getByRole('menu', { name: 'Chat actions' });
};
afterEach(() => { useStopChatConfirm.getState().close(); useClosingHelp.getState().hide(); useToasts.setState({ items: [] }); localStorage.removeItem(CHAT_STOP.tipSeenKey); });

describe('ticket 232: live state', () => {
  it("'live' events add and remove a chat; a repeat changes nothing", () => {
    const st = state({});
    const on = applySessionEvent(st as never, { sessionId: 'a', type: 'live', live: true });
    expect(on).toEqual({ live: { a: true } });
    const same = applySessionEvent({ ...st, live: { a: true } } as never, { sessionId: 'a', type: 'live', live: true });
    expect(same).toEqual({});
    const off = applySessionEvent({ ...st, live: { a: true, b: true } } as never, { sessionId: 'a', type: 'live', live: false, why: 'idle' });
    expect(off).toEqual({ live: { b: true } });
  });
  it('loadLive reads session.liveIds; a host without it leaves the state alone', async () => {
    const host = createFakeHost({ 'session.liveIds': () => ['a', 'b'] });
    const { store } = renderWithIdx(<div />, { client: host });
    await loadLive(host, store);
    expect(store.getState().live).toEqual({ a: true, b: true });
    const old = createFakeHost();
    store.setState({ live: { z: true } });
    await loadLive(old, store);
    expect(store.getState().live).toEqual({ z: true });
  });
  it('the first stop the host chose shows one tip; a stop you asked for, and later stops, show none', () => {
    noteAutoStops([{ sessionId: 'a', type: 'live', live: false, why: 'stopped from Diagnostics' }]);
    expect(useToasts.getState().items).toHaveLength(0);
    noteAutoStops([{ sessionId: 'a', type: 'live', live: false, why: 'idle' }]);
    expect(useToasts.getState().items.map((t) => t.title)).toEqual([CHAT_STOP.copy.tipTitle]);
    noteAutoStops([{ sessionId: 'b', type: 'live', live: false, why: 'over the cap' }]);
    expect(useToasts.getState().items).toHaveLength(1);
  });
});

describe('ticket 232: sidebar', () => {
  it('a started chat with no running program shows a quiet outline and the tooltip; a live one is filled; an unstarted one is neither', () => {
    renderWithIdx(<Sidebar />, { state: state({ a: true }) });
    expect(screen.getByRole('button', { name: /Fix login/ }).getAttribute('aria-description') ?? '').not.toContain(CHAT_STOP.copy.stoppedTitle);
    // ticket 1159: no ring any more; a stopped chat has no mark and says why in the row's hover text.
    const stoppedRow = screen.getByRole('button', { name: /Write docs/ });
    expect(stoppedRow.querySelector('[data-glyph]')).toBeNull();
    expect(stoppedRow).toHaveAttribute('aria-description', expect.stringContaining(CHAT_STOP.copy.stoppedTitle));
    expect(screen.getByRole('button', { name: /Fresh one/}).getAttribute('aria-description') ?? '').not.toContain(CHAT_STOP.copy.stoppedTitle);
  });
  it('the row menu has Stop chat, enabled only while the chat runs', () => {
    renderWithIdx(<Sidebar />, { state: state({ a: true }) });
    fireEvent.click(within(openMenu('Fix login')).getByRole('menuitem', { name: 'More' }));
    const live = screen.getByRole('menuitem', { name: /^Stop/ });
    expect(live).not.toHaveAttribute('aria-disabled', 'true');
    expect(live).toHaveTextContent(CHAT_STOP.copy.menuHint);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  });
  it('Stop chat on an idle chat releases it at once and says it stays in the list', async () => {
    const host = createFakeHost({ 'session.release': () => ({ stopped: true }) });
    const { user } = renderWithIdx(<Sidebar />, { client: host, state: state({ a: true }) });
    fireEvent.click(within(openMenu('Fix login')).getByRole('menuitem', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: /^Stop/ }));
    await waitFor(() => expect(host.calls.some((c) => c.method === 'session.release')).toBe(true));
    expect(host.calls.some((c) => c.method === 'processes.stop')).toBe(false);
    await waitFor(() => expect(useToasts.getState().items.map((t) => t.title)).toContain(CHAT_STOP.copy.stoppedToast('Fix login')));
  });
  it('a busy chat is never stopped without asking: Keep going leaves it, Stop chat stops it', async () => {
    const host = createFakeHost({ 'session.release': () => ({ stopped: false, reason: 'working' }), 'processes.stop': () => ({ stopped: true }) });
    const { user } = renderWithIdx(<><Sidebar /><StopChatDialogs /></>, { client: host, state: state({ a: true }) });
    fireEvent.click(within(openMenu('Fix login')).getByRole('menuitem', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: /^Stop/ }));
    const dialog = await screen.findByRole('dialog', { name: CHAT_STOP.copy.confirmTitle });
    expect(dialog).toHaveAccessibleDescription(/It is working on a reply/);
    await user.click(within(dialog).getByRole('button', { name: CHAT_STOP.copy.confirmKeep }));
    expect(host.calls.some((c) => c.method === 'processes.stop')).toBe(false);
    fireEvent.click(within(openMenu('Fix login')).getByRole('menuitem', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: /^Stop/ }));
    const again = await screen.findByRole('dialog', { name: CHAT_STOP.copy.confirmTitle });
    await user.click(within(again).getByRole('button', { name: CHAT_STOP.copy.confirmStop }));
    await waitFor(() => expect(host.calls).toContainEqual({ method: 'processes.stop', params: { sessionId: 'a' } }));
  });
  it('Esc keeps a busy chat going (the dialog answers like the Esc stop confirm)', async () => {
    const host = createFakeHost({ 'session.release': () => ({ stopped: false, reason: 'waiting for you' }) });
    const { user } = renderWithIdx(<><Sidebar /><StopChatDialogs /></>, { client: host, state: state({ a: true }) });
    fireEvent.click(within(openMenu('Fix login')).getByRole('menuitem', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: /^Stop/ }));
    await screen.findByRole('dialog', { name: CHAT_STOP.copy.confirmTitle });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CHAT_STOP.copy.confirmTitle })).toBeNull());
    expect(host.calls.some((c) => c.method === 'processes.stop')).toBe(false);
  });
});

describe('ticket 232: chat menu', () => {
  const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell', providerSessionId: 'prov-1' });
  const base = { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) }, sessions: { s1 } };
  it('Stop chat is in the chat menu; Help ▸ What closing means… opens the help text (ticket 639: it left the chat menu)', async () => {
    const subs: ((c: MenuCommand) => void)[] = [];
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { subs.push(cb); return () => {}; });
    function Keys() { useGlobalShortcuts(); return null; }
    const { user } = renderWithIdx(<><Keys /><SessionHeader /><StopChatDialogs /></>, { state: { ...base, live: { s1: true } } });
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    const menu = screen.getByRole('menu', { name: 'Chat' });
    await user.click(within(menu).getByRole('menuitem', { name: 'More' }));
    expect(within(menu).getByRole('menuitem', { name: /^Stop/ })).not.toHaveAttribute('aria-disabled', 'true');
    expect(within(menu).queryByRole('menuitem', { name: CHAT_STOP.closing.menu })).toBeNull();
    await user.keyboard('{Escape}');
    act(() => { for (const s of subs) s(CHAT_STOP.closing.menuCommand); });
    const help = await screen.findByRole('dialog', { name: CHAT_STOP.closing.title });
    for (const row of CHAT_STOP.closing.rows) expect(within(help).getByText(row.label)).toBeInTheDocument();
    expect(help).toHaveTextContent(/⌘W/);
    await act(async () => { useClosingHelp.getState().hide(); });
  });
  // ticket 632: the chat menu lists only what can work now; a stopped chat has no Stop row.
  it('a stopped chat has no Stop chat row', async () => {
    const { user } = renderWithIdx(<SessionHeader />, { state: base });
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    expect(within(screen.getByRole('menu', { name: 'Chat' })).queryByRole('menuitem', { name: /^Stop/ })).toBeNull();
  });
});
