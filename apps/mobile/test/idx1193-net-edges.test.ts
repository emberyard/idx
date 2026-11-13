import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Permission, Session } from '@idx/protocol/schemas';
import { connect, loadCards, loadChat, loadHome, loadSafety, loadUsage, loadWaiting, allowFromInbox, denyFromInbox, pair } from '../src/net';
import { useApp } from '../src/store';

const origFetch = globalThis.fetch;
const origWs = globalThis.WebSocket;
afterEach(() => {
  globalThis.fetch = origFetch;
  globalThis.WebSocket = origWs;
  jest.useRealTimers();
  useApp.setState({
    projects: [], sessions: {}, attention: [], profiles: [], snoozes: [], chats: {},
    safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null },
    waiting: {}, cards: {}, labs: null, usage: null, homeLoaded: false, homeAt: null,
  });
});

const info = { app: 'idx', hostVersion: '0.1.60', protocol: { current: 1, min: 1 }, features: [], pairing: { native: true } };
const host = { origin: 'https://studio.tail1.ts.net', deviceId: 'dev1', token: 'ab'.repeat(32), label: 'studio.tail1.ts.net', pairedAt: 1 };
const session = (over: Partial<Session> = {}): Session => ({ id: 's', projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1, ...over } as Session);
const perm = (id: string, ts: number, over: Partial<Permission> = {}): Permission => ({ id, sessionId: 's', tool: 'Bash', input: { command: 'ls' }, ts, risk: { level: 'safe', reason: 'Reads a directory.' }, ...over } as Permission);

class Sock {
  readyState = 0;
  url: string;
  protocols: unknown;
  options: { headers?: Record<string, string> };
  private ls = new Map<string, Array<(e: unknown) => void>>();
  constructor(url: string, protocols: unknown, options: { headers?: Record<string, string> }) {
    this.url = url;
    this.protocols = protocols;
    this.options = options;
    sockets.push(this);
  }
  addEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.ls.get(type) ?? [];
    list.push(fn);
    this.ls.set(type, list);
  }
  send(): void { /* handshake is not completed in this test */ }
  close(): void { this.readyState = 3; this.fire('close'); }
  fire(type: string, event: unknown = {}): void { for (const fn of this.ls.get(type) ?? []) fn(event); }
}
let sockets: Sock[] = [];

function installSocket(): void {
  sockets = [];
  globalThis.WebSocket = Sock as unknown as typeof WebSocket;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

describe('socket open and the removed-phone probe', () => {
  it('puts the bearer token in the socket headers, never the URL, and a 401 before open means the phone was removed', async () => {
    installSocket();
    const seen: Array<{ url: string; headers: Record<string, string> | undefined }> = [];
    globalThis.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
      seen.push({ url: String(url), headers: init?.headers as Record<string, string> });
      return { status: PHONE_REMOTE.http.unauthorized } as Response;
    }) as typeof fetch;
    const conn = connect(host);
    conn.start();
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.url).toBe('wss://studio.tail1.ts.net/ws');
    expect(sockets[0]!.url.includes(host.token)).toBe(false);
    expect(sockets[0]!.protocols).toBeUndefined();
    expect(sockets[0]!.options.headers).toEqual({ Authorization: `Bearer ${host.token}` });
    sockets[0]!.fire('close');
    await settle();
    expect(conn.state).toBe('unpaired');
    expect(seen).toEqual([{ url: 'https://studio.tail1.ts.net/', headers: { Authorization: `Bearer ${host.token}` } }]);
    const opened = sockets.length;
    await new Promise<void>((resolve) => { setTimeout(() => resolve(), 20); });
    expect(sockets.length).toBe(opened);
    conn.stop();
  });

  it('treats a 500 and a failed probe as try-again, and stop cancels the reconnect timer', async () => {
    jest.useFakeTimers();
    installSocket();
    const mode: { kind: 'status' | 'throw'; status: number } = { kind: 'status', status: 500 };
    globalThis.fetch = jest.fn(async () => {
      if (mode.kind === 'throw') throw new Error('offline');
      return { status: mode.status } as Response;
    }) as typeof fetch;
    const first = connect(host);
    first.start();
    sockets[0]!.fire('close');
    await jest.advanceTimersByTimeAsync(0);
    expect(first.state).toBe('offline');
    await jest.advanceTimersByTimeAsync(PHONE_REMOTE.app.retryMs[0] ?? 500);
    expect(sockets.length).toBe(2);
    first.stop();
    const stoppedAt = sockets.length;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(sockets.length).toBe(stoppedAt);

    mode.kind = 'throw';
    const second = connect(host);
    second.start();
    sockets.at(-1)!.fire('close');
    await jest.advanceTimersByTimeAsync(0);
    expect(second.state).toBe('offline');
    second.stop();
  });
});

describe('pairing and home loads that were not covered', () => {
  it('a Mac that accepts the probe but never answers pairing ends as could-not-pair when the pre-auth timer fires', async () => {
    jest.useFakeTimers();
    let signal: AbortSignal | undefined;
    globalThis.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith('/api/info')) return { status: 200, json: async () => info } as Response;
      signal = init?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }) as typeof fetch;
    const pending = pair({ origin: 'https://x.ts.net', code: 'ABCD2345' }, 'iPhone');
    await jest.advanceTimersByTimeAsync(PHONE_REMOTE.limits.preAuthTimeoutMs);
    await expect(pending).resolves.toEqual({ ok: false, error: 'failed' });
    expect(signal?.aborted).toBe(true);
  });

  it('a failed session list keeps the chats already held, a failed snooze list is none, and a failed labs read is Off', async () => {
    const kept = session({ id: 'kept', title: 'Kept' });
    useApp.setState({ sessions: { kept }, projects: [{ id: 'old', name: 'Old' } as never], snoozes: [{ sessionId: 'kept', wakeAt: 1 } as never], labs: [{ id: 'phone.chat-v2', state: 'on', projects: [] }] });
    const conn = {
      call: async (method: string) => {
        if (method === 'session.list' || method === 'snooze.list' || method === 'labs.get' || method === 'phone.usage' || method === 'safety.get') throw new Error(method);
        if (method === 'project.list') return [{ id: 'crop', name: 'Crop' }];
        if (method === 'attention.list' || method === 'profile.list') return [];
        return null;
      },
    } as unknown as Connection;
    await loadHome(conn);
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    const s = useApp.getState();
    expect(s.projects.map((p) => p.id)).toEqual(['crop']);
    expect(s.sessions.kept?.title).toBe('Kept');
    expect(s.snoozes).toEqual([]);
    expect(s.labs).toBeNull();
  });

  it('a failed safety read keeps the careful values already held', async () => {
    const prev = { trustByProject: { p: 'trusted' as const }, bypassConfirmed: {}, alwaysBypass: false, defaultMode: 'ask' as const };
    useApp.setState({ safety: prev });
    const conn = { call: async () => { throw new Error('safety.get failed'); } } as unknown as Connection;
    await loadSafety(conn);
    expect(useApp.getState().safety).toEqual(prev);
    const next = { call: async () => ({ trustByProject: {}, bypassConfirmed: { p: true }, alwaysBypass: true, defaultMode: 'allow' }) } as unknown as Connection;
    await loadSafety(next);
    expect(useApp.getState().safety.alwaysBypass).toBe(true);
    expect(useApp.getState().safety.bypassConfirmed).toEqual({ p: true });
  });

  it('a Mac that refuses phone.usage reads as no usage screen', async () => {
    useApp.setState({ usage: { enabled: true } as never });
    const conn = { call: async () => { throw new Error('method not found'); } } as unknown as Connection;
    await loadUsage(conn);
    expect(useApp.getState().usage).toBeNull();
  });

  it('a chat snapshot drops resolved requests and keeps only text still streaming on a working chat', async () => {
    useApp.setState({
      sessions: { s: session({ status: 'working' }) },
      chats: { s: { messages: [], pending: [], streaming: { keep: 'partial', drop: 'already delivered' }, loaded: false } },
    });
    const pending = [perm('done', 1, { resolvedAs: 'allow' }), perm('open', 2)];
    const messages = [{ id: 'drop', sessionId: 's', role: 'assistant', parts: [{ type: 'text', text: 'hi' }], ts: 3 }];
    const conn = { call: async () => ({ messages, pendingPermissions: pending }) } as unknown as Connection;
    await loadChat(conn, 's');
    const chat = useApp.getState().chats.s!;
    expect(chat.pending.map((p) => p.id)).toEqual(['open']);
    expect(chat.streaming).toEqual({ keep: 'partial' });
    useApp.setState({ sessions: { s: session({ status: 'idle' }) } });
    const idle = { call: async () => ({ messages: [], pendingPermissions: [] }) } as unknown as Connection;
    await loadChat(idle, 's');
    expect(useApp.getState().chats.s?.streaming).toEqual({});
  });

  it('waiting chips drop a failed read, an empty read, a resolved-only read, and chats no longer asked', async () => {
    useApp.setState({ waiting: { a: perm('stale', 1), gone: perm('extra', 1), b: perm('b', 1) } });
    const conn = {
      call: async (_method: string, params: { id: string }) => {
        if (params.id === 'a') return { messages: [], pendingPermissions: [perm('newer', 5, { resolvedAs: 'deny' }), perm('older', 1), perm('mid', 3)] };
        if (params.id === 'b') throw new Error('down');
        return { messages: [], pendingPermissions: [] };
      },
    } as unknown as Connection;
    await loadWaiting(conn, ['a', 'b', 'c']);
    expect(Object.keys(useApp.getState().waiting)).toEqual(['a']);
    expect(useApp.getState().waiting.a?.id).toBe('older');
  });

  it('deny answers only the request that was pressed, and a thrown answer leaves the chip', async () => {
    useApp.setState({ waiting: { a: perm('p1', 1), b: perm('p2', 1, { sessionId: 'b' }) } });
    const calls: Array<[string, unknown]> = [];
    let fail = false;
    const conn = {
      call: async (method: string, params: { id: string }) => {
        calls.push([method, params]);
        if (method === 'session.messages') {
          const id = params.id === 'a' ? 'p1' : 'p2';
          return { messages: [], pendingPermissions: [perm(id, 1, { sessionId: params.id })] };
        }
        if (fail) throw new Error('no');
        return {};
      },
    } as unknown as Connection;
    expect(await denyFromInbox(conn, 'a', 'other')).toBe(false);
    expect(calls.some(([m]) => m === 'session.answerPermission')).toBe(false);
    expect(await denyFromInbox(conn, 'a', 'p1')).toBe(true);
    expect(calls.filter(([m]) => m === 'session.answerPermission')).toEqual([['session.answerPermission', { id: 'a', permissionId: 'p1', decision: 'deny' }]]);
    expect(useApp.getState().waiting.b?.id).toBe('p2');
    expect(useApp.getState().waiting.a).toBeUndefined();
    fail = true;
    expect(await denyFromInbox(conn, 'b', 'p2')).toBe(false);
    expect(useApp.getState().waiting.b?.id).toBe('p2');
  });

  it('inbox Allow answers a low or medium tool only when that same request is still the one waiting', async () => {
    const calls: string[] = [];
    const pendingFor = new Map<string, Permission>();
    const conn = {
      call: async (method: string, params: { id: string; permissionId?: string }) => {
        if (method === 'session.answerPermission') { calls.push(params.permissionId ?? ''); return {}; }
        return { messages: [], pendingPermissions: pendingFor.get(params.id) ? [pendingFor.get(params.id)!] : [] };
      },
    } as unknown as Connection;
    pendingFor.set('hi', perm('h', 1, { risk: { level: 'serious', reason: 'Deletes files.' } }));
    pendingFor.set('ask', perm('q', 1, { isQuestion: true }));
    pendingFor.set('held', perm('z', 1, { held: { reason: 'r', label: 'l', key: 'k' } }));
    pendingFor.set('moved', perm('newer', 2));
    pendingFor.set('low', perm('low', 1));
    pendingFor.set('med', perm('med', 1, { risk: { level: 'caution', reason: 'Runs tests.' } }));
    useApp.setState({ waiting: { hi: perm('h', 1), ask: perm('q', 1), held: perm('z', 1), moved: perm('old', 1), low: perm('low', 1), med: perm('med', 1), other: perm('keep', 1) } });
    expect(await allowFromInbox(conn, 'hi', 'h')).toBe(false);
    expect(await allowFromInbox(conn, 'ask', 'q')).toBe(false);
    expect(await allowFromInbox(conn, 'held', 'z')).toBe(false);
    expect(await allowFromInbox(conn, 'moved', 'old')).toBe(false);
    expect(calls).toEqual([]);
    expect(await allowFromInbox(conn, 'low', 'low')).toBe(true);
    expect(await allowFromInbox(conn, 'med', 'med')).toBe(true);
    expect(calls).toEqual(['low', 'med']);
    const left = useApp.getState().waiting;
    expect(left.low).toBeUndefined();
    expect(left.med).toBeUndefined();
    expect(left.other?.id).toBe('keep');
    expect(left.hi?.id).toBe('h');
  });

  it('a failed project.cards read leaves the cards already held', async () => {
    const held = { p: { projectId: 'p', branch: 'main' } as never };
    useApp.setState({ cards: held });
    const fail = { call: async () => { throw new Error('no cards'); } } as unknown as Connection;
    await loadCards(fail);
    expect(useApp.getState().cards).toEqual(held);
    const ok = { call: async () => ({ cards: [{ projectId: 'q', branch: 'dev' }] }) } as unknown as Connection;
    await loadCards(ok);
    expect(Object.keys(useApp.getState().cards)).toEqual(['q']);
  });
});
