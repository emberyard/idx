import { CLOSE_MANY, PUT_AWAY } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import type { Mock } from 'vitest';

const bm = () => pm().browser as unknown as Record<'onState' | 'openTab' | 'closeTab', Mock>;
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { CloseManyDialog } from './closeMany';
import { OpenNowDialog } from './OpenNowDialog';
import { forgetHelpers, openPageForChat } from './helpers';
import { archiveMany } from '../store/putAway';
import { useCloseMany, useOpenNow } from './state';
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
beforeEach(() => { act(() => { useCloseMany.getState().set(null); useOpenNow.getState().close(); }); forgetHelpers('a'); });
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

describe('ticket 598: the Open now list', () => {
  it('lists browser tabs, terminals and chats with their idle age; a working chat has no Archive', async () => {
    bm().onState.mockImplementation(((_p: string, cb: (s: unknown) => void) => { cb({ tabs: [{ id: 'b1', title: 'Docs', url: 'https://d/', loadedAt: T0 - 5 * 60_000 }, { id: 'b2', title: '', url: '', loadedAt: null }] }); return () => undefined; }) as never);
    renderWithIdx(<OpenNowDialog />, { state: state() as never });
    act(() => { useOpenNow.getState().open('p1'); });
    const dlg = await screen.findByRole('dialog');
    const sec = (k: string) => dlg.querySelector(`[data-open-now-section=${k}]`) as HTMLElement;
    expect(sec('browser').getAttribute('data-count')).toBe('2');
    expect(within(sec('browser')).getByText(C.loaded('5m'))).toBeTruthy();
    expect(within(sec('browser')).getByText(C.ageNone)).toBeTruthy(); // never loaded: no age, not 0
    expect(sec('terminals').getAttribute('data-count')).toBe('2'); // the chat's own terminal is not listed
    expect(sec('chats').getAttribute('data-count')).toBe('4');
    expect(within(sec('chats')).getByText(C.idle('3h'))).toBeTruthy();
    expect(within(sec('chats')).queryByRole('button', { name: `${C.putAwayRow}: Busy one` })).toBeNull();
    expect(within(sec('chats')).getByRole('button', { name: `${C.putAwayRow}: Old idea` })).toBeTruthy();
    expect(sec('servers')).toBeNull();
  });
  it('Close all browser tabs closes each one; the count is on the button', async () => {
    bm().onState.mockImplementation(((_p: string, cb: (s: unknown) => void) => { cb({ tabs: [{ id: 'b1', title: 'A', url: 'https://a/', loadedAt: T0 }, { id: 'b2', title: 'B', url: 'https://b/', loadedAt: T0 }] }); return () => undefined; }) as never);
    const { user } = renderWithIdx(<OpenNowDialog />, { state: state({ sessions: {}, terminals: {} }) as never });
    act(() => { useOpenNow.getState().open('p1'); });
    await user.click(await screen.findByRole('button', { name: C.closeAllIn(2) }));
    expect(bm().closeTab).toHaveBeenCalledWith('p1', 'b1');
    expect(bm().closeTab).toHaveBeenCalledWith('p1', 'b2');
  });
  it('an empty project says so', async () => {
    bm().onState.mockImplementation((() => () => undefined) as never);
    renderWithIdx(<OpenNowDialog />, { state: state({ sessions: {}, terminals: {} }) as never });
    act(() => { useOpenNow.getState().open('p1'); });
    expect(await screen.findByText(C.empty)).toBeTruthy();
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
