import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RENDERER } from '#config';
import type { ConnectionStatus } from '../host/rpc';
import { RECONNECT_NOTICE, useReconnectNotice } from './useReconnectNotice';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('useReconnectNotice (IDX-49: quiet reconnect)', () => {
  const Q = RENDERER.reconnect.quietMs;
  const hook = () => renderHook(({ c }: { c: ConnectionStatus }) => useReconnectNotice(c), { initialProps: { c: 'open' as ConnectionStatus } });

  it('a drop that recovers within the quiet window never shows the notice', () => {
    const h = hook();
    h.rerender({ c: 'closed' });
    act(() => { vi.advanceTimersByTime(Q / 2); });
    h.rerender({ c: 'connecting' });
    act(() => { vi.advanceTimersByTime(Q / 4); });
    h.rerender({ c: 'open' });
    act(() => { vi.advanceTimersByTime(Q * 2); });
    expect(h.result.current).toBe(false);
  });

  it('an outage that lasts shows it (through connecting retries) and hides it on open', () => {
    const h = hook();
    h.rerender({ c: 'closed' });
    act(() => { vi.advanceTimersByTime(Q / 2); });
    h.rerender({ c: 'connecting' });
    h.rerender({ c: 'closed' }); // a retry failed: the timer keeps running from the first drop
    act(() => { vi.advanceTimersByTime(Q / 2 - 1); });
    expect(h.result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(h.result.current).toBe(true);
    h.rerender({ c: 'open' });
    expect(h.result.current).toBe(false);
  });

  it('the notice is one calm line that says the place is kept', () => {
    expect(RECONNECT_NOTICE).toBe('Reconnecting to the host. Your place is kept, and it tries again on its own.');
  });

  it('the quiet window is a few seconds', () => {
    expect(Q).toBeGreaterThanOrEqual(2_000);
    expect(Q).toBeLessThanOrEqual(10_000);
  });
});
