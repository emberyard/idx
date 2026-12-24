import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUIT_GUARD } from '@idx/protocol/config-desktop';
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
    hostStartFailed: async (_ready: Promise<unknown>) => { order.push('failed'); return 'quit' as const; },
    host: {
      connect: (ep) => { order.push(`connect:${ep.port}`); },
      onEvent: (ev) => { order.push(`sub:${ev}`); return () => {}; },
    },
    windows: {
      restore: async () => { order.push('restore'); return { opened: 2, skipped: 0 }; },
      broadcast: (c, p) => { order.push(`broadcast:${c}:${JSON.stringify(p)}`); },
      openEarly: (h) => { order.push(`early:${h?.id ?? 'fresh'}`); return h?.id ?? 'fresh-1'; },
      send: (id, c, p) => { order.push(`send:${id}:${c}:${(p as { port: number }).port}`); },
      hint: () => ({ id: 'w1', bounds: { x: 1, y: 2, width: 800, height: 600 } }),
    },
    windowHint: {
      read: () => { order.push('hint.read'); return { id: 'w1', bounds: { x: 0, y: 0, width: 800, height: 600 } }; },
      write: (h) => { order.push(`hint.write:${h.id}`); },
    },
    markWindowsReady: () => { order.push('ready'); },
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
    expect(order).toEqual(['ipc', 'menu', 'hint.read', 'early:w1', 'supervisor.start', 'connect:4100', 'sub:attention.changed', 'restore',
      'ready', expect.stringContaining(`broadcast:${IPC.hostChanged}:{"url":"ws://127.0.0.1:4100/`), 'hint.write:w1', 'attention', 'updater']);
  });
  it('IDX-30: the first window opens before the host is started, so it paints while the host boots', async () => {
    const { d, order } = setup();
    await startApp(d);
    expect(order.indexOf('early:w1')).toBeLessThan(order.indexOf('supervisor.start'));
    expect(order.indexOf('ready')).toBeGreaterThan(order.indexOf('restore'));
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
    expect(order).toEqual(['ipc', 'menu', 'hint.read', 'early:w1', 'supervisor.start', 'failed']);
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
    expect(order).toEqual(['ipc', 'menu', 'hint.read', 'early:w1', 'supervisor.start', 'failed', 'retryNow', 'connect:4300', 'sub:attention.changed', 'restore',
      'ready', expect.stringContaining(`broadcast:${IPC.hostChanged}:{"url":"ws://127.0.0.1:4300/`), 'hint.write:w1', 'attention', 'updater']);
  });
});

describe('startApp when the host is slow and comes up while the screen shows (IDX-550)', () => {
  it('a host that becomes ready under the silent-host screen continues startup and does not restart it', async () => {
    vi.useFakeTimers();
    const { d, order } = setup();
    d.supervisor.start = async () => { order.push('supervisor.start'); return new Promise<never>(() => undefined); };
    let seen: Promise<unknown> | undefined;
    d.hostStartFailed = async (ready) => { seen = ready; order.push('failed'); return 'ready'; };
    d.supervisor.ready = async () => ({ port: 4400, token: 'q' });
    const p = startApp(d);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(p).resolves.toBe(true);
    expect(seen).toBeInstanceOf(Promise);
    expect(order).not.toContain('retryNow');
    expect(order).toContain('connect:4400');
  });
});

describe('startApp when the host refuses a database (IDX-549)', () => {
  const never = (): Promise<never> => new Promise<never>(() => undefined);

  it('shows the Recovery screen at once (not after the 20 s timeout), and continues when the person acts and the host comes up', async () => {
    vi.useFakeTimers();
    const { d, order } = setup();
    let fire: (() => void) | undefined;
    let second: (() => void) | undefined;
    let calls = 0;
    d.supervisor.start = async () => { order.push('supervisor.start'); return never(); };
    d.supervisor.ready = async () => { order.push('ready.wait'); return { port: 4400, token: 'f' }; };
    d.fatal = {
      next: () => new Promise<void>((r) => { calls += 1; if (calls === 1) fire = r; else second = r; }),
      handle: async () => { order.push('recovery'); return 'retry'; },
    };
    const p = startApp(d);
    await vi.advanceTimersByTimeAsync(5);
    fire?.();
    await vi.advanceTimersByTimeAsync(5);
    await expect(p).resolves.toBe(true);
    expect(order).not.toContain('failed'); // the old "could not start" dialog never shows
    expect(order).toEqual(expect.arrayContaining(['supervisor.start', 'recovery', 'ready.wait', 'connect:4400']));
    expect(second).toBeDefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('Quit on the Recovery screen ends startup without restoring any window', async () => {
    vi.useFakeTimers();
    const { d, order } = setup();
    let fire: (() => void) | undefined;
    d.supervisor.start = async () => never();
    d.fatal = { next: () => new Promise<void>((r) => { fire = r; }), handle: async () => 'quit' };
    const p = startApp(d);
    await vi.advanceTimersByTimeAsync(5);
    fire?.();
    await vi.advanceTimersByTimeAsync(5);
    await expect(p).resolves.toBe(false);
    expect(order).not.toContain('restore');
  });

  it('a second refusal after Retry shows the screen again', async () => {
    vi.useFakeTimers();
    const { d } = setup();
    const fires: Array<() => void> = [];
    let handled = 0;
    d.supervisor.start = async () => never();
    d.supervisor.ready = async () => never();
    d.fatal = { next: () => new Promise<void>((r) => { fires.push(r); }), handle: async () => { handled += 1; return handled === 1 ? 'retry' : 'quit'; } };
    const p = startApp(d);
    await vi.advanceTimersByTimeAsync(5);
    fires[0]!();
    await vi.advanceTimersByTimeAsync(5);
    expect(handled).toBe(1);
    fires[1]!();
    await vi.advanceTimersByTimeAsync(5);
    await expect(p).resolves.toBe(false);
    expect(handled).toBe(2);
  });
});

describe('createShutdown', () => {
  it('runs once, in order: save the window hint, mark quitting, flush, stop host, close connection', async () => {
    const order: string[] = [];
    const s = createShutdown({
      saveHint: () => { order.push('hint'); },
      windows: { setQuitting: () => { order.push('quitting'); } },
      persister: { flush: async () => { order.push('flush'); } },
      supervisor: { stop: async () => { order.push('stop'); } },
      host: { close: () => { order.push('close'); } },
    });
    expect(s.done).toBe(false);
    await Promise.all([s.run(), s.run()]);
    expect(order).toEqual(['hint', 'quitting', 'flush', 'stop', 'close']);
    expect(s.done).toBe(true);
  });

  it('IDX-422: the run-state snapshot is written after the layout flush and before the host stops; a failing or hanging snapshot never blocks the quit', async () => {
    const order: string[] = [];
    const mk = (snapshotRunState: () => Promise<number>) => createShutdown({
      saveHint: () => { order.push('hint'); },
      windows: { setQuitting: () => { order.push('quitting'); } },
      persister: { flush: async () => { order.push('flush'); } },
      supervisor: { stop: async () => { order.push('stop'); } },
      host: { close: () => { order.push('close'); }, snapshotRunState },
      log: (m) => { order.push(`log:${m.slice(0, 22)}`); },
    });
    await mk(async () => { order.push('snapshot'); return 2; }).run();
    expect(order).toEqual(['hint', 'quitting', 'flush', 'snapshot', 'stop', 'close']);
    order.length = 0;
    await mk(async () => { throw new Error('host gone'); }).run();
    expect(order).toEqual(['hint', 'quitting', 'flush', 'log:run-state snapshot fai', 'stop', 'close']);
    order.length = 0;
    vi.useFakeTimers();
    const hung = mk(() => new Promise<number>(() => {})).run();
    await vi.advanceTimersByTimeAsync(QUIT_GUARD.snapshotTimeoutMs + 10);
    await hung;
    vi.useRealTimers();
    expect(order).toEqual(['hint', 'quitting', 'flush', 'stop', 'close']);
  });

  it('a failing host stop still closes the connection and finishes the quit', async () => {
    const order: string[] = [];
    const s = createShutdown({
      saveHint: () => { order.push('hint'); },
      windows: { setQuitting: () => { order.push('quitting'); } },
      persister: { flush: async () => { order.push('flush'); } },
      supervisor: { stop: async () => { order.push('stop'); throw new Error('ESRCH'); } },
      host: { close: () => { order.push('close'); } },
      log: () => { order.push('log'); },
    });
    await expect(s.run()).resolves.toBeUndefined();
    expect(s.done).toBe(true);
    expect(order).toEqual(['hint', 'quitting', 'flush', 'stop', 'log', 'close']);
  });
});

