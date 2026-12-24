import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRODUCT_NAME, QUIT_GUARD, UPDATE_READY, UPDATE_RESTART_SHEET } from '#config';
import type { Session } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as preloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { RestartSheet } from './RestartSheet';
import { UpdatePill } from './UpdatePill';
import { UpdateProgress } from './UpdateProgress';
import { activeChats, armUpdate, requestRestart, resetRestartSheet, sheetState } from './restartSheetState';

const S = UPDATE_RESTART_SHEET;
const row = (id: string, status: string, over: Record<string, unknown> = {}) => ({ id, title: `Chat ${id}`, status, archived: false, ...over }) as unknown as Session;

function setup(list: () => Promise<Session[]> | Session[]) {
  const p = preloadMock();
  vi.mocked(p.update.getStatus).mockResolvedValue({ state: 'ready', version: '0.2.0' });
  vi.mocked(p.update.onStatus).mockImplementation(() => () => {});
  vi.mocked(p.update.install).mockResolvedValue(undefined);
  const host = createFakeHost({ 'session.list': list });
  const ui = renderWithIdx(<><UpdatePill /><RestartSheet /></>, { client: host });
  return { p, host, ui };
}

describe('IDX-1558: Restart to Update asks in the app, at once', () => {
  beforeEach(() => resetRestartSheet());
  afterEach(() => { resetRestartSheet(); vi.useRealTimers(); });

  it('picks only chats that are working or waiting, never archived ones, and names an untitled chat', () => {
    expect(activeChats([row('a', 'working'), row('b', 'needs_you'), row('c', 'idle'), row('d', 'working', { archived: true }), row('e', 'working', { title: '' })]))
      .toEqual([{ id: 'a', title: 'Chat a', waiting: false }, { id: 'b', title: 'Chat b', waiting: true }, { id: 'e', title: 'New chat', waiting: false }]);
  });

  it('the sheet is on screen with "Checking chats…" before the host answers (slow host), and installs nothing yet', async () => {
    let answer: (r: Session[]) => void = () => {};
    const { p } = setup(() => new Promise<Session[]>((r) => { answer = r; }));
    await userEvent.click(await screen.findByRole('button', { name: 'Restart' }));
    const sheet = await screen.findByTestId('restart-sheet');
    expect(sheet.getAttribute('data-stage')).toBe('checking');
    expect(within(sheet).getByText(S.checking)).toBeTruthy();
    expect(p.update.install).not.toHaveBeenCalled();
    await act(async () => { answer([row('a', 'working')]); });
    expect(screen.getByTestId('restart-sheet').getAttribute('data-stage')).toBe('chats');
    expect(p.update.install).not.toHaveBeenCalled();
  });

  it('lists working and waiting chats; Cancel has the focus and Esc closes without installing', async () => {
    const { p } = setup(() => [row('a', 'working'), row('b', 'needs_you'), row('c', 'idle')]);
    await userEvent.click(await screen.findByRole('button', { name: 'Restart' }));
    const list = await screen.findByTestId('restart-sheet-chats');
    expect(within(list).getByText('Chat a')).toBeTruthy();
    expect(within(list).getByText(S.stateWorking('stops'))).toBeTruthy();
    expect(within(list).getByText('Chat b')).toBeTruthy();
    expect(within(list).getByText(S.stateWaiting)).toBeTruthy();
    expect(within(list).queryByText('Chat c')).toBeNull();
    // IDX-1597: the confirm has two buttons, Restart now (primary, not red) and Cancel; "When they finish" lives on the card.
    expect(screen.queryByRole('button', { name: UPDATE_READY.whenFinish })).toBeNull();
    expect(screen.getByRole('heading', { name: S.title(PRODUCT_NAME) })).toBeTruthy();
    expect(screen.getByRole('button', { name: S.restartNow }).className).not.toMatch(/danger/);
    expect(screen.getByRole('button', { name: S.restartNow })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId('restart-sheet-cancel'));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('restart-sheet')).toBeNull());
    expect(p.update.install).not.toHaveBeenCalled();
  });

  it('IDX-1604: lists the detached jobs that will keep running, under the chats that will stop; none listed when none run', async () => {
    const p = preloadMock();
    vi.mocked(p.update.getStatus).mockResolvedValue({ state: 'ready', version: '0.2.0' });
    vi.mocked(p.update.onStatus).mockImplementation(() => () => {});
    const host = createFakeHost({
      'session.list': () => [row('a', 'working')],
      'running.list': () => ({ enabled: true, checkedAt: 1, truncated: false, limits: { longHours: 6, silentMinutes: 30, tokenThousands: 5000 }, counts: { total: 1, flagged: 0, long: 0, silent: 0, orphan: 0, token: 0, leftover: 0, keepsRunning: 1 },
        items: [{ id: 'task:d', kind: 'detached', name: 'npm run dev', project: 'Alpha', alive: 'proven' }] }) as never,
    });
    renderWithIdx(<><UpdatePill /><RestartSheet /></>, { client: host });
    await userEvent.click(await screen.findByRole('button', { name: 'Restart' }));
    const keeps = await screen.findByTestId('restart-sheet-keeps');
    expect(keeps).toHaveTextContent(QUIT_GUARD.keepsRunning(1));
  });

  it('Update now installs, and tells main the window already asked (no native box)', async () => {
    const { p } = setup(() => [row('a', 'working')]);
    await userEvent.click(await screen.findByRole('button', { name: 'Restart' }));
    await userEvent.click(await screen.findByRole('button', { name: S.restartNow }));
    expect(p.update.install).toHaveBeenCalledTimes(1);
    expect(p.update.install).toHaveBeenCalledWith({ confirmed: true });
  });

  it('nobody working or waiting: installs straight away, no sheet choices', async () => {
    const { p } = setup(() => [row('a', 'idle')]);
    await userEvent.click(await screen.findByRole('button', { name: 'Restart' }));
    await waitFor(() => expect(p.update.install).toHaveBeenCalledWith({ confirmed: true }));
  });

  it('a host that fails shows "could not check" and does not install; Cancel is the default', async () => {
    const { p } = setup(() => Promise.reject(new Error('host gone')));
    await userEvent.click(await screen.findByRole('button', { name: 'Restart' }));
    expect(await screen.findByText(QUIT_GUARD.unknownMessage)).toBeTruthy();
    expect(screen.getByRole('button', { name: S.retry })).toBeTruthy();
    expect(screen.getByRole('button', { name: S.restartAnyway })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId('restart-sheet-cancel'));
    expect(p.update.install).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('restart-sheet-cancel'));
    expect(p.update.install).not.toHaveBeenCalled();
  });

  it('a host that never answers shows "could not check" after the limit; Retry asks again; Update anyway installs only on that click', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;
    const { p } = setup(() => { calls += 1; return new Promise<Session[]>(() => {}); });
    await act(async () => { requestRestart(document.body); });
    expect(sheetState().stage).toBe('checking');
    await act(async () => { await vi.advanceTimersByTimeAsync(QUIT_GUARD.checkTimeoutMs + 50); });
    expect(await screen.findByText(QUIT_GUARD.unknownMessage)).toBeTruthy();
    expect(p.update.install).not.toHaveBeenCalled();
    await act(async () => { screen.getByRole('button', { name: S.retry }).click(); });
    expect(calls).toBe(2);
    expect(screen.getByTestId('restart-sheet').getAttribute('data-stage')).toBe('checking');
    await act(async () => { await vi.advanceTimersByTimeAsync(QUIT_GUARD.checkTimeoutMs + 50); });
    expect(p.update.install).not.toHaveBeenCalled();
    await act(async () => { screen.getByRole('button', { name: S.restartAnyway }).click(); });
    expect(p.update.install).toHaveBeenCalledWith({ confirmed: true });
  });

  describe('Update when they finish', () => {
    it('installs only after the last working chat ends, never before', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      let rows = [row('a', 'working'), row('b', 'needs_you')];
      const { p } = setup(() => rows);
      await act(async () => { requestRestart(document.body); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      await act(async () => { armUpdate(); });
      expect(sheetState()).toMatchObject({ armed: true, stage: 'closed' });
      await act(async () => { await vi.advanceTimersByTimeAsync(S.armedPollMs * 3); });
      expect(p.update.install).not.toHaveBeenCalled();
      rows = [row('b', 'needs_you')]; // one chat ended, one still waits for the person
      await act(async () => { await vi.advanceTimersByTimeAsync(S.armedPollMs * 2); });
      expect(p.update.install).not.toHaveBeenCalled();
      rows = [row('a', 'idle'), row('b', 'idle')];
      await act(async () => { await vi.advanceTimersByTimeAsync(S.armedPollMs * 2); });
      expect(p.update.install).toHaveBeenCalledTimes(1);
      expect(p.update.install).toHaveBeenCalledWith({ confirmed: true });
      expect(sheetState().armed).toBe(false);
    });

    it('a host that stops answering keeps it waiting; a new send keeps it waiting too (it is not cancelled, it just does not install)', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      let mode: 'idle' | 'silent' | 'working' = 'silent';
      const { p } = setup(() => (mode === 'silent' ? new Promise<Session[]>(() => {}) : mode === 'idle' ? [] : [row('a', 'working')]));
      await act(async () => { requestRestart(document.body); });
      await act(async () => { await vi.advanceTimersByTimeAsync(QUIT_GUARD.checkTimeoutMs + 50); });
      await act(async () => { screen.getByRole('button', { name: S.retry }).click(); mode = 'working'; });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      await act(async () => { armUpdate(); });
      mode = 'silent';
      await act(async () => { await vi.advanceTimersByTimeAsync(QUIT_GUARD.checkTimeoutMs * 3); });
      expect(p.update.install).not.toHaveBeenCalled();
      expect(sheetState().armed).toBe(true);
      mode = 'working'; // the person sent a new message
      await act(async () => { await vi.advanceTimersByTimeAsync(S.armedRetryMs * 2); });
      expect(p.update.install).not.toHaveBeenCalled();
    });

    it('ticket 1926: a dev server in a terminal tab does not hold it for ever; only a chat does', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { p, host } = setup(() => []);
      host.handlers['restart.preview'] = () => ({ chats: [], commands: [{ id: 't1', command: 'node', projectId: 'p1' }] });
      await act(async () => { armUpdate(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(S.armedPollMs); });
      expect(p.update.install).toHaveBeenCalledWith({ confirmed: true });
    });

    it('Cancel update disarms it, and nothing installs afterwards', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      let rows = [row('a', 'working')];
      const { p } = setup(() => rows);
      await act(async () => { requestRestart(document.body); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      await act(async () => { armUpdate(); });
      const { disarmUpdate } = await import('./restartSheetState');
      await act(async () => { disarmUpdate(); });
      rows = [];
      await act(async () => { await vi.advanceTimersByTimeAsync(S.armedPollMs * 4); });
      expect(p.update.install).not.toHaveBeenCalled();
    });
  });

  it('while armed the card says why it waits and offers Restart now and Cancel; Cancel stops it', async () => {
    const { p } = setup(() => [row('a', 'working')]);
    const ui = renderWithIdx(<UpdateProgress />, { state: { sessions: { a: row('a', 'working') } } });
    await act(async () => { armUpdate(); });
    const card = await ui.findByTestId('update-progress');
    expect(card.getAttribute('data-waiting')).toBe('true');
    expect(within(card).getByTestId('update-ready-reason')).toHaveTextContent('Waiting for 1 chat to finish.');
    expect(within(card).getByRole('button', { name: UPDATE_READY.restartNow })).toBeTruthy();
    await userEvent.click(within(card).getByTestId('update-ready-cancel'));
    expect(sheetState().armed).toBe(false);
    expect(p.update.install).not.toHaveBeenCalled();
  });
});
