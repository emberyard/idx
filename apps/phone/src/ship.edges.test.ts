import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrInfo } from '@idx/protocol/schemas';
import type { Connection } from './connection';
import { loadPr, markFixSent, putPr, usePr, usePrs } from './ship';

const pr = (number: number): PrInfo => ({ number }) as PrInfo;

beforeEach(() => {
  usePrs.setState({ byChat: {}, fixSentAt: {} });
});

describe('loadPr', () => {
  it('keeps a checks payload and does not ask for status', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'pr.checks') return { pr: pr(4), checks: [{ name: 'ci', status: 'pass' }], unavailable: undefined };
      throw new Error(method);
    });
    await loadPr({ call } as unknown as Connection, 's1');
    expect(usePrs.getState().byChat.s1).toMatchObject({ loaded: true, pr: { number: 4 } });
    expect(call.mock.calls.map((c) => c[0])).toEqual(['pr.checks']);
  });

  it('falls through to pr.status when checks are null', async () => {
    const call = vi.fn(async (method: string) => (method === 'pr.checks' ? null : pr(2)));
    await loadPr({ call } as unknown as Connection, 's1');
    expect(usePrs.getState().byChat.s1).toMatchObject({ loaded: true, pr: { number: 2 }, checks: [] });
  });

  it('a failed read with nothing loaded stores an empty loaded row', async () => {
    const call = vi.fn(async () => { throw new Error('no pr'); });
    await loadPr({ call } as unknown as Connection, 's1');
    expect(usePrs.getState().byChat.s1).toEqual({ pr: null, checks: [], loaded: true });
  });

  it('a failed read does not replace a push that already loaded', async () => {
    putPr('s1', { pr: pr(9), checks: [], loaded: true });
    const call = vi.fn(async () => { throw new Error('late'); });
    await loadPr({ call } as unknown as Connection, 's1');
    expect(usePrs.getState().byChat.s1?.pr).toMatchObject({ number: 9 });
  });

  it('a push that lands while checks are in flight is not overwritten by the slower read', async () => {
    let release: (value: unknown) => void = () => undefined;
    const gate = new Promise((resolve) => { release = resolve; });
    const call = vi.fn(async (method: string) => {
      if (method === 'pr.checks') return gate;
      throw new Error(method);
    });
    const pending = loadPr({ call } as unknown as Connection, 's1');
    putPr('s1', { pr: pr(7), checks: [{ name: 'ci', status: 'fail' }] as never, loaded: true });
    release({ pr: pr(1), checks: [], unavailable: 'stale' });
    await pending;
    expect(usePrs.getState().byChat.s1?.pr).toMatchObject({ number: 7 });
  });
});

describe('usePr', () => {
  it('asks once, again when the rerun key changes, and never when ask is off', async () => {
    const call = vi.fn(async () => ({ pr: pr(3), checks: [], unavailable: undefined }));
    const conn = { call } as unknown as Connection;
    const hook = renderHook(({ ask, key }: { ask: boolean; key: string }) => usePr(conn, 's1', ask, key), { initialProps: { ask: true, key: 'a' } });
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    hook.rerender({ ask: true, key: 'a' });
    await Promise.resolve();
    expect(call).toHaveBeenCalledTimes(1);
    hook.rerender({ ask: true, key: 'b' });
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    call.mockClear();
    hook.rerender({ ask: false, key: 'c' });
    await Promise.resolve();
    expect(call).not.toHaveBeenCalled();
    markFixSent('s1', 42);
    expect(usePrs.getState().fixSentAt.s1).toBe(42);
    expect(usePrs.getState().byChat.s1?.loaded).toBe(true);
  });

  it('does not ask without a chat id', async () => {
    const call = vi.fn();
    renderHook(() => usePr({ call } as unknown as Connection, null, true));
    await Promise.resolve();
    expect(call).not.toHaveBeenCalled();
  });
});
