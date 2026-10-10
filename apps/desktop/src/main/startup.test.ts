import { describe, expect, it } from 'vitest';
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
    },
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

