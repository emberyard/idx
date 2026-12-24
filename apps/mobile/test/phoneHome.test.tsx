/**
 * Ticket 1375 (owner, 23 Nov: "mobile home page should not be new chat"): the app opens on the Inbox. What needs you first (answerable in
 * place), then what is running (live step and time), then what finished (unread marked); New chat is a bar at the foot, one tap away.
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
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { WorkScreen as InboxV2 } from '../src/screens/Work';
import { afterOpen, SEEN_ON_OPEN } from '../src/attention';
import { applyLink } from '../src/links';
import { PhoneNav, navigationRef } from '../src/nav';
import { back, NO_FILTER, swap, useApp } from '../src/store';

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
  conn: 'online' as const, way: 'home' as const, homeLoaded: true, homeAt: now, inboxQuery: '', inboxFilter: NO_FILTER, inboxNote: null, route: { name: 'inbox' as const }, history: [],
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
afterEach(() => { jest.useRealTimers(); });

const ids = () => screen.getAllByTestId(/^(needs-heading|inbox-running|inbox-done|needs-(old|new)|chat-(run|fin|quiet))$/).map((n) => String(n.props.testID));

describe('Inbox as the app root', () => {
  it('shows Needs you, then Working, then Recent, with the newest request first', async () => {
    await render(wrap(<InboxV2 />));
    const order = ids();
    expect(order.indexOf('needs-heading')).toBeLessThan(order.indexOf('inbox-running'));
    expect(order.indexOf('inbox-running')).toBeLessThan(order.indexOf('inbox-done'));
    expect(order.indexOf('needs-new')).toBeLessThan(order.indexOf('needs-old'));
    expect(screen.getByTestId('inbox-running')).toHaveTextContent(PHONE_WORDS.groups.working, { exact: false });
  });

  it('the top line names the Mac and says it is connected; a tap opens Settings', async () => {
    await render(wrap(<InboxV2 />));
    const line = screen.getByTestId('mac-line-online');
    expect(line).toHaveTextContent(`Demo Studio.local  ·  ${PHONE_NATIVE.mac.connected}`);
    fireEvent.press(line);
    expect(useApp.getState().route).toEqual({ name: 'settings' });
  });

  it('the top line says Connecting while it connects, and gives way to the Mac card when the Mac is not reachable', async () => {
    useApp.setState({ conn: 'connecting' });
    await render(wrap(<InboxV2 />));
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

  it('a waiting request is answered on its row: Deny sends a deny without opening the chat', async () => {
    const calls: Array<[string, unknown]> = [];
    const waitingFor = (id: string) => (id === 'new' ? [perm('pn', 'new')] : id === 'old' ? [perm('po', 'old')] : []);
    const conn = { call: jest.fn(async (m: string, p: unknown) => {
      calls.push([m, p]);
      return m === 'session.messages' ? { messages: [], pendingPermissions: waitingFor((p as { id: string }).id) } : {};
    }), resume: async () => undefined } as unknown as Connection;
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { fireEvent.press(screen.getByTestId('row-deny-new')); });
    await waitFor(() => expect(calls.some(([m, p]) => m === 'session.answerPermission' && (p as { decision: string }).decision === 'deny')).toBe(true));
    expect(useApp.getState().route).toEqual({ name: 'inbox' });
  });

  it('Needs you is absent when nothing needs you', async () => {
    const f = full();
    useApp.setState({ attention: [attn('fin', 'done', now - 120_000)], waiting: {}, sessions: { run: f.sessions.run, fin: f.sessions.fin } });
    await render(wrap(<InboxV2 />));
    expect(screen.queryByTestId('needs-heading')).toBeNull();
    expect(screen.queryByText(I.nothingNeeds)).toBeNull();
    expect(screen.getByTestId('inbox-running')).toBeTruthy();
  });

  it('a working chat shows its current step and how long, and the time moves on its own', async () => {
    jest.useFakeTimers({ now });
    await render(wrap(<InboxV2 />));
    const row = () => screen.getByTestId('chat-run');
    expect(row()).toHaveTextContent('Running pnpm test · 1m 12s', { exact: false });
    await act(async () => { jest.advanceTimersByTime(3000); });
    expect(row()).toHaveTextContent('1m 15s', { exact: false });
  });

  it('a finished chat with an unread reply is marked in Recent', async () => {
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('chat-fin')).toHaveTextContent(PHONE_REMOTE.app.newReply, { exact: false });
    expect(screen.getByTestId('chat-quiet')).not.toHaveTextContent(PHONE_REMOTE.app.newReply, { exact: false });
  });

  it('the New chat bar opens New chat; holding it offers New chat in a recent project', async () => {
    await render(wrap(<InboxV2 />));
    const bar = screen.getByTestId('new-chat');
    expect(bar.props.accessibilityLabel).toBe(I.compose);
    await act(async () => { fireEvent.press(bar); });
    expect(useApp.getState().route).toEqual({ name: 'new-chat' });
    await act(async () => { fireEvent(screen.getByTestId('new-chat'), 'longPress'); });
    const row = await screen.findByTestId('new-in-p');
    expect(row).toHaveTextContent(SIDEBAR_NAV.copy.newChatNamed('Landing page'), { exact: false });
    await act(async () => { fireEvent.press(row); });
    expect(useApp.getState().route).toEqual({ name: 'new-chat', projectId: 'p' });
    await waitFor(() => expect(screen.queryByTestId('new-in-sheet')).toBeNull());
  });

  it('search narrows every section', async () => {
    await render(wrap(<InboxV2 />));
    await act(async () => { fireEvent.press(screen.getByTestId('inbox-search')); });
    await act(async () => { fireEvent.changeText(screen.getByTestId('inbox-search-field'), 'footer'); });
    expect(screen.getByTestId('chat-run')).toBeTruthy();
    expect(screen.queryByTestId('needs-new')).toBeNull();
    expect(screen.queryByTestId('chat-fin')).toBeNull();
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

  it('once its chat was opened (the item cleared): back in Recent with the Failed mark, not in Needs you', async () => {
    const withItem = [...full().attention, attn('bad', 'error', now - 30_000)];
    useApp.setState({ ...failed(), attention: afterOpen(withItem, 'bad') });
    await render(wrap(<InboxV2 />));
    expect(screen.queryByTestId('needs-bad')).toBeNull();
    expect(screen.getByTestId('chat-bad')).toHaveTextContent(PHONE_WORDS.state.failed, { exact: false });
  });

  it('opening a chat clears its New reply and its failure, and nothing else', () => {
    const list = [attn('bad', 'error', 1), attn('fin', 'done', 2), attn('new', 'permission', 3), attn('fin2', 'done', 4)];
    expect(afterOpen(list, 'bad').map((a) => a.sessionId)).toEqual(['fin', 'new', 'fin2']);
    expect(afterOpen(list, 'new').map((a) => a.sessionId)).toEqual(['bad', 'fin', 'new', 'fin2']);
    expect([...SEEN_ON_OPEN].sort()).toEqual(['done', 'error']);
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

  it('chats that are all older than a day are not a first run: a note points to Projects and the bar stays', async () => {
    useApp.setState({ sessions: { x: session('x', { lastEventAt: now - 3 * 86_400_000 }) }, attention: [], waiting: {} });
    await render(wrap(<InboxV2 />));
    expect(screen.queryByTestId('inbox-welcome')).toBeNull();
    expect(screen.getByTestId('inbox-nothing-recent')).toHaveTextContent(I.nothingRecent);
    expect(screen.getByTestId('home-projects')).toBeTruthy();
    expect(screen.getByTestId('new-chat')).toBeTruthy();
  });

  it('a search with no match is not the welcome: the bar stays', async () => {
    useApp.setState({ inboxQuery: 'zzz-no-match' });
    await render(wrap(<InboxV2 />));
    expect(screen.queryByTestId('inbox-welcome')).toBeNull();
    expect(screen.getByTestId('inbox-empty')).toBeTruthy();
    expect(screen.getByTestId('new-chat')).toBeTruthy();
  });
});

describe('the stack', () => {
  const conn = { call: jest.fn(async () => { throw new Error('offline in tests'); }), resume: async () => undefined, on: () => () => undefined } as unknown as Connection;

  it('opens on the Inbox, not New chat; a chat link lands in its chat and Back returns to the Inbox', async () => {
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
