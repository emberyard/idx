/**
 * Ticket 1375 (owner, 23 Nov: "mobile home page should not be new chat"), with tickets 1904 and 1942: the Inbox is a queue. What needs you first
 * (answerable in place), then results to review, then what is running (live step and time); New chat is a bar at the foot, one tap away.
 * A first-time person with no chats sees a welcome with New chat in the middle and no bar. A link or notification still lands in its chat,
 * and Back from that chat returns to the Inbox.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Attention, Permission, Project, Session } from '@idx/protocol/schemas';
import { SIDEBAR_NAV } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { WorkScreen as InboxV2 } from '../src/screens/Work';
import { afterOpen, SEEN_ON_OPEN } from '../src/attention';
import { applyLink } from '../src/links';
import { setLiveConnection } from '../src/live';
import { keepTab } from '../src/lastTab';
import { PhoneNav, navigationRef } from '../src/nav';
import { resetPendingAllows } from '../src/safeAllow';
import { back, swap, useApp } from '../src/store';

const now = Date.now();
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: now - 60_000, ...over } as unknown as Session);
const attn = (sessionId: string, kind: Attention['kind'], since: number): Attention => ({ sessionId, projectId: 'p', kind, since } as unknown as Attention);
const project = (id: string, name: string, lastOpenedAt: number): Project => ({ id, name, path: `/x/${id}`, lastOpenedAt, archived: false } as unknown as Project);
const perm = (id: string, sessionId: string, over: Partial<Permission> = {}): Permission =>
  ({ id, sessionId, tool: 'Bash', input: { command: 'pnpm test' }, ts: now, risk: { level: 'safe', reason: 'Runs the tests.' }, ...over } as unknown as Permission);
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const I = PHONE_NATIVE.inbox;

const full = () => ({
  conn: 'online' as const, way: 'home' as const, homeLoaded: true, homeAt: now, inboxNote: null, route: { name: 'inbox' as const }, history: [],
  hosts: [{ origin: 'https://studio.local:47700', deviceId: 'd', token: 't', label: 'Demo Studio.local:47700', pairedAt: 1 }],
  projects: [project('p', 'Landing page', now - 1000), project('p2', 'Billing service', now - 5000)],
  snoozes: [],
  sessions: {
    old: session('old', { status: 'needs_you', title: 'Older request', lastEventAt: now - 600_000 }),
    new: session('new', { status: 'needs_you', title: 'Newer request', lastEventAt: now - 60_000 }),
    run: session('run', { status: 'working', title: 'Rewrite the footer', activity: { step: 'Running pnpm test', since: now - 72_000 } } as Partial<Session>),
    fin: session('fin', { title: 'Hero image crop', lastEventAt: now - 120_000 }),
    quiet: session('quiet', { title: 'Release notes', lastEventAt: now - 3_600_000 }),
  },
  attention: [attn('old', 'permission', now - 600_000), attn('new', 'permission', now - 60_000), attn('fin', 'done', now - 120_000)],
  waiting: { old: perm('po', 'old'), new: perm('pn', 'new') },
});

beforeEach(() => { useApp.setState(full()); });
afterEach(() => { resetPendingAllows(); setLiveConnection(null); jest.useRealTimers(); });

const ids = () => screen.getAllByTestId(/^(work-(needs|review|working)|needs-(old|new)|review-(fin|quiet)|chat-(run|fin|quiet))$/).map((n) => String(n.props.testID));

describe('Inbox as the app root', () => {
  it('shows Needs you, then To review, then Working, with the newest request first; a chat with nothing to do is not listed', async () => {
    await render(wrap(<InboxV2 />));
    const order = ids();
    expect(order.indexOf('work-needs')).toBe(0);
    expect(order.indexOf('work-needs')).toBeLessThan(order.indexOf('work-review'));
    expect(order.indexOf('work-review')).toBeLessThan(order.indexOf('work-working'));
    expect(order.indexOf('needs-new')).toBeLessThan(order.indexOf('needs-old'));
    expect(order).toEqual(expect.arrayContaining(['review-fin', 'chat-run']));
    expect(order).not.toContain('chat-quiet');
    expect(screen.getByTestId('work-working')).toHaveTextContent(PHONE_WORK.copy.working, { exact: false });
  });

  it('the top line says nothing while connected; while it connects it names the Mac, and a tap opens Settings', async () => {
    jest.useFakeTimers({ now });
    await render(wrap(<InboxV2 />));
    expect(screen.queryByTestId(/^mac-line-/)).toBeNull();
    await act(async () => { useApp.setState({ conn: 'connecting' }); });
    await act(async () => { jest.advanceTimersByTime(PHONE_INBOX.reconnectingAfterMs); });
    const line = screen.getByTestId('mac-line-connecting');
    expect(line).toHaveTextContent(`Demo Studio.local  ·  ${PHONE_NATIVE.mac.connecting}`);
    await act(async () => { fireEvent.press(line); });
    expect(useApp.getState().route).toEqual({ name: 'settings' });
  });

  it('the Connecting line gives way to the Mac card when the Mac is not reachable', async () => {
    jest.useFakeTimers({ now });
    useApp.setState({ conn: 'connecting' });
    await render(wrap(<InboxV2 />));
    await act(async () => { jest.advanceTimersByTime(PHONE_INBOX.reconnectingAfterMs); });
    expect(screen.getByTestId('mac-line-connecting')).toHaveTextContent(PHONE_NATIVE.mac.connecting, { exact: false });
    await act(async () => { useApp.setState({ conn: 'offline' }); });
    expect(screen.queryByTestId(/^mac-line-/)).toBeNull();
    expect(screen.getByTestId('mac-card-offline')).toBeTruthy();
  });

  it('offline with a Tailscale address, the card asks if Tailscale is on and the Mac awake (IDX-1682)', async () => {
    const base = useApp.getState().hosts?.[0];
    useApp.setState({ conn: 'offline', hosts: [{ ...(base ?? { deviceId: 'd', token: 'a'.repeat(64), label: 'Mac', pairedAt: 1 }), origin: 'https://mac.tail1.ts.net' }] });
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('mac-asleep')).toHaveTextContent(PHONE_NATIVE.mac.awayUnreachable);
    await act(async () => { useApp.setState({ hosts: [{ ...useApp.getState().hosts![0]!, origin: 'http://mac.local:47625' }] }); });
    expect(screen.getByTestId('mac-asleep')).toHaveTextContent(PHONE_NATIVE.mac.asleep);
  });

  it('a waiting request is answered on its row: Deny sends a deny after the Undo time, without opening the chat', async () => {
    jest.useFakeTimers({ now });
    const calls: Array<[string, unknown]> = [];
    const waitingFor = (id: string) => (id === 'new' ? [perm('pn', 'new')] : id === 'old' ? [perm('po', 'old')] : []);
    const conn = { call: jest.fn(async (m: string, p: unknown) => {
      calls.push([m, p]);
      if (m === 'session.result') return null;
      return m === 'session.messages' ? { messages: [], pendingPermissions: waitingFor((p as { id: string }).id) } : {};
    }), resume: async () => undefined, state: 'online' } as unknown as Connection;
    setLiveConnection(conn as never);
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { fireEvent.press(screen.getByTestId('row-deny-new')); });
    expect(calls.some(([m]) => m === 'session.answerPermission')).toBe(false);
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs); });
    await waitFor(() => expect(calls.some(([m, p]) => m === 'session.answerPermission' && (p as { decision: string }).decision === 'deny')).toBe(true));
    expect(useApp.getState().route).toEqual({ name: 'inbox' });
  });

  it('Needs you is absent when nothing needs you', async () => {
    const f = full();
    useApp.setState({ attention: [attn('fin', 'done', now - 120_000)], waiting: {}, sessions: { run: f.sessions.run, fin: f.sessions.fin } });
    await render(wrap(<InboxV2 />));
    expect(screen.queryByTestId('work-needs')).toBeNull();
    expect(screen.queryByText(I.nothingNeeds)).toBeNull();
    expect(screen.getByTestId('work-working')).toBeTruthy();
  });

  it('a working chat shows its current step and how long, and the time moves on its own', async () => {
    jest.useFakeTimers({ now });
    await render(wrap(<InboxV2 />));
    const row = () => screen.getByTestId('chat-run');
    expect(row()).toHaveTextContent('Running pnpm test', { exact: false });
    expect(row()).toHaveTextContent('1m 12s', { exact: false });
    await act(async () => { jest.advanceTimersByTime(3000); });
    expect(row()).toHaveTextContent('1m 15s', { exact: false });
  });

  it('the New chat bar opens New chat; holding it offers New chat in a recent project', async () => {
    await render(wrap(<InboxV2 />));
    const bar = screen.getByTestId('new-chat');
    expect(bar.props.accessibilityLabel).toBe(I.compose);
    await act(async () => { fireEvent.press(bar); });
    expect(useApp.getState().route).toEqual({ name: 'new-chat' });
    const menu = screen.getByTestId('new-in-menu');
    expect((menu.props.actions as Array<{ id: string; title: string }>).find((a) => a.id === 'new-in-p')?.title).toBe(SIDEBAR_NAV.copy.newChatNamed('Landing page'));
    await act(async () => { fireEvent(menu, 'pressAction', { nativeEvent: { event: 'new-in-p' } }); });
    expect(useApp.getState().route).toEqual({ name: 'new-chat', projectId: 'p' });
  });
});

describe('a failed run', () => {
  const failed = () => {
    const f = full();
    return { sessions: { ...f.sessions, bad: session('bad', { status: 'error', title: 'Fix the flaky sitemap test', lastEventAt: now - 30_000 }) } };
  };

  it('not opened yet: it waits in Needs you, its failure in one line, and a tap opens the chat', async () => {
    useApp.setState({ ...failed(), attention: [...full().attention, { ...attn('bad', 'error', now - 30_000), summary: 'Tests failed: 2 of 118' } as Attention] });
    await render(wrap(<InboxV2 />));
    const row = screen.getByTestId('needs-bad');
    expect(row).toHaveTextContent('Tests failed: 2 of 118', { exact: false });
    expect(screen.queryByTestId('chat-bad')).toBeNull();
    // A failure has nothing to allow: no Deny or Allow on its row.
    expect(screen.queryByTestId('row-allow-bad')).toBeNull();
    await act(async () => { fireEvent.press(row); });
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 'bad' });
  });

  it('opening a chat clears its failure and nothing else: a finished reply stays in To review until he judges it', () => {
    const list = [attn('bad', 'error', 1), attn('fin', 'done', 2), attn('new', 'permission', 3), attn('fin2', 'done', 4)];
    expect(afterOpen(list, 'bad').map((a) => a.sessionId)).toEqual(['fin', 'new', 'fin2']);
    expect(afterOpen(list, 'fin').map((a) => a.sessionId)).toEqual(['bad', 'fin', 'new', 'fin2']);
    expect(afterOpen(list, 'new').map((a) => a.sessionId)).toEqual(['bad', 'fin', 'new', 'fin2']);
    expect([...SEEN_ON_OPEN]).toEqual(['error']);
  });
});

describe('the New chat band', () => {
  it('the list ends above the band and its fade, so the last row scrolls fully clear of it', async () => {
    await render(wrap(<InboxV2 />));
    await act(async () => { fireEvent(screen.getByTestId('inbox-dock'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 96 } } }); });
    const list = screen.getByTestId('inbox-list');
    const pad = ([] as Array<Record<string, number>>).concat(list.props.contentContainerStyle).reduce((n, x) => (x && typeof x.paddingBottom === 'number' ? x.paddingBottom : n), 0);
    const fade = screen.getByTestId('inbox-dock-fade', { includeHiddenElements: true });
    const fadeH = ([] as Array<Record<string, number>>).concat(fade.props.style).reduce((n, x) => (x && typeof x.height === 'number' ? x.height : n), 0);
    expect(fadeH).toBeGreaterThan(0);
    expect(pad).toBeGreaterThanOrEqual(96 + fadeH);
  });
});

describe('first run', () => {
  it('no chats at all: a welcome with New chat in the middle, and no bar at the foot', async () => {
    useApp.setState({ sessions: {}, attention: [], waiting: {}, projects: [] });
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('inbox-welcome')).toHaveTextContent(I.welcomeTitle, { exact: false });
    expect(screen.queryByTestId('new-chat')).toBeNull();
    fireEvent.press(screen.getByTestId('inbox-welcome-action'));
    expect(useApp.getState().route).toEqual({ name: 'new-chat' });
  });
});

describe('the stack', () => {
  const conn = { call: jest.fn(async () => { throw new Error('offline in tests'); }), resume: async () => undefined, on: () => () => undefined } as unknown as Connection;

  // Ticket 1942: the app opens on the tab used last (nothing saved: the first tab, Chats), never on New chat.
  beforeEach(() => { keepTab('inbox'); });
  it('opens on Chats when no tab was used yet, never on New chat', async () => {
    keepTab(PHONE_V2.tabs[0].id);
    await render(wrap(<PhoneNav conn={conn} />));
    expect(await screen.findByTestId('screen-chats')).toBeTruthy();
    expect(screen.queryByTestId('screen-new-chat')).toBeNull();
  });

  it('opens on the Inbox when it was used last; a chat link lands in its chat and Back returns to the Inbox', async () => {
    await render(wrap(<PhoneNav conn={conn} />));
    expect(await screen.findByTestId('screen-inbox')).toBeTruthy();
    expect(screen.queryByTestId('screen-new-chat')).toBeNull();
    await act(async () => { applyLink('idx://chat/new'); });
    await waitFor(() => expect(useApp.getState().route).toEqual({ name: 'chat', id: 'new' }));
    await act(async () => { back(); });
    await waitFor(() => expect(useApp.getState().route).toEqual({ name: 'inbox' }));
  });

  it('a chat started from New chat takes its place, so Back from the chat returns to the Inbox', async () => {
    await render(wrap(<PhoneNav conn={conn} />));
    await screen.findByTestId('screen-inbox');
    await act(async () => { fireEvent.press(screen.getByTestId('new-chat')); });
    await waitFor(() => expect(useApp.getState().route).toEqual({ name: 'new-chat' }));
    await act(async () => { swap({ name: 'chat', id: 'fin' }); });
    await waitFor(() => expect(useApp.getState().route).toEqual({ name: 'chat', id: 'fin' }));
    expect(navigationRef.getRootState()?.routes.map((r) => r.name)).toEqual(['root', 'chat']);
    await act(async () => { back(); });
    await waitFor(() => expect(useApp.getState().route).toEqual({ name: 'inbox' }));
  });
});
