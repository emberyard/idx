import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Permission } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { HoldButton, PendingAllowToasts, pressPendingAllow, pressPendingAllowAll, resetPendingAllows, setAllowSender } from './parts/Approve';
import { PermissionCard } from './parts/PermissionCard';
import { usePhone } from './store';

const conn = { call: vi.fn(async () => ({})), retryNow: vi.fn() } as unknown as Connection;

beforeEach(() => {
  resetPendingAllows();
  usePhone.setState({ conn: 'online' });
  vi.mocked(conn.call).mockReset();
  vi.mocked(conn.call).mockResolvedValue({} as never);
});

afterEach(() => {
  cleanup();
  resetPendingAllows();
  setAllowSender(() => undefined);
  vi.useRealTimers();
});

describe('armed Allow edges', () => {
  it('a second press, or an empty id, does not arm another send', () => {
    vi.useFakeTimers();
    const sent: Array<{ requestId: string; sessionId: string }> = [];
    setAllowSender((item) => { sent.push(item); });
    expect(pressPendingAllow('r1', 's1', 'Run the tests')).toBe(true);
    expect(pressPendingAllow('r1', 's1', 'Run the tests')).toBe(false);
    expect(pressPendingAllow('', 's1', 'blank')).toBe(false);
    expect(pressPendingAllow('r2', '', 'blank')).toBe(false);
    act(() => { vi.advanceTimersByTime(APPROVAL_FLOW.undoMs); });
    expect(sent).toEqual([{ requestId: 'r1', sessionId: 's1' }]);
  });

  it('Allow all skips ids already armed or blank, and a second batch of the same ids is nothing', () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    setAllowSender((item) => { sent.push(item.requestId); });
    expect(pressPendingAllow('already', 's1', 'First')).toBe(true);
    const batch = pressPendingAllowAll([
      { requestId: 'already', sessionId: 's1', title: 'First' },
      { requestId: '', sessionId: 's1', title: 'skip' },
      { requestId: 'fresh', sessionId: 's1', title: 'Second' },
    ]);
    expect(batch).toMatch(/^batch-/);
    expect(pressPendingAllowAll([{ requestId: 'already', sessionId: 's1' }, { requestId: 'fresh', sessionId: 's1' }])).toBeNull();
    act(() => { vi.advanceTimersByTime(APPROVAL_FLOW.undoMs); });
    expect(sent.sort()).toEqual(['already', 'fresh']);
  });

  it('closing the page drops an armed Allow and sends nothing', () => {
    vi.useFakeTimers();
    const sent: unknown[] = [];
    setAllowSender((item) => { sent.push(item); });
    render(<ConnContext.Provider value={conn}><PendingAllowToasts host /></ConnContext.Provider>);
    act(() => { expect(pressPendingAllow('r1', 's1', 'Ship')).toBe(true); });
    expect(screen.getByTestId('pending-allows')).toBeInTheDocument();
    fireEvent(window, new Event('pagehide'));
    expect(screen.queryByTestId('pending-allows')).toBeNull();
    act(() => { vi.advanceTimersByTime(APPROVAL_FLOW.undoMs + 50); });
    expect(sent).toEqual([]);
  });
});

describe('hold to allow from the keyboard', () => {
  it('Enter completes the hold, Space let go early sends nothing, and a repeated key does not start a second hold', () => {
    vi.useFakeTimers();
    const done = vi.fn();
    render(<HoldButton label="Hold" testId="h" onDone={done} />);
    const button = screen.getByTestId('h');
    fireEvent.keyDown(button, { key: 'a' });
    act(() => { vi.advanceTimersByTime(PHONE_WEB.holdMs + 20); });
    expect(done).not.toHaveBeenCalled();
    fireEvent.keyDown(button, { key: ' ' });
    act(() => { vi.advanceTimersByTime(PHONE_WEB.holdMs - 30); });
    fireEvent.keyUp(button, { key: ' ' });
    act(() => { vi.advanceTimersByTime(PHONE_WEB.holdMs); });
    expect(done).not.toHaveBeenCalled();
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyDown(button, { key: 'Enter', repeat: true });
    act(() => { vi.advanceTimersByTime(PHONE_WEB.holdMs); });
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe('an answer the Mac refuses', () => {
  it('shows the error and lets Deny be pressed again', async () => {
    vi.mocked(conn.call).mockRejectedValueOnce(new Error('The Mac dropped the answer.'));
    const permission = { id: 'r1', sessionId: 's1', tool: 'Bash', ts: 1, title: 'Run', input: { command: 'ls' }, risk: { level: 'safe', reason: 'Reads' } } as Permission;
    render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={permission} /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId('deny'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('The Mac dropped the answer.'));
    expect(screen.getByTestId('deny')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('deny'));
    await waitFor(() => expect(conn.call).toHaveBeenCalledTimes(2));
  });

  it('a thrown non-Error is shown as its string', async () => {
    vi.mocked(conn.call).mockRejectedValueOnce('offline');
    const permission = { id: 'r1', sessionId: 's1', tool: 'Bash', ts: 1, title: 'Run', input: { command: 'ls' }, risk: { level: 'safe', reason: 'Reads' } } as Permission;
    render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={permission} /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId('deny'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('offline'));
  });
});
