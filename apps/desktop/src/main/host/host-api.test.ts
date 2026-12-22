import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostConnection, pingHost, type RpcLike } from './host-api';

type FakeClient = RpcLike & { calls: Array<[string, unknown]>; emit(e: string): void; drop(): void; closed: boolean };

function fakeClient(responses: Record<string, unknown>): FakeClient {
  const handlers = new Map<string, (p: unknown) => void>();
  const closeHandlers: Array<() => void> = [];
  const client: FakeClient = {
    calls: [],
    closed: false,
    async call(method, params) { client.calls.push([method, params]); return responses[method]; },
    on(event, cb) { handlers.set(event, cb); return () => handlers.delete(event); },
    onClose(cb) { closeHandlers.push(cb); },
    close() { client.closed = true; for (const h of closeHandlers) h(); },
    emit(e) { handlers.get(e)?.(undefined); },
    drop() { for (const h of closeHandlers) h(); },
  };
  return client;
}

const EP = { port: 4100, token: 'secret' };
const rawWindow = { id: 'w1', bounds: { x: 1, y: 2, width: 800, height: 600 }, projectIds: ['p1'], activeProjectId: 'p1', layout: { a: 1 } };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('HostConnection', () => {
  it('names the calls it is waiting on, oldest first, and forgets them when they end (IDX-1601)', async () => {
    let release: (v: unknown) => void = () => undefined;
    const c: RpcLike = { call: (method) => (method === 'project.list' ? new Promise((r) => { release = r; }) : Promise.resolve([])), on: () => () => undefined, onClose: () => undefined, close: () => undefined };
    const host = new HostConnection(() => c, 1000);
    host.connect(EP);
    expect(host.inFlightText()).toBe('');
    const waiting = host.projectList();
    await Promise.resolve();
    vi.setSystemTime(Date.now() + 14_200);
    expect(host.inFlightText()).toMatch(/^project\.list 14\.[0-9] s$/);
    release({ projects: [] });
    await waiting;
    expect(host.inFlightText()).toBe('');
  });

  it('maps window.list and drops malformed rows', async () => {
    const c = fakeClient({ 'window.list': [rawWindow, { id: 3 }] });
    const host = new HostConnection(() => c, 1000);
    host.connect(EP);
    expect(await host.windowList()).toEqual([rawWindow]);
    expect(c.calls).toEqual([['window.list', {}]]);
  });

  it('register / saveLayout send the flat Window shape with an object layout', async () => {
    const c = fakeClient({});
    const host = new HostConnection(() => c, 1000);
    host.connect(EP);
    await host.windowRegister({ ...rawWindow, layout: null });
    await host.windowSaveLayout({ ...rawWindow, activeProjectId: null });
    await host.windowUnregister('w1');
    expect(c.calls).toEqual([
      ['window.register', { ...rawWindow, layout: {} }],
      ['window.saveLayout', { ...rawWindow, activeProjectId: null }],
      ['window.unregister', { id: 'w1' }],
    ]);
  });

  it('maps attention.list and project.list', async () => {
    const c = fakeClient({
      'attention.list': [{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: 5 }, { kind: 'bogus' }, { sessionId: 's2', projectId: 'p1', kind: 'error', since: 6, summary: 'Background job failed: up.sh' }],
      'project.list': [{ id: 'p1', name: 'One', archived: false, path: '/code/one' }, { id: 'p2', name: 'Two' }],
    });
    const host = new HostConnection(() => c, 1000);
    host.connect(EP);
    // IDX-403: an item's own line comes through (a failed background job says so in its notification).
    expect(await host.attentionList()).toEqual([{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: 5 }, { sessionId: 's2', projectId: 'p1', kind: 'error', since: 6, summary: 'Background job failed: up.sh' }]);
    expect(await host.projectList()).toEqual([{ id: 'p1', name: 'One', archived: false, path: '/code/one' }, { id: 'p2', name: 'Two', archived: false }]);
  });

  it('IDX-159: project.list carries what the Dock needs (kind, pinned, order, last opened); yantra.detect', async () => {
    const c = fakeClient({
      'project.list': [{ id: 'p1', name: 'One', archived: false, kind: 'sandbox', quick: false, pinned: true, pinRank: 2, lastOpenedAt: 7 }, { id: 'p2', name: 'Two', kind: 'x', pinRank: 'no' }],
      'yantra.detect': { found: true },
    });
    const host = new HostConnection(() => c, 1000);
    host.connect(EP);
    expect(await host.projectList()).toEqual([
      { id: 'p1', name: 'One', archived: false, kind: 'sandbox', quick: false, pinned: true, pinRank: 2, lastOpenedAt: 7 },
      { id: 'p2', name: 'Two', archived: false },
    ]);
    expect(await host.yantraFound()).toBe(true);
  });

  it('IDX-30: oldest pending permission of a session, and Allow once on exactly that permission', async () => {
    const c = fakeClient({
      'session.messages': { messages: [], pendingPermissions: [{ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'ls' }, ts: 1 }, { id: 'perm2', tool: 'Edit', input: {} }] },
      'session.answerPermission': { id: 'perm1', resolvedAs: 'allow' },
    });
    const host = new HostConnection(() => c, 1000);
    host.connect(EP);
    expect(await host.pendingPermission('s1')).toEqual({ id: 'perm1', tool: 'Bash', input: { command: 'ls' } });
    expect(await host.allowOnce('s1', 'perm1')).toBe(true);
    expect(await host.denyOnce('s1', 'perm1')).toBe(true);
    expect(c.calls).toEqual([
      ['session.messages', { id: 's1', limit: 1 }],
      ['session.answerPermission', { id: 's1', permissionId: 'perm1', decision: 'allow' }],
      ['session.answerPermission', { id: 's1', permissionId: 'perm1', decision: 'deny' }],
    ]);
    const titled = new HostConnection(() => fakeClient({ 'session.list': [{ id: 's1', title: 'Fix login' }, { id: 7 }] }), 1000);
    titled.connect(EP);
    expect(await titled.sessionTitles()).toEqual({ s1: 'Fix login' });
    // quit guard: chats mid-turn or waiting on you (ticket 385), untitled ones named like the app names them.
    const busy = new HostConnection(() => fakeClient({ 'session.list': [
      { id: 's1', title: 'Fix login', status: 'working' }, { id: 's2', title: 'Idle one', status: 'idle' },
      { id: 's3', title: '', status: 'working' }, { id: 's4', title: 'Old', status: 'working', archived: true },
      { id: 's5', title: 'Approve rm', status: 'needs_you' }, { id: 's6', title: 'Old ask', status: 'needs_you', archived: true },
    ], 'running.list': { enabled: true, items: [] } }), 1000);
    busy.connect(EP);
    expect(await busy.activeChatLabels()).toEqual(['Fix login (working)', 'New chat (working)', 'Approve rm (waiting for you)']);
    expect(busy.hostDown).toBe(false);
    const none = new HostConnection(() => fakeClient({ 'session.messages': { messages: [], pendingPermissions: [] } }), 1000);
    none.connect(EP);
    expect(await none.pendingPermission('s1')).toBeNull();
    const refused = new HostConnection(() => ({ ...fakeClient({}), call: async () => { throw new Error('Conflict: already answered'); } }), 1000);
    refused.connect(EP);
    expect(await refused.allowOnce('s1', 'perm1')).toBe(false);
    expect(await refused.denyOnce('s1', 'perm1')).toBe(false);
  });

  it('IDX-1593: "Notify when a chat finishes" and the sound are on unless the person turned them off', async () => {
    const read = async (stored: Record<string, unknown>) => { const h = new HostConnection(() => fakeClient({ 'settings.get': stored }), 1000); h.connect(EP); return (await h.notifyPrefs()).finished; };
    expect(await read({})).toBe(true);
    expect(await read({ notifyFinished: false })).toBe(false);
    expect(await read({ notifyFinished: true })).toBe(true);
    expect(await read({ notifyAttention: true })).toBe(true);
    const sound = async (stored: Record<string, unknown>) => { const h = new HostConnection(() => fakeClient({ 'settings.get': stored }), 1000); h.connect(EP); return (await h.notifyPrefs()).sound; };
    expect(await sound({})).toBe(true);
    expect(await sound({ notifySound: false })).toBe(false);
    expect(await sound({ notifySound: true })).toBe(true);
  });

  it('notification kinds default on, quiet hours read as hours, and a failed snooze list is empty', async () => {
    const c = fakeClient({
      'settings.get': { notifyAttention: true, notifyKindQuestion: false, notifyQuietStart: 22, notifyQuietEnd: 7 },
      'session.list': [{ id: 's1', status: 'working' }, { id: 's2', status: 'working', archived: true }, { id: 's3', status: 'idle' }],
      'snooze.list': [{ sessionId: 's9' }],
      'orchestration.waiting': { rows: [{ childId: 'c1', mainId: 'm', projectId: 'p', task: 'Write tests', state: 'queued', createdAt: 5 }] },
      'limitResume.list': [{ sessionId: 's1', projectId: 'p', state: 'waiting', since: 1 }, { sessionId: 's2', state: 'sent' }],
    });
    const host = new HostConnection(() => c, 1000);
    host.connect(EP);
    expect(await host.notifyPrefs()).toMatchObject({ enabled: true, question: false, approval: true, quietStart: 22, quietEnd: 7, finished: true, sound: true });
    expect(await host.workingCount()).toBe(1);
    expect(await host.snoozedIds()).toEqual(['s9']);
    expect(await host.waitingWorkers()).toEqual([{ childId: 'c1', mainId: 'm', projectId: 'p', task: 'Write tests', state: 'queued', createdAt: 5 }]);
    const notices = await host.inboxNotices();
    expect(notices.map((n) => n.id)).toEqual(['limit:s1', 'worker:c1']);
    const down = new HostConnection(() => ({ ...fakeClient({}), call: async () => { throw new Error('down'); } }), 1000);
    down.connect(EP);
    expect(await down.snoozedIds()).toEqual([]);
    expect(await down.waitingWorkers()).toEqual([]);
    expect(await down.inboxNotices()).toEqual([]);
  });

  it('reconnect closes the old client and resyncs subscribers', () => {
    const clients = [fakeClient({}), fakeClient({})];
    const eps: unknown[] = [];
    const host = new HostConnection((ep) => { eps.push(ep); return clients[eps.length - 1]!; }, 1000);
    const cb = vi.fn();
    host.onEvent('attention.changed', cb);
    host.connect(EP);
    host.connect({ port: 4200, token: 'next' });
    expect(clients[0]!.closed).toBe(true);
    expect(eps).toEqual([EP, { port: 4200, token: 'next' }]);
    expect(cb).toHaveBeenCalledTimes(2); // resync fire on each connect
    clients[1]!.emit('attention.changed');
    expect(cb).toHaveBeenCalledTimes(3);
  });

  it('reconnects to the same endpoint after an unexpected socket close', async () => {
    const clients = [fakeClient({}), fakeClient({})];
    let n = 0;
    const host = new HostConnection(() => clients[n++]!, 1000);
    host.connect(EP);
    clients[0]!.drop();
    await vi.advanceTimersByTimeAsync(999);
    expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(n).toBe(2);
  });

  it('a dropped socket is not host-down while it is reconnecting (ticket 385)', async () => {
    const clients = [fakeClient({}), fakeClient({})];
    let n = 0;
    const host = new HostConnection(() => clients[n++]!, 1000);
    expect(host.hostDown).toBe(true);
    host.connect(EP);
    expect(host.hostDown).toBe(false);
    clients[0]!.drop();
    expect(host.hostDown).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(n).toBe(2);
    expect(host.hostDown).toBe(false);
    host.close();
    expect(host.hostDown).toBe(true);
  });

  it('does not reconnect after close()', async () => {
    let n = 0;
    const host = new HostConnection(() => { n += 1; return fakeClient({}); }, 1000);
    host.connect(EP);
    host.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(n).toBe(1);
  });

  it('throws when called before connect', async () => {
    await expect(new HostConnection(() => fakeClient({}), 1000).windowList()).rejects.toThrow(/not connected/);
  });
});

describe('pingHost', () => {
  it('true on reply, false on rejection or timeout, always closes', async () => {
    const ok = fakeClient({ 'host.ping': { pong: true, ts: 1 } });
    expect(await pingHost(EP, 100, () => ok)).toBe(true);
    expect(ok.closed).toBe(true);
    const bad: RpcLike = { call: async () => { throw new Error('ECONNREFUSED'); }, on: () => () => {}, onClose: () => {}, close: () => {} };
    expect(await pingHost(EP, 100, () => bad)).toBe(false);
    const hang: RpcLike = { call: () => new Promise(() => {}), on: () => () => {}, onClose: () => {}, close: () => {} };
    const p = pingHost(EP, 100, () => hang);
    await vi.advanceTimersByTimeAsync(100);
    expect(await p).toBe(false);
  });
});

describe('toViewRecord (IDX-65)', () => {
  it('keeps a popped-out browser tab view and its tab id', async () => {
    const { toViewRecord } = await import('./host-api');
    expect(toViewRecord({ id: 'v1', kind: 'browser', projectId: 'p1', ref: { tabId: 't1' }, windowId: 'w2', homeWindowId: 'w1' }))
      .toEqual({ id: 'v1', kind: 'browser', projectId: 'p1', ref: { tabId: 't1' }, windowId: 'w2', homeWindowId: 'w1' });
    expect(toViewRecord({ id: 'v1', kind: 'nope', projectId: 'p1', ref: {}, windowId: 'w2' })).toBeNull();
  });
});

describe('IDX-1644: the quit guard and the updater count helpers and background jobs', () => {
  const run = (items: unknown[], enabled = true) => ({ enabled, items });
  const item = (kind: string, sessionId: string | null, over: Record<string, unknown> = {}) => ({ id: `${kind}:${String(sessionId)}:${Math.random()}`, kind, name: 'x', sessionId, alive: 'proven', startedBy: { chatName: null }, ...over });
  const labels = async (responses: Record<string, unknown>): Promise<string[]> => {
    const h = new HostConnection(() => fakeClient(responses), 1000);
    h.connect(EP);
    return h.activeChatLabels();
  };
  const idle = { 'session.list': [{ id: 's1', title: 'Fix login', status: 'idle' }] };

  it('an idle chat with a live helper is busy', async () => {
    expect(await labels({ ...idle, 'running.list': run([item('helper', 's1')]) })).toEqual(['Fix login (1 helper running)']);
  });
  it('an idle chat with live background jobs is busy', async () => {
    expect(await labels({ ...idle, 'running.list': run([item('job', 's1'), item('job', 's1'), item('helper', 's1')]) })).toEqual(['Fix login (1 helper and 2 background jobs running)']);
  });
  it('a chat already listed as working is named once', async () => {
    expect(await labels({ 'session.list': [{ id: 's1', title: 'Fix login', status: 'working' }], 'running.list': run([item('helper', 's1')]) })).toEqual(['Fix login (working)']);
  });
  it('nothing live is nothing: records, detached jobs and archived chats do not count', async () => {
    expect(await labels({ ...idle, 'running.list': run([item('helper', 's1', { alive: 'record' }), item('detached', 's1'), item('agent', 's1')]) })).toEqual([]);
    expect(await labels({ ...idle, 'running.list': run([item('helper', 's1')], false) })).toEqual([]);
  });
  it('a failed or shapeless running list is "could not check", never nothing', async () => {
    await expect(labels({ ...idle })).rejects.toThrow();
    const h = new HostConnection(() => ({ ...fakeClient(idle), call: async (m: string) => { if (m === 'running.list') throw new Error('down'); return idle['session.list']; } }) as never, 1000);
    h.connect(EP);
    await expect(h.activeChatLabels()).rejects.toThrow();
  });
});

describe('ticket 1863: the job count an update waits for', () => {
  const host = (responses: Record<string, unknown>) => { const h = new HostConnection(() => fakeClient(responses), 1000); h.connect(EP); return h; };
  it('leaves out a detached job that survives the restart', async () => {
    expect(await host({ 'running.list': { enabled: true, items: [{ id: 'task:detached-1', kind: 'detached' }] } }).cutJobCount(2)).toBe(1);
  });
  it('a host that cannot say counts every tracked job', async () => {
    const h = new HostConnection(() => ({ ...fakeClient({}), call: async () => { throw new Error('down'); } }), 1000);
    h.connect(EP);
    expect(await h.cutJobCount(2)).toBe(2);
  });
});
