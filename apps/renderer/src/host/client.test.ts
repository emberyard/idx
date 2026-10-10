import { describe, expect, it, vi } from 'vitest';
import { createHostClient, layoutFromWire, layoutToWire } from './client';
import type { RawRpcClient, WebSocketLike } from './client';

function fakeRaw() {
  const listeners = new Map<string, (p: unknown) => void>();
  let onClose: () => void = () => {};
  const raw: RawRpcClient & { emit(e: string, p: unknown): void; fireClose(): void } = {
    ready: Promise.resolve(),
    call: vi.fn(async (method: string) => (method === 'files.read'
      ? { path: 'a.png', encoding: 'base64', content: 'AA==', size: 1 }
      : method === 'window.list'
        ? [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: [], activeProjectId: null, layout: { rightPanel: 'diff', sidebarWidth: 300 } }]
        : [])),
    on: vi.fn((e: string, h: (p: unknown) => void) => { listeners.set(e, h); return () => listeners.delete(e); }),
    onClose: (h) => { onClose = h; return () => {}; },
    close: vi.fn(),
    emit: (e, p) => listeners.get(e)?.(p),
    fireClose: () => onClose(),
  };
  return raw;
}

function setup() {
  const raw = fakeRaw();
  const socket = vi.fn((_url: string) => ({}) as WebSocketLike);
  const client = createHostClient({ port: 4100, token: 'abc' }, { socket, rpc: () => raw });
  return { raw, socket, client };
}

describe('createHostClient', () => {
  it('connects to the loopback host with the token and forwards calls', async () => {
    const { raw, socket, client } = setup();
    expect(socket).toHaveBeenCalledWith('ws://127.0.0.1:4100/?token=abc');
    await client.call('project.list', {});
    expect(raw.call).toHaveBeenCalledWith('project.list', {});
  });

  it('translates renderer params to the wire shape', async () => {
    const { raw, client } = setup();
    await client.call('session.send', {
      sessionId: 's1', text: 'hi', delivery: 'queue',
      attachments: [{ path: '/a.png', kind: 'image' }, { path: '/n.md', kind: 'file' }],
    });
    expect(raw.call).toHaveBeenCalledWith('session.send', {
      id: 's1', input: { text: 'hi\n\n@/n.md', images: ['/a.png'], delivery: 'queue' },
    });
    await client.call('session.answerPermission', { sessionId: 's1', permissionId: 'p', decision: 'always' });
    expect(raw.call).toHaveBeenLastCalledWith('session.answerPermission', { id: 's1', permissionId: 'p', decision: 'always' });
  });

  it('translates results (files.read, window.list)', async () => {
    const { client } = setup();
    expect(await client.call('files.read', { projectId: 'p', path: 'a.png' })).toEqual({ kind: 'binary', mime: 'image/png', size: 1 });
    const [w] = await client.call('window.list', {});
    expect(w?.layout).toEqual({ sidebarOpen: true, rightPanel: { open: true, tab: 'diff' } });
  });

  it('flattens session.event payloads', () => {
    const { raw, client } = setup();
    const cb = vi.fn();
    client.on('session.event', cb);
    raw.emit('session.event', { sessionId: 's1', event: { type: 'status', status: 'working' } });
    expect(cb).toHaveBeenCalledWith({ sessionId: 's1', type: 'status', status: 'working' });
  });

  it('reports status and reconnects after a close', async () => {
    vi.useFakeTimers();
    try {
      const { socket, raw, client } = setup();
      const seen: string[] = [];
      client.onStatus((s) => seen.push(s));
      await Promise.resolve();
      raw.fireClose();
      expect(seen).toContain('closed');
      await vi.runOnlyPendingTimersAsync();
      expect(socket).toHaveBeenCalledTimes(2);
      expect(seen).toContain('connecting');
    } finally {
      vi.useRealTimers();
    }
  });
});

it('setEndpoint reconnects to the new host url', async () => {
  vi.useFakeTimers();
  try {
    const { socket, raw, client } = setup();
    raw.close = vi.fn(() => raw.fireClose());
    client.setEndpoint(4200, 'new');
    await vi.runOnlyPendingTimersAsync();
    expect(socket).toHaveBeenLastCalledWith('ws://127.0.0.1:4200/?token=new');
  } finally {
    vi.useRealTimers();
  }
});

it('saveLayout sends the full window state and keeps layout keys the renderer does not own', async () => {
  const { raw, client } = setup();
  await client.call('window.list', {}); // caches w1's wire layout { rightPanel: 'diff' }
  (raw.call as ReturnType<typeof vi.fn>).mockClear();
  await client.call('window.saveLayout', { windowId: 'w1', projectIds: ['p1'], activeProjectId: 'p1', layout: { sidebarOpen: false, rightPanel: { open: false, tab: 'files' } } });
  expect(raw.call).toHaveBeenCalledWith('window.saveLayout', {
    id: 'w1', projectIds: ['p1'], activeProjectId: 'p1',
    layout: { sidebarWidth: 300, sidebarCollapsed: true, rightPanel: null, rightPanelTab: 'files' },
  });
});

it('drops the underlying RPC listener when the last handler unsubscribes', () => {
  const { raw, client } = setup();
  const off = vi.fn();
  (raw.on as ReturnType<typeof vi.fn>).mockReturnValueOnce(off);
  const a = client.on('attention.changed', () => {});
  const b = client.on('attention.changed', () => {});
  expect(raw.on).toHaveBeenCalledTimes(1);
  a();
  expect(off).not.toHaveBeenCalled();
  b();
  expect(off).toHaveBeenCalledOnce();
  client.on('attention.changed', () => {});
  expect(raw.on).toHaveBeenCalledTimes(2); // re-subscribes after a full drop
});

it('round-trips the layout', () => {
  const l = { sidebarOpen: false, rightPanel: { open: false, tab: 'terminal' as const } };
  expect(layoutFromWire(layoutToWire(l))).toEqual(l);
});
