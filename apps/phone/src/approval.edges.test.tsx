import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { PendingAllowToasts, pressPendingAllow, pressPendingAllowAll, resetPendingAllows, setAllowSender } from './parts/Approve';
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
