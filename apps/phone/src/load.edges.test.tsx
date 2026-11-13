import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Permission } from '@idx/protocol/schemas';
import { App, loadCatchUp, loadChat, loadHome, loadResult, loadSafety, loadWaiting } from './app';
import type { Connection } from './connection';
import { CATCH_UP_KEY, NO_SAFETY, usePhone } from './store';
import { useV2 } from './v2';

const perm = (id: string, ts: number, resolvedAs?: string): Permission =>
  ({ id, sessionId: id, tool: 'Bash', input: { command: id }, ts, ...(resolvedAs ? { resolvedAs } : {}) }) as Permission;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = '#/';
  usePhone.setState({
    conn: 'connecting', projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {},
    safety: NO_SAFETY, results: {}, catchUp: [], loadedAt: null, loadFailed: 'stale', fromCache: false, lastOnlineAt: null, waiting: {},
  });
  useV2.setState({ on: false, checked: true, usage: null, usageAt: null, host: null, models: {}, theme: 'system' });
});

afterEach(() => {
  cleanup();
  window.location.hash = '#/';
});

describe('loading the Mac', () => {
  it('a failed project list rejects and does not pretend the lists arrived', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'project.list') throw new Error('mac down');
      return [];
    });
    await expect(loadHome({ call } as unknown as Connection)).rejects.toThrow('mac down');
    expect(usePhone.getState().loadedAt).toBeNull();
    expect(usePhone.getState().loadFailed).toBeNull();
    expect(usePhone.getState().sessions).toEqual({});
  });

  it('a Mac that does not know snoozes still publishes the other lists', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'snooze.list') throw new Error('unknown method');
      if (method === 'project.list') return [{ id: 'p1' }];
      if (method === 'safety.get' || method === 'labs.get' || method === 'host.version') return null;
      return [];
    });
    await loadHome({ call } as unknown as Connection);
    expect(usePhone.getState().projects).toEqual([{ id: 'p1' }]);
    expect(usePhone.getState().snoozes).toEqual([]);
    expect(usePhone.getState().loadedAt).not.toBeNull();
    expect(usePhone.getState().loadFailed).toBeNull();
  });

  it('a failed safety read keeps the safety already on screen', async () => {
    const seeded = { trustByProject: { p1: 'ask' }, bypassConfirmed: { p1: true }, alwaysBypass: false, defaultMode: 'ask' } as typeof NO_SAFETY;
    usePhone.setState({ safety: seeded });
    const call = vi.fn(async () => { throw new Error('no safety'); });
    await loadSafety({ call } as unknown as Connection);
    expect(usePhone.getState().safety).toBe(seeded);
    const next = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: true, defaultMode: null, extra: true };
    await loadSafety({ call: async () => next } as unknown as Connection);
    expect(usePhone.getState().safety).toEqual({ trustByProject: {}, bypassConfirmed: {}, alwaysBypass: true, defaultMode: null });
    await loadSafety({ call: async () => null } as unknown as Connection);
    expect(usePhone.getState().safety.alwaysBypass).toBe(true);
  });

  it('catch-up passes since only when it is stored, and a missing session is filled in', async () => {
    localStorage.setItem(CATCH_UP_KEY, '50');
    const calls: Array<[string, unknown]> = [];
    const call = vi.fn(async (method: string, params: unknown) => {
      calls.push([method, params]);
      if (method === 'session.results') return [{ sessionId: 'new', projectId: 'p1' }];
      if (method === 'session.list') return [{ id: 'new', title: 'Later' }];
      return [];
    });
    usePhone.setState({ sessions: { old: { id: 'old' } as never } });
    await loadCatchUp({ call } as unknown as Connection);
    expect(calls[0]).toEqual(['session.results', { since: 50 }]);
    expect(usePhone.getState().sessions.old).toMatchObject({ id: 'old' });
    expect(usePhone.getState().sessions.new).toMatchObject({ title: 'Later' });
    expect(usePhone.getState().catchUp).toHaveLength(1);

    localStorage.setItem(CATCH_UP_KEY, 'nope');
    calls.length = 0;
    await loadCatchUp({ call: vi.fn(async (method: string, params: unknown) => { calls.push([method, params]); return { not: 'a list' }; }) } as unknown as Connection);
    expect(calls[0]).toEqual(['session.results', {}]);
    expect(usePhone.getState().catchUp).toEqual([]);

    usePhone.setState({ sessions: { old: { id: 'old' } as never } });
    await loadCatchUp({
      call: vi.fn(async (method: string) => {
        if (method === 'session.results') return [{ sessionId: 'missing' }];
        throw new Error('list down');
      }),
    } as unknown as Connection);
    expect(usePhone.getState().catchUp).toEqual([{ sessionId: 'missing' }]);
    expect(usePhone.getState().sessions.old).toBeTruthy();
  });

  it('waiting cards keep the oldest open request and drop a chat the read lost', async () => {
    usePhone.setState({
      projects: [{ id: 'p1' } as never],
      sessions: { a: { id: 'a', lastEventAt: 2 } as never, b: { id: 'b', lastEventAt: 1 } as never },
      attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 1 }],
      profiles: [],
      waiting: { a: perm('old', 1), c: perm('gone', 1) },
    });
    const call = vi.fn(async (_method: string, params: { id?: string }) => {
      if (params.id === 'b') throw new Error('gone');
      return { messages: [], pendingPermissions: [perm('later', 5), perm('done', 2, 'allow'), perm('first', 3)] };
    });
    await loadWaiting({ call } as unknown as Connection, ['a', 'b']);
    expect(usePhone.getState().waiting.a?.id).toBe('first');
    expect(usePhone.getState().waiting.b).toBeUndefined();
    expect(usePhone.getState().waiting.c).toBeUndefined();
    const kept = JSON.parse(localStorage.getItem(PHONE_WEB.cache.key) ?? 'null') as { waiting: Record<string, { id: string }> };
    expect(kept.waiting.a?.id).toBe('first');
    expect(kept.waiting.c).toBeUndefined();
  });

  it('a result without files, or a failed read, is stored as none', async () => {
    usePhone.setState({ results: { other: { files: { count: 1 } } as never } });
    const seen: unknown[] = [];
    const call = vi.fn(async (_method: string, params: unknown) => { seen.push(params); return { summary: 'no files key' }; });
    await loadResult({ call } as unknown as Connection, 's1', false);
    expect(seen[0]).toEqual({ id: 's1' });
    expect(usePhone.getState().results.s1).toBeNull();
    expect(usePhone.getState().results.other).toBeTruthy();
    await loadResult({ call: async (_m: string, params: unknown) => { seen.push(params); return { files: { count: 0 } }; } } as unknown as Connection, 's1', true);
    expect(seen[1]).toEqual({ id: 's1', detail: true });
    expect(usePhone.getState().results.s1).toMatchObject({ files: { count: 0 } });
    await loadResult({ call: async () => { throw new Error('no'); } } as unknown as Connection, 's2');
    expect(usePhone.getState().results.s2).toBeNull();
    expect(usePhone.getState().results.s1).toBeTruthy();
  });

  it('a failed chat read leaves the messages already shown', async () => {
    const prior = { messages: [{ id: 'm1' } as never], pending: [], streaming: { m1: 'partial' }, loaded: true };
    usePhone.setState({ chats: { s1: prior } });
    await expect(loadChat({ call: async () => { throw new Error('no thread'); } } as unknown as Connection, 's1')).rejects.toThrow('no thread');
    expect(usePhone.getState().chats.s1).toBe(prior);
    const call = vi.fn(async (_method: string, params: unknown) => {
      expect(params).toEqual({ id: 's1', limit: PHONE_REMOTE.app.pageSize });
      return { messages: [{ id: 'm2' }], pendingPermissions: [perm('open', 1), perm('shut', 2, 'deny')] };
    });
    await loadChat({ call } as unknown as Connection, 's1');
    expect(usePhone.getState().chats.s1?.messages.map((m) => m.id)).toEqual(['m2']);
    expect(usePhone.getState().chats.s1?.pending.map((p) => p.id)).toEqual(['open']);
    expect(usePhone.getState().chats.s1?.streaming).toEqual({});
    expect(usePhone.getState().chats.s1?.loaded).toBe(true);
  });
});

describe('the connection line and the new-chat key', () => {
  const conn = () => ({
    call: vi.fn(async () => ({ messages: [], pendingPermissions: [] })),
    start: vi.fn(), stop: vi.fn(), resume: vi.fn(async () => 'skipped' as const),
    on: () => () => undefined, onState: () => () => undefined, onOnline: () => () => undefined,
  });

  it('says unpaired on a chat, stays quiet on a chat that is only offline, and shows offline on a pushed screen', () => {
    const c = conn();
    usePhone.setState({ conn: 'unpaired', loadedAt: 1 });
    window.location.hash = '#/c/s1';
    const view = render(<App conn={c as unknown as Connection} />);
    expect(screen.getByTestId('phone-unpaired').textContent).toContain(PHONE_REMOTE.app.unpaired);
    expect(screen.getByRole('link', { name: /pair/i }).getAttribute('href')).toBe('/pair');
    view.unmount();

    usePhone.setState({ conn: 'offline' });
    window.location.hash = '#/c/s1';
    const chat = render(<App conn={conn() as unknown as Connection} />);
    expect(screen.queryByTestId('phone-offline')).toBeNull();
    expect(screen.queryByTestId('phone-unpaired')).toBeNull();
    chat.unmount();

    usePhone.setState({ conn: 'offline' });
    window.location.hash = '#/new-project';
    render(<App conn={conn() as unknown as Connection} />);
    expect(screen.getByTestId('phone-offline').textContent).toContain(PHONE_REMOTE.app.offline);

    cleanup();
    usePhone.setState({ conn: 'connecting' });
    window.location.hash = '#/settings';
    render(<App conn={conn() as unknown as Connection} />);
    expect(screen.queryByTestId('phone-offline')).toBeNull();
    expect(screen.queryByTestId('phone-unpaired')).toBeNull();
  });

  it('n opens New chat from a tab, and not from a field, a modifier, or a chat', () => {
    window.location.hash = '#/';
    usePhone.setState({ conn: 'online', loadedAt: 1 });
    render(<App conn={conn() as unknown as Connection} />);
    fireEvent.keyDown(window, { key: 'n', metaKey: true });
    expect(window.location.hash).toBe('#/');
    const field = document.createElement('input');
    document.body.append(field);
    fireEvent.keyDown(field, { key: 'n' });
    expect(window.location.hash).toBe('#/');
    field.remove();
    fireEvent.keyDown(window, { key: 'n' });
    expect(window.location.hash).toBe('#/new-chat');
    window.location.hash = '#/c/s1';
    fireEvent(window, new HashChangeEvent('hashchange'));
    fireEvent.keyDown(window, { key: 'n' });
    expect(window.location.hash).toBe('#/c/s1');
  });

  it('wakes the socket when the page is visible again, and not while it is hidden', () => {
    let visible = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible });
    const c = conn();
    usePhone.setState({ conn: 'online', loadedAt: 1 });
    render(<App conn={c as unknown as Connection} />);
    fireEvent(document, new Event('visibilitychange'));
    fireEvent(window, new Event('pageshow'));
    fireEvent(window, new Event('online'));
    expect(c.resume).toHaveBeenCalledTimes(3);
    visible = 'hidden';
    fireEvent(document, new Event('visibilitychange'));
    expect(c.resume).toHaveBeenCalledTimes(3);
  });
});

