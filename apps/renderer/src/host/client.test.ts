import { describe, expect, it, vi } from 'vitest';
import { LAYOUT } from '#config';
import { DEFAULT_SIZES } from '../shell/layout';
import { createHostClient, layoutFromWire, layoutToWire } from './client';
import type { RawRpcClient, WebSocketLike } from './client';

function fakeRaw() {
  const listeners = new Map<string, (p: unknown) => void>();
  let onClose: () => void = () => {};
  const raw: RawRpcClient & { emit(e: string, p: unknown): void; fireClose(): void } = {
    ready: Promise.resolve(),
    call: vi.fn(async (method: string) => (method === 'files.read'
      ? { path: 'a.png', kind: 'binary', size: 1 }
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
    expect(await client.call('files.read', { root: '/w/p', path: 'a.png' })).toEqual({ kind: 'binary', mime: 'image/png', size: 1 });
    const [w] = await client.call('window.list', {});
    expect(w?.layout).toEqual({ sidebarOpen: true, rightPanel: { open: true, tab: 'diff' }, sizes: { ...DEFAULT_SIZES, sidebar: 300 }, drawer: { open: false, height: LAYOUT.drawer.default } });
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

it('speaks the files wire shapes (root/dir/depth, entries, text/too_large)', async () => {
  const { raw, client } = setup();
  const call = raw.call as ReturnType<typeof vi.fn>;
  call.mockResolvedValueOnce({ root: '/w/p', dir: 'src', entries: [{ name: 'a.ts', path: 'src/a.ts', kind: 'file' }], truncated: false });
  expect(await client.call('files.tree', { root: '/w/p', dir: 'src' })).toEqual([{ name: 'a.ts', path: 'src/a.ts', kind: 'file' }]);
  expect(call).toHaveBeenLastCalledWith('files.tree', { root: '/w/p', dir: 'src', depth: 1 });
  call.mockResolvedValueOnce({ root: '/w/p', dir: '', entries: [], truncated: true });
  expect(await client.call('files.scan', { root: '/w/p', depth: 8 })).toEqual({ entries: [], truncated: true });
  expect(call).toHaveBeenLastCalledWith('files.tree', { root: '/w/p', dir: '', depth: 8 });
  call.mockResolvedValueOnce({ path: 'a.ts', size: 3, kind: 'text', encoding: 'utf8', content: 'abc' });
  expect(await client.call('files.read', { root: '/w/p', path: 'a.ts' })).toEqual({ kind: 'text', text: 'abc' });
  expect(call).toHaveBeenLastCalledWith('files.read', { root: '/w/p', path: 'a.ts', as: 'text' });
  call.mockResolvedValueOnce({ path: 'big.log', size: 9_000_000, kind: 'too_large' });
  expect(await client.call('files.read', { root: '/w/p', path: 'big.log' })).toEqual({ kind: 'too_large', size: 9_000_000 });
});

it('round-trips the layout, sizes included', () => {
  const l = { sidebarOpen: false, rightPanel: { open: false, tab: 'terminal' as const }, sizes: { sidebar: 300, panel: 700, composer: 200 }, drawer: { open: false, height: LAYOUT.drawer.default } };
  expect(layoutToWire(l)).toEqual({ sidebarCollapsed: true, rightPanel: null, rightPanelTab: 'terminal', sidebarWidth: 300, rightPanelWidth: 700, composerMaxHeight: 200, drawerOpen: false, drawerHeight: LAYOUT.drawer.default });
  expect(layoutFromWire(layoutToWire(l))).toEqual(l);
});
it('D1 + D5: pinned strip chats and the terminal drawer (open, height) round-trip per window', () => {
  const l = { sidebarOpen: true, rightPanel: { open: false, tab: 'files' as const }, sizes: DEFAULT_SIZES, pinnedChats: ['c1', 'c2'], drawer: { open: true, height: 300 } };
  const wire = layoutToWire(l);
  expect(wire).toMatchObject({ pinnedChats: ['c1', 'c2'], drawerOpen: true, drawerHeight: 300 });
  expect(layoutFromWire(JSON.parse(JSON.stringify(wire)))).toEqual(l);
  // A window saved before D1 has no pinnedChats (migrated on hydrate); a bad drawer height falls back to the default.
  expect(layoutFromWire({ sidebarCollapsed: false }).pinnedChats).toBeUndefined();
  expect(layoutFromWire({ sidebarCollapsed: false }).fresh).toBeUndefined();
  // An empty saved layout = a window main just made (a tab moved to a new window): hydrate keeps its chats pinned.
  expect(layoutFromWire({}).fresh).toBe(true);
  expect(layoutFromWire({ drawerOpen: true, drawerHeight: -4 }).drawer).toEqual({ open: true, height: LAYOUT.drawer.default });
  expect(layoutFromWire({ drawerHeight: 10 }).drawer).toEqual({ open: false, height: LAYOUT.drawer.min });
});
it('a layout saved before sizes existed restores the defaults; junk sizes are clamped', () => {
  expect(layoutFromWire({ sidebarCollapsed: false }).sizes).toEqual(DEFAULT_SIZES);
  expect(layoutFromWire({ sidebarWidth: 5000, rightPanelWidth: 10, composerMaxHeight: -3 }).sizes)
    .toEqual({ sidebar: LAYOUT.sidebar.max, panel: LAYOUT.rightPanel.min, composer: DEFAULT_SIZES.composer });
});

describe('layout wire: the chat in front of each tab (Polish A)', () => {
  it('round-trips activeSessionByProject so a relaunch reopens the same chats', async () => {
    const { layoutFromWire, layoutToWire } = await import('./client');
    const wire = layoutToWire({ sidebarOpen: true, rightPanel: { open: false, tab: 'files' }, activeSessionByProject: { p1: 's1' } });
    expect(wire.activeSessionByProject).toEqual({ p1: 's1' });
    expect(layoutFromWire(wire).activeSessionByProject).toEqual({ p1: 's1' });
  });
});

it('ticket 69: terminal tabs and drawer terminals round-trip through the window layout; junk is dropped', () => {
  const l = {
    sidebarOpen: true, rightPanel: { open: true, tab: 'terminal' as const }, sizes: { ...DEFAULT_SIZES }, drawer: { open: true, height: LAYOUT.drawer.default },
    terminals: { p1: [{ id: 'term-a' }, { id: 'term-b', launch: { type: 'claude-handoff' as const, sessionId: 's1', remoteControl: false } }] },
    drawerTerminals: { p1: 'term-d' },
  };
  const back = layoutFromWire(JSON.parse(JSON.stringify(layoutToWire({ ...l, terminals: { p1: l.terminals.p1.map((t) => ({ ...t, restored: true as const })) } }))));
  expect(back.terminals).toEqual(l.terminals);
  expect(back.drawerTerminals).toEqual(l.drawerTerminals);
  const junk = layoutFromWire({ terminalTabs: { p1: [{ id: 'ok', launch: { type: 'rm', file: 1 } }, { nope: true }, 'x'], p2: 'bad' }, drawerTerminals: { p1: 3, p2: 'term-z' } } as never);
  expect(junk.terminals).toEqual({ p1: [{ id: 'ok' }] });
  expect(junk.drawerTerminals).toEqual({ p2: 'term-z' });
});

it('ticket 115: a chat\'s own terminal tab keeps its place in the chat column across a relaunch (wire round trip)', () => {
  const launch = { type: 'claude-handoff' as const, sessionId: 's1', remoteControl: false };
  const wire = layoutToWire({ sidebarOpen: true, rightPanel: { open: false, tab: 'terminal' }, terminals: { p1: [{ id: 't1', launch, inChat: true }, { id: 't2' }] } } as never);
  expect(layoutFromWire(wire).terminals).toEqual({ p1: [{ id: 't1', launch, inChat: true }, { id: 't2' }] });
  // Only a chat handoff can sit in the chat column (a hand-edited record cannot put a shell there).
  expect(layoutFromWire({ terminalTabs: { p1: [{ id: 't3', inChat: true }] } } as never).terminals).toEqual({ p1: [{ id: 't3' }] });
});
