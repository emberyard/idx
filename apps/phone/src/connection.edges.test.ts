import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { WebSocketLike } from '@idx/protocol/rpc';
import { Connection, pairedNow, socketUrl } from './connection';

/** A socket that stays closed until `open()`, and emits `close` from `close()`. */
class GateSocket implements WebSocketLike {
  static made: GateSocket[] = [];
  readyState = 0;
  closed = false;
  readonly sent: string[] = [];
  private readonly listeners: Record<string, Array<(event: unknown) => void>> = {};

  constructor() { GateSocket.made.push(this); }

  addEventListener(type: 'open' | 'close' | 'error' | 'message', listener: (event: unknown) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }

  emit(type: string, event: unknown): void {
    for (const listener of this.listeners[type] ?? []) listener(event);
  }

  open(): void {
    this.readyState = 1;
    this.emit('open', {});
  }

  send(data: string): void { this.sent.push(data); }

  close(): void {
    this.closed = true;
    this.readyState = 3;
    this.emit('close', {});
  }
}

function connect(probe: () => Promise<boolean>): Connection {
  GateSocket.made = [];
  return new Connection('ws://phone.local/ws', probe, () => new GateSocket() as unknown as WebSocket);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('pairing probe and socket url', () => {
  it('treats only HTTP 401 as unpaired, and a failed probe rejects', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce({ status: 401 });
    expect(await pairedNow()).toBe(false);
    fetchMock.mockResolvedValueOnce({ status: 200 });
    expect(await pairedNow()).toBe(true);
    fetchMock.mockResolvedValueOnce({ status: 503 });
    expect(await pairedNow()).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('/', { method: 'HEAD', cache: 'no-store', credentials: 'same-origin' });
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    await expect(pairedNow()).rejects.toThrow('network down');
  });

  it('uses wss on https and ignores the page path', () => {
    expect(socketUrl({ protocol: 'https:', host: 'phone.local:8443' } as Location)).toBe('wss://phone.local:8443/ws');
    expect(socketUrl({ protocol: 'http:', host: 'phone.local' } as Location)).toBe('ws://phone.local/ws');
  });
});

describe('reconnect and removal', () => {
  it('a close before open with a 401 probe stays unpaired and does not retry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const c = connect(async () => false);
    c.start();
    GateSocket.made[0]!.close();
    await vi.waitFor(() => expect(c.state).toBe('unpaired'));
    await vi.advanceTimersByTimeAsync(PHONE_REMOTE.app.retryMs[PHONE_REMOTE.app.retryMs.length - 1]! + 50);
    expect(GateSocket.made).toHaveLength(1);
    c.retryNow();
    expect(GateSocket.made).toHaveLength(1);
    c.stop();
  });

  it('a probe that throws is still paired, so the phone backs off and tries once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const c = connect(async () => { throw new Error('probe failed'); });
    c.start();
    GateSocket.made[0]!.close();
    await vi.waitFor(() => expect(c.state).toBe('offline'));
    expect(GateSocket.made).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PHONE_REMOTE.app.retryMs[0]!);
    expect(GateSocket.made).toHaveLength(2);
    expect(c.state).toBe('connecting');
    c.stop();
  });

  it('call rejects while the socket is not online and does not write to it', async () => {
    const c = connect(async () => true);
    await expect(c.call('host.ping', {})).rejects.toThrow('offline');
    c.start();
    await expect(c.call('host.ping', {})).rejects.toThrow('offline');
    expect(GateSocket.made[0]!.sent).toEqual([]);
    c.stop();
  });

  it('handlers attached before start survive reconnect, and unsubscribe stops them', async () => {
    const c = connect(async () => true);
    const seen: string[] = [];
    const off = c.on('session.event', (payload) => { seen.push(payload.event.type); });
    c.start();
    GateSocket.made[0]!.open();
    await vi.waitFor(() => expect(c.state).toBe('online'));
    const frame = { jsonrpc: '2.0', method: 'session.event', params: { sessionId: 's1', event: { type: 'status', status: 'idle' } } };
    GateSocket.made[0]!.emit('message', { data: JSON.stringify(frame) });
    expect(seen).toEqual(['status']);
    off();
    GateSocket.made[0]!.emit('message', { data: JSON.stringify(frame) });
    expect(seen).toEqual(['status']);
    const later: string[] = [];
    c.on('session.event', (payload) => { later.push(payload.sessionId); });
    GateSocket.made[0]!.emit('message', { data: JSON.stringify(frame) });
    expect(later).toEqual(['s1']);
    c.stop();
  });

  it('stop cancels a pending backoff, and resume while offline connects at once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const c = connect(async () => true);
    c.start();
    GateSocket.made[0]!.open();
    await vi.waitFor(() => expect(c.state).toBe('online'));
    c.retryNow();
    expect(GateSocket.made).toHaveLength(1);
    GateSocket.made[0]!.close();
    await vi.waitFor(() => expect(c.state).toBe('offline'));
    c.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(GateSocket.made).toHaveLength(1);
    expect(await c.resume()).toBe('skipped');

    const again = connect(async () => true);
    again.start();
    GateSocket.made[0]!.close();
    await vi.waitFor(() => expect(again.state).toBe('offline'));
    expect(await again.resume()).toBe('retried');
    expect(GateSocket.made).toHaveLength(2);
    expect(again.state).toBe('connecting');
    again.stop();
  });

  it('a socket replaced while it is still connecting cannot mark the new one offline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const c = connect(async () => true);
    c.start();
    expect(GateSocket.made).toHaveLength(1);
    c.retryNow();
    expect(GateSocket.made).toHaveLength(2);
    GateSocket.made[1]!.open();
    await vi.waitFor(() => expect(c.state).toBe('online'));
    GateSocket.made[0]!.emit('close', {});
    expect(c.state).toBe('online');
    await vi.advanceTimersByTimeAsync(PHONE_REMOTE.app.retryMs[PHONE_REMOTE.app.retryMs.length - 1]! + 50);
    expect(GateSocket.made).toHaveLength(2);
    expect(c.state).toBe('online');
    c.stop();
  });
});
