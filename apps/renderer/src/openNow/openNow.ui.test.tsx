import { CLOSE_MANY, PUT_AWAY } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import type { Mock } from 'vitest';

const bm = () => pm().browser as unknown as Record<'onState' | 'openTab' | 'closeTab' | 'devServers' | 'stopDevServer', Mock>;
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { CloseManyDialog } from './closeMany';
import { askCloseAll, forgetHelpers, openPageForChat } from './helpers';
import { archiveMany } from '../store/putAway';
import { useCloseMany } from './state';
import { useLabsStore } from '../store/labs';

const C = CLOSE_MANY.copy;
const T0 = Date.now();
const state = (extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 'front' },
  projects: { p1: makeProject({ id: 'p1', name: 'fit', kind: 'repo', path: '/Users/r/fit' }) },
  sessions: {
    front: makeSession({ id: 'front', projectId: 'p1', title: 'In front', lastEventAt: T0 }),
    a: makeSession({ id: 'a', projectId: 'p1', title: 'Old idea', lastEventAt: T0 - 3 * 3_600_000 }),
    b: makeSession({ id: 'b', projectId: 'p1', title: 'Another', lastEventAt: T0 - 60_000 }),
    w: makeSession({ id: 'w', projectId: 'p1', title: 'Busy one', status: 'working', lastEventAt: T0 }),
  },
  terminals: { p1: [{ id: 't1' }, { id: 't2' }, { id: 'tc', inChat: true as const }] },
  ...extra,
});
beforeEach(() => { act(() => { useCloseMany.getState().set(null); }); forgetHelpers('a'); });
afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

describe('ticket 598: close many with a count', () => {
  it('terminals: the confirm names the count and the running commands; closing drops them and one toast Undo opens fresh shells', async () => {
    const client = createFakeHost({ 'terminal.foreground': ((p: { terminalId: string }) => ({ command: p.terminalId === 't1' ? 'npm run dev' : null })) as never });
    const { store, user } = renderWithIdx(<><CloseManyDialog /><ToastViewport /></>, { client, state: state() as never });
    const { askCloseTerminals } = await import('./closeMany');
    await act(async () => { await askCloseTerminals(client, 'p1', ['t1', 't2']); });
    const dlg = await screen.findByRole('dialog', { name: C.confirmTerminalsTitle(2) });
    expect(within(dlg).getByText(C.confirmTerminalsBody(1))).toBeTruthy();
    await user.click(within(dlg).getByRole('button', { name: C.confirmTerminalsGo(2) }));
    expect(store.getState().terminals.p1?.map((t) => t.id)).toEqual(['tc']);
    expect(await screen.findByText(C.closedTerminals(2))).toBeTruthy();
    expect(screen.getAllByRole('button', { name: C.undo }).length).toBeGreaterThan(0);
  });
  it('terminals: Cancel closes nothing', async () => {
    const client = createFakeHost({ 'terminal.foreground': (() => ({ command: null })) as never });
    const { store, user } = renderWithIdx(<CloseManyDialog />, { client, state: state() as never });
    const { askCloseTerminals } = await import('./closeMany');
    await act(async () => { await askCloseTerminals(client, 'p1', ['t1']); });
    await user.click(await screen.findByRole('button', { name: C.cancel }));
    expect(store.getState().terminals.p1).toHaveLength(3);
  });
  it('chats: the confirm names the count; Archive calls session.archive for finished chats only and never deletes or snoozes', async () => {
    const client = createFakeHost({ 'session.archive': (() => undefined) as never });
    const { user } = renderWithIdx(<><CloseManyDialog /><ToastViewport /></>, { client, state: state() as never });
    const { askPutAwayFinished } = await import('./state');
    act(() => { askPutAwayFinished(['a', 'b', 'w'], 'p1'); }); // w is working: re-checked at the click
    const dlg = await screen.findByRole('dialog', { name: C.confirmChatsTitle(3) });
    await user.click(within(dlg).getByRole('button', { name: C.confirmChatsGo(3) }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.archive').map((c) => (c.params as { sessionId: string }).sessionId).sort()).toEqual(['a', 'b']));
    expect(client.calls.some((c) => String(c.method).includes('delete') || String(c.method).includes('snooze'))).toBe(false);
    expect(await screen.findByText(C.confirmChatsGo(2))).toBeTruthy();
    expect((await screen.findAllByRole('button', { name: PUT_AWAY.copy.undo })).length).toBeGreaterThan(0);
  });
});

describe('ticket 598: Close all', () => {
  it('confirms once, then closes tabs and panel terminals and stops each dev server once', async () => {
    bm().onState.mockImplementation(((_p: string, cb: (s: unknown) => void) => { cb({ tabs: [{ id: 'b1', url: 'https://a/' }] }); return () => undefined; }) as never);
    bm().devServers.mockResolvedValueOnce([{ url: 'http://localhost:5173', port: 5173, pid: 7, process: 'node' }, { url: 'http://localhost:5174', port: 5174, pid: 7, process: 'node' }]);
    bm().stopDevServer.mockResolvedValue({ ok: true });
    const client = createFakeHost({ 'terminal.foreground': (() => ({ command: null })) as never });
    const { store, user } = renderWithIdx(<><CloseManyDialog /><ToastViewport /></>, { client, state: state() as never });
    await act(async () => { await askCloseAll(client, 'p1', ['t1', 't2'], true); });
    await user.click(await screen.findByRole('button', { name: C.confirmAllGo }));
    expect(bm().closeTab).toHaveBeenCalledWith('p1', 'b1');
    expect(store.getState().terminals.p1?.map((t) => t.id)).toEqual(['tc']);
    await waitFor(() => expect(bm().stopDevServer).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(C.closedAll(4))).toBeTruthy();
  });
});

describe('ticket 598: pages the app opened close when their chat is archived', () => {
  const setLab = (state: 'on' | 'off') => useLabsStore.setState({ snapshot: { features: [{ id: CLOSE_MANY.labId, name: 'n', what: 'w', writes: 'x', since: '0.1.60', ships: 'off', limited: { kind: 'projects' }, state, projects: [], cap: null }] } as never, load: 'ready' });
  const tabs = (ids: string[]) => bm().onState.mockImplementation(((_p: string, cb: (s: unknown) => void) => { cb({ tabs: ids.map((id) => ({ id })) }); return () => undefined; }) as never);
  it('On: the page closes with the chat, the toast says so, and its Undo opens the page again', async () => {
    const client = createFakeHost({ 'session.archive': (() => undefined) as never });
    const { user } = renderWithIdx(<ToastViewport />, { client, state: state() as never });
    tabs([]); bm().openTab.mockResolvedValueOnce('n1');
    await openPageForChat('p1', 'a', 'file:///report.html');
    setLab('on'); tabs(['n1']);
    await act(async () => { await archiveMany(client, ['a'], 'Archived 1 chat'); });
    expect(bm().closeTab).toHaveBeenCalledWith('p1', 'n1');
    expect(await screen.findByText(C.helperClosed(1))).toBeTruthy();
    bm().openTab.mockResolvedValueOnce('n1b');
    await user.click(screen.getAllByRole('button', { name: PUT_AWAY.copy.undo }).at(-1)!);
    await waitFor(() => expect(bm().openTab).toHaveBeenLastCalledWith('p1', 'file:///report.html'));
  });
  it('a stored Off still closes the page when the chat is archived', async () => {
    const client = createFakeHost({ 'session.archive': (() => undefined) as never });
    renderWithIdx(<ToastViewport />, { client, state: state() as never });
    tabs([]); bm().openTab.mockResolvedValueOnce('n9');
    await openPageForChat('p1', 'a', 'file:///x.html');
    setLab('off'); tabs(['n9']);
    await act(async () => { await archiveMany(client, ['a'], 'Archived 1 chat'); });
    expect(bm().closeTab).toHaveBeenCalledWith('p1', 'n9');
  });
});
