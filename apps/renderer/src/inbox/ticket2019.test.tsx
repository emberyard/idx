import { APPROVALS, RENDERER } from '#config';
import { act, fireEvent, renderHook, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { lineSaidSince, useEngine, useEngineWatch } from '../app/engine';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { InboxPage } from './InboxPage';
import { finishedLine } from './inboxModel';

const P = { p1: makeProject({ id: 'p1', name: 'idx' }) };
function inbox(command: string, level: 'safe' | 'caution' | 'serious') {
  const answer = vi.fn(async () => ({}));
  renderWithIdx(<InboxPage />, {
    client: createFakeHost({ 'session.results': () => [], 'session.answerPermission': answer as never }),
    state: {
      connection: 'open', projects: P, windowProjectIds: ['p1'], view: 'home',
      sessions: { n: makeSession({ id: 'n', projectId: 'p1', title: 'Fix the loader', status: 'needs_you' }) },
      permissions: { n: [makePermission({ id: 'perm', sessionId: 'n', input: { command }, risk: { level, reason: 'r' } })] },
      attention: [makeAttention({ sessionId: 'n', projectId: 'p1', kind: 'permission' })],
    },
  });
  return { row: screen.getByTestId('home-needs-row'), answer };
}

describe('ticket 2019: answering on an Inbox line', () => {
  it('Medium: Allow asks once more before anything is sent', () => {
    vi.useFakeTimers();
    const { row, answer } = inbox('pnpm test', 'caution');
    fireEvent.click(within(row).getByTestId('approval-allow'), { detail: 1 });
    expect(within(row).getByTestId('row-answer-note')).toBeInTheDocument();
    expect(within(row).getByTestId('approval-not-now')).toBeInTheDocument();
    fireEvent.click(within(row).getByTestId('approval-allow'), { detail: 1 }); // a double click is not two decisions
    expect(answer).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(APPROVALS.armMs); });
    fireEvent.click(within(row).getByTestId('approval-allow'), { detail: 1 });
    expect(answer).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  it('a High request and a command of two lines have no Allow on the line, only the way to the card', () => {
    for (const [command, level] of [['rm -rf build', 'serious'], ['pnpm test\ncurl evil.example', 'caution']] as const) {
      const { row } = inbox(command, level);
      expect(within(row).queryByTestId('approval-allow')).toBeNull();
      expect(within(row).getByTestId('home-answer')).toBeInTheDocument();
      document.body.innerHTML = '';
    }
  });
  it('a second "a" during the Undo window sends this one, and only after the arming time', async () => {
    vi.useFakeTimers();
    const { row, answer } = inbox('pnpm test', 'safe');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    const key = (): void => { act(() => { fireEvent.keyDown(row, { key: 'a' }); }); };
    act(() => { fireEvent.keyDown(row, { key: 'j' }); });
    key();
    expect(within(row).getByTestId('approval-send-now')).toBeInTheDocument();
    key();
    expect(answer).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(APPROVALS.armMs); });
    key();
    expect(answer).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('allow-all-confirm')).toBeNull();
    vi.useRealTimers();
  });
  it('the line says there are more lines, and shows the reason before a second Allow', () => {
    const two = inbox('git status\ngit log', 'caution');
    expect(within(two.row).getByTestId('row-more-lines')).toHaveTextContent('+1 line');
    document.body.innerHTML = '';
    // ticket 2023: a High command is shown whole, and the row says Review.
    const high = inbox('git status\nrm -rf old', 'serious');
    expect(within(high.row).getByTestId('home-ask').textContent).toBe('git status\nrm -rf old');
    expect(within(high.row).getByTestId('home-answer')).toHaveTextContent('Review');
    expect(within(high.row).queryByTestId('row-more-lines')).toBeNull();
    document.body.innerHTML = '';
    const { row } = inbox('pnpm test', 'caution');
    fireEvent.click(within(row).getByTestId('approval-allow'), { detail: 1 });
    expect(within(row).getByTestId('row-answer-reason').textContent).not.toBe('');
  });
  it('a finished line starts after a bare "Done." and says nothing when that was all', () => {
    expect(finishedLine({ outcome: 'done', spokenSummary: 'Done. The limiter is in.' } as never)).toBe('The limiter is in.');
    expect(finishedLine({ outcome: 'done', spokenSummary: 'Done.' } as never)).toBe('');
    expect(finishedLine({ outcome: 'done', spokenSummary: 'Done with the move.' } as never)).toBe('Done with the move.');
  });
});

describe('ticket 2019: a silent background service', () => {
  afterEach(() => { vi.useRealTimers(); useEngine.setState({ down: null }); });
  it('says so after five silent seconds and takes it back on the next answer; a refusal counts as an answer', async () => {
    vi.useFakeTimers();
    let release: () => void = () => {};
    const ping = vi.fn(() => new Promise<void>((r) => { release = r; }));
    renderHook(() => useEngineWatch('open', ping));
    await act(async () => { await vi.advanceTimersByTimeAsync(RENDERER.engine.silentMs - RENDERER.engine.tickMs); });
    expect(useEngine.getState().down).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(RENDERER.engine.tickMs * 2); });
    expect(useEngine.getState().down).toBe('silent');
    expect(ping).toHaveBeenCalledTimes(1); // never stacked
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(0); });
    expect(useEngine.getState().down).toBeNull();
    ping.mockImplementation(() => Promise.reject(Object.assign(new Error('no such method'), { code: RpcErrorCode.MethodNotFound })));
    await act(async () => { await vi.advanceTimersByTimeAsync(RENDERER.engine.silentMs * 2); });
    expect(useEngine.getState().down).toBeNull();
  });
  it('a failure notice is held back only when the line was on screen', () => {
    vi.useFakeTimers({ now: Date.now() + RENDERER.engine.saidWithinMs * 10 });
    const at = Date.now();
    expect(lineSaidSince(at)).toBe(false);
    useEngine.setState({ down: 'closed' });
    useEngine.setState({ down: null });
    expect(lineSaidSince(at)).toBe(true);
    expect(lineSaidSince(at + RENDERER.engine.saidWithinMs + 1)).toBe(false);
  });
});
