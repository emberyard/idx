import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DevServer } from '../host/preload';
import { getPreloadMock as pm } from '../test/preloadMock';
import { hostPort, useDevServers } from './devServer';

describe('useDevServers (IDX-65)', () => {
  it('asks main (listening ports, HTTP-verified), never terminal text, and updates live', async () => {
    const vite: DevServer = { url: 'http://localhost:5173', port: 5173, pid: 1, process: 'node' };
    vi.mocked(pm().browser.devServers).mockResolvedValue([vite]);
    let push: (s: DevServer[]) => void = () => {};
    vi.mocked(pm().browser.onDevServers).mockImplementation((_p, cb) => { push = cb; return () => {}; });
    const { result } = renderHook(() => useDevServers('p1'));
    await waitFor(() => expect(result.current).toEqual([vite]));
    expect(pm().browser.devServers).toHaveBeenCalledWith('p1');
    act(() => push([]));
    expect(result.current).toEqual([]);
  });
  it('does not ask main when there is no project', () => {
    vi.mocked(pm().browser.devServers).mockClear();
    renderHook(() => useDevServers(''));
    expect(pm().browser.devServers).not.toHaveBeenCalled();
  });
  it('formats host:port', () => {
    expect(hostPort('http://localhost:5173/')).toBe('localhost:5173');
  });
});
