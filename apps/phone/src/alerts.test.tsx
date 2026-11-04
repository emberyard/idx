import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { WebSocketLike } from '@idx/protocol/rpc';
import type { Attention, PhoneAlerts, Session } from '@idx/protocol/schemas';
import { alertSupport, keyBytes } from './alerts';
import { ConnContext, hrefOf, parseRoute } from './app';
import { Connection } from './connection';
import { ChatTag } from './parts/ui';
import { AlertsScreen } from './screens/Alerts';
import { OPEN_MESSAGE, keepPendingTap, openFromAlert, parseAlert, routeFromMessage, safeUrl } from './sw-logic';
import { badgeCount, unreadIds, usePhone } from './store';

const session = (id: string, over: Partial<Session> = {}): Session => ({
  id, projectId: 'p1', profileId: 'personal', kind: 'claude', title: id, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...over,
} as Session);

describe('service worker logic (IDX-624 S2)', () => {
  it('shows what the host sent, and something for a broken push (never a silent one)', () => {
    expect(parseAlert({ title: 'Alpha', body: 'Fix login · Finished', url: '/#/c/abc-1', tag: 'chat:abc-1', badge: 3 }, 'mac')).toEqual({ title: 'Alpha', body: 'Fix login · Finished', url: '/#/c/abc-1', tag: 'chat:abc-1', badge: 3 });
    expect(parseAlert(null, 'mac.ts.net')).toMatchObject({ title: 'mac.ts.net', url: '/', badge: 0 });
    expect(parseAlert({ title: 'x'.repeat(500), badge: -2 }, 'm').title).toHaveLength(120);
  });

  it('opens only chat links of this app', () => {
    expect(safeUrl('/#/c/abc%20d')).toBe('/#/c/abc%20d');
    for (const bad of ['https://evil.example/', '//evil.example', '/#/c/../x', 'javascript:alert(1)', '/settings', 5]) expect(safeUrl(bad)).toBe('/');
  });

  it('a tap focuses the open app and tells it which chat, or starts the app at the chat', async () => {
    const win = { focus: vi.fn().mockResolvedValue(undefined), postMessage: vi.fn() };
    const openWindow = vi.fn().mockResolvedValue(null);
    expect(await openFromAlert({ matchAll: async () => [win], openWindow }, '/#/c/s1')).toBe('focused');
    expect(win.postMessage).toHaveBeenCalledWith({ type: OPEN_MESSAGE, url: '/#/c/s1' });
    expect(openWindow).not.toHaveBeenCalled();
    expect(await openFromAlert({ matchAll: async () => [], openWindow }, '/#/c/s1')).toBe('opened');
    expect(openWindow).toHaveBeenCalledWith('/#/c/s1');
    expect(keepPendingTap('focused')).toBe(false);
    expect(keepPendingTap('opened')).toBe(true);
    expect(routeFromMessage({ type: OPEN_MESSAGE, url: '/#/c/s1' })).toBe('#/c/s1');
    expect(routeFromMessage({ type: 'other', url: '/#/c/s1' })).toBeNull();
    expect(parseRoute(routeFromMessage({ type: OPEN_MESSAGE, url: PHONE_REMOTE.push.chatUrl('s 1') })!)).toEqual({ name: 'chat', id: 's 1' });
    expect(parseRoute(hrefOf({ name: 'alerts' }))).toEqual({ name: 'alerts' });
  });

  it('says what is missing for alerts: HTTPS, the Home Screen, support, or permission', () => {
    const ok = { isSecureContext: true, hasServiceWorker: true, hasPush: true, hasNotification: true, permission: 'default' as const, ios: true, standalone: true };
    expect(alertSupport(ok)).toBe('ok');
    expect(alertSupport({ ...ok, isSecureContext: false })).toBe('needs-https');
    expect(alertSupport({ ...ok, hasPush: false, standalone: false })).toBe('needs-home-screen');
    expect(alertSupport({ ...ok, hasPush: false, ios: false })).toBe('unsupported');
    expect(alertSupport({ ...ok, permission: 'denied' })).toBe('denied');
    const key = Buffer.from(Array.from({ length: 65 }, (_, i) => i)).toString('base64url');
    expect(Array.from(keyBytes(key))).toEqual(Array.from({ length: 65 }, (_, i) => i));
  });
});

describe('unread replies on the phone (IDX-624 S2)', () => {
  it('a finished reply nobody read is unread; the badge adds what needs you', () => {
    const sessions = { a: session('a'), b: session('b'), c: session('c', { archived: true }) };
    const attention: Attention[] = [
      { sessionId: 'a', projectId: 'p1', kind: 'done', since: 1 },
      { sessionId: 'b', projectId: 'p1', kind: 'permission', since: 2 },
      { sessionId: 'c', projectId: 'p1', kind: 'done', since: 3 },
    ];
    expect([...unreadIds({ attention, sessions })]).toEqual(['a']);
    expect(badgeCount({ attention, sessions, projects: [] })).toBe(2);
  });

  it('a row says New reply only when nothing more urgent shows', () => {
    const { rerender } = render(<ChatTag status="idle" unread />);
    expect(screen.getByTestId('chat-unread')).toHaveTextContent(PHONE_REMOTE.app.newReply);
    rerender(<ChatTag status="working" unread />);
    expect(screen.queryByTestId('chat-unread')).toBeNull();
    expect(screen.getByText(PHONE_REMOTE.app.working)).toBeInTheDocument();
  });
});

/** A WebSocket stand-in: opens at once, answers host.ping unless `deaf`. */
class FakeSocket implements WebSocketLike {
  static made: FakeSocket[] = [];
  readyState = 0;
  deaf = false;
  closed = false;
  private readonly l: Record<string, Array<(e: unknown) => void>> = {};
  constructor() { FakeSocket.made.push(this); queueMicrotask(() => { this.readyState = 1; this.emit('open', {}); }); }
  addEventListener(t: string, f: (e: unknown) => void) { (this.l[t] ??= []).push(f); }
  emit(t: string, e: unknown) { for (const f of this.l[t] ?? []) f(e); }
  send(data: string) {
    const f = JSON.parse(data) as { id: number; method: string };
    if (!this.deaf && f.method === 'host.ping') queueMicrotask(() => this.emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id: f.id, result: { pong: true, ts: 1 } }) }));
  }
  close() { this.closed = true; }
}

describe('reconnect after the phone sleeps (IDX-624 S2)', () => {
  it('keeps a socket that answers, replaces a frozen one at once, and reconnects an offline one without the backoff', async () => {
    FakeSocket.made = [];
    const c = new Connection('ws://x/ws', async () => true, () => new FakeSocket() as unknown as WebSocket);
    const states: string[] = [];
    let onlines = 0;
    c.onState((s) => states.push(s));
    c.onOnline(() => { onlines += 1; });
    c.start();
    await waitFor(() => expect(c.state).toBe('online'));
    expect(await c.resume()).toBe('kept');
    expect(FakeSocket.made).toHaveLength(1);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    FakeSocket.made[0]!.deaf = true;
    const r = c.resume();
    await vi.advanceTimersByTimeAsync(PHONE_REMOTE.app.resumePingMs + 10);
    expect(await r).toBe('reconnected');
    vi.useRealTimers();
    expect(FakeSocket.made[0]!.closed).toBe(true);
    expect(FakeSocket.made).toHaveLength(2);
    await waitFor(() => expect(onlines).toBe(2));
    expect(states).toContain('connecting');
    // The old socket's late close does not start a third one.
    FakeSocket.made[0]!.emit('close', {});
    expect(FakeSocket.made).toHaveLength(2);
    c.stop();
  });
});

describe('Alerts screen (IDX-624 S2)', () => {
  const base: PhoneAlerts = { deviceId: 'd1', publicKey: 'BPk', subscribed: true, channels: ['webpush'], enabled: true, kinds: { approval: true, finished: true, failed: true, stopped: true, supervisor: true, limit: true, bypass: true }, custom: false };
  const conn = (call: ReturnType<typeof vi.fn>) => ({ call } as unknown as Connection);

  it('per kind switches call the Mac for this phone only; Reset shows only when something differs', async () => {
    usePhone.setState({ conn: 'online' });
    const call = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'phone.alerts.set') return { ...base, custom: !params.reset, kinds: { ...base.kinds, ...(params.kinds as object ?? {}) } };
      return base;
    });
    render(<ConnContext.Provider value={conn(call)}><AlertsScreen support="ok" /></ConnContext.Provider>);
    await screen.findByTestId('alerts-kind-finished');
    expect(screen.queryByTestId('alerts-reset')).toBeNull();
    expect(screen.queryByTestId('alerts-on')).toBeNull();
    await userEvent.click(screen.getByTestId('alerts-kind-finished'));
    expect(call).toHaveBeenCalledWith('phone.alerts.set', { deviceId: 'self', kinds: { finished: false } });
    await userEvent.click(await screen.findByTestId('alerts-reset'));
    expect(call).toHaveBeenCalledWith('phone.alerts.set', { deviceId: 'self', reset: true });
    for (const k of PHONE_REMOTE.push.kinds) expect(screen.getByText(PHONE_REMOTE.push.copy.kindLabel[k])).toBeInTheDocument();
  });

  it('says what to do when this page cannot get alerts, and offers Turn on when it can', async () => {
    usePhone.setState({ conn: 'online' });
    const call = vi.fn().mockResolvedValue({ ...base, subscribed: false });
    const { unmount } = render(<ConnContext.Provider value={conn(call)}><AlertsScreen support="needs-home-screen" /></ConnContext.Provider>);
    expect(await screen.findByTestId('alerts-support')).toHaveTextContent(PHONE_REMOTE.app.alertsNeedHomeScreen);
    expect(screen.queryByTestId('alerts-on')).toBeNull();
    unmount();
    cleanup();
    render(<ConnContext.Provider value={conn(call)}><AlertsScreen support="ok" /></ConnContext.Provider>);
    expect(await screen.findByTestId('alerts-on')).toHaveTextContent(PHONE_REMOTE.app.alertsOn);
    expect(screen.queryByTestId('alerts-kind-finished')).toBeNull();
    expect(screen.queryByTestId('alerts-live')).toBeNull();
  });

  it('says alerts are on once this phone is subscribed, and only then lists the kinds', async () => {
    cleanup();
    usePhone.setState({ conn: 'online' });
    const call = vi.fn().mockResolvedValue(base);
    render(<ConnContext.Provider value={conn(call)}><AlertsScreen support="ok" /></ConnContext.Provider>);
    expect(await screen.findByTestId('alerts-live')).toHaveTextContent(PHONE_REMOTE.app.alertsLive);
    expect(screen.queryByTestId('alerts-on')).toBeNull();
    expect(screen.getByTestId('alerts-kind-approval')).toBeInTheDocument();
  });
});

