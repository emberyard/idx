import { afterEach, describe, expect, it, vi } from 'vitest';
import { IPC } from '../shared/ipc';
import { createShutdown, startApp, type StartupDeps } from './startup';

function setup() {
  const order: string[] = [];
  let restart: ((ep: { port: number; token: string }) => void) | null = null;
  const d: StartupDeps = {
    registerIpc: () => { order.push('ipc'); },
    installMenu: () => { order.push('menu'); },
    supervisor: {
      start: async () => { order.push('supervisor.start'); return { port: 4100, token: 'a' }; },
      onReady: (cb) => { restart = cb; return () => {}; },
      ready: async () => ({ port: 4100, token: 'a' }),
      retryNow: () => { order.push('retryNow'); },
    },
    firstReadyTimeoutMs: 20_000,
    hostStartFailed: async () => { order.push('failed'); return 'quit' as const; },
    host: {
      connect: (ep) => { order.push(`connect:${ep.port}`); },
      onEvent: (ev) => { order.push(`sub:${ev}`); return () => {}; },
    },
    windows: {
      restore: async () => { order.push('restore'); return { opened: 2, skipped: 0 }; },
      broadcast: (c, p) => { order.push(`broadcast:${c}:${JSON.stringify(p)}`); },
    },
    attention: { refresh: async () => { order.push('attention'); } },
    updater: { start: () => { order.push('updater'); } },
    log: () => {},
  };
  return { d, order, restart: (port: number) => restart?.({ port, token: 'b' }) };
}

describe('startApp', () => {
  it('registers IPC before any window, connects before restore, restores before attention/updates', async () => {
    const { d, order } = setup();
    await startApp(d);
    expect(order).toEqual(['ipc', 'menu', 'supervisor.start', 'connect:4100', 'sub:attention.changed', 'restore', 'attention', 'updater']);
  });
  it('on host restart: reconnects and tells every window the new endpoint', async () => {
    const { d, order, restart } = setup();
    await startApp(d);
    order.length = 0;
    restart(4200);
    expect(order).toEqual(['connect:4200', `broadcast:${IPC.hostChanged}:${JSON.stringify({ url: 'ws://127.0.0.1:4200/?token=b', port: 4200, token: 'b' })}`]);
  });
});

describe('startApp when the host never becomes ready', () => {
  afterEach(() => { vi.useRealTimers(); });
  const never = (): Promise<{ port: number; token: string }> => new Promise(() => {});

  it('times out, asks the user, and Quit stops before restoring any window', async () => {
    vi.useFakeTimers();
    const { d, order } = setup();
    d.supervisor.start = async () => { order.push('supervisor.start'); return never(); };
    const p = startApp(d);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(order).not.toContain('failed');
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toBe(false);
    expect(order).toEqual(['ipc', 'menu', 'supervisor.start', 'failed']);
  });

  it('Retry restarts the host now and continues startup once it is ready', async () => {
    vi.useFakeTimers();
    const { d, order } = setup();
    d.supervisor.start = async () => { order.push('supervisor.start'); return never(); };
    d.hostStartFailed = async () => { order.push('failed'); return 'retry'; };
    d.supervisor.ready = async () => ({ port: 4300, token: 'r' });
    const p = startApp(d);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(p).resolves.toBe(true);
    expect(order).toEqual(['ipc', 'menu', 'supervisor.start', 'failed', 'retryNow', 'connect:4300', 'sub:attention.changed', 'restore', 'attention', 'updater']);
  });
});

describe('createShutdown', () => {
  it('runs once, in order: mark quitting, flush, stop host, close connection', async () => {
    const order: string[] = [];
    const s = createShutdown({
      windows: { setQuitting: () => { order.push('quitting'); } },
      persister: { flush: async () => { order.push('flush'); } },
      supervisor: { stop: async () => { order.push('stop'); } },
      host: { close: () => { order.push('close'); } },
    });
    expect(s.done).toBe(false);
    await Promise.all([s.run(), s.run()]);
    expect(order).toEqual(['quitting', 'flush', 'stop', 'close']);
    expect(s.done).toBe(true);
  });
});

