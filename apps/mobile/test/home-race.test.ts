import { describe, expect, it } from '@jest/globals';
import type { Connection } from '@idx/phone-core';
import type { Message } from '@idx/protocol/schemas';
import { cancelPhoneLoads, loadChat, loadHome } from '../src/net';
import { resetData, useApp } from '../src/store';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

const msg = (id: string): Message => ({ id, sessionId: 'a', role: 'user', parts: [{ type: 'text', text: id }], ts: 1 } as Message);

describe('stale phone loads', () => {
  it('a slower home load does not replace a newer one', async () => {
    resetData();
    const slow = deferred<unknown>();
    const slowConn = { call: async (m: string) => (m === 'project.list' ? slow.promise : m.endsWith('.list') ? [] : null) } as unknown as Connection;
    const first = loadHome(slowConn);
    const fast = { call: async (m: string) => (m === 'project.list' ? [{ id: 'new' }] : m.endsWith('.list') ? [] : null) } as unknown as Connection;
    await loadHome(fast);
    expect(useApp.getState().projects.map((p) => p.id)).toEqual(['new']);
    slow.resolve([{ id: 'old' }]);
    await first;
    expect(useApp.getState().projects.map((p) => p.id)).toEqual(['new']);
  });

  it('forgetting the Mac drops an in-flight home load', async () => {
    resetData();
    const slow = deferred<unknown>();
    const pending = loadHome({ call: async (m: string) => (m === 'project.list' ? slow.promise : m.endsWith('.list') ? [] : null) } as unknown as Connection);
    cancelPhoneLoads();
    resetData();
    slow.resolve([{ id: 'old' }]);
    await pending;
    expect(useApp.getState().homeLoaded).toBe(false);
    expect(useApp.getState().projects).toEqual([]);
  });

  it('a slower read of one chat does not replace a newer read, and another chat still lands', async () => {
    resetData();
    const slow = deferred<{ messages: Message[]; pendingPermissions: [] }>();
    const oldLoad = loadChat({ call: async () => slow.promise } as unknown as Connection, 'a');
    await loadChat({ call: async () => ({ messages: [msg('new')], pendingPermissions: [] }) } as unknown as Connection, 'a');
    await loadChat({ call: async () => ({ messages: [msg('bee')], pendingPermissions: [] }) } as unknown as Connection, 'b');
    slow.resolve({ messages: [msg('old')], pendingPermissions: [] });
    await oldLoad;
    expect(useApp.getState().chats.a?.messages.map((m) => m.id)).toEqual(['new']);
    expect(useApp.getState().chats.b?.messages.map((m) => m.id)).toEqual(['bee']);
  });
});
