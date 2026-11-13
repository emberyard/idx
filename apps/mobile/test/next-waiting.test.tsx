import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_CHAT_LAB_ID } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { Attention, Permission, Session } from '@idx/protocol/schemas';
import { NextWaiting } from '../src/chat/NextWaiting';
import { ChatScreen } from '../src/screens/Chat';
import { setNavDrivers, useApp, type Route } from '../src/store';

/** IDX-916: answer the last request of a chat and the next chat that waits is offered, never opened by itself. */
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = (id: string, title: string): Session => ({ id, projectId: 'p', kind: 'claude', title, status: 'needs_you', archived: false, lastEventAt: 1, model: 'opus', permissionMode: 'ask' } as unknown as Session);
const attn = (sessionId: string, since: number): Attention => ({ sessionId, projectId: 'p', kind: 'permission', since } as unknown as Attention);
const perm = (id: string): Permission => ({ id, tool: 'Bash', input: { command: 'pnpm test' }, title: 'Run the tests?', risk: { level: 'safe', reason: 'Runs tests.' } } as unknown as Permission);
const conn = { call: jest.fn(async (method: string) => (method === 'safety.get' ? { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } : method === 'session.messages' ? { messages: [], pendingPermissions: served } : {})) } as unknown as Connection;
let served: Permission[] = [];
const on = [{ id: PHONE_CHAT_LAB_ID, state: 'on', projects: [] }];
const setup = (pending: Permission[], attention: Attention[]) => { served = pending; useApp.setState({
  conn: 'online', hosts: [], labs: on as never, projects: [], snoozes: [], attention, route: { name: 'chat', id: 'a' }, history: [{ route: { name: 'inbox' }, tab: 'inbox' }],
  sessions: { a: session('a', 'Install deps'), b: session('b', 'Fix the invoice rounding'), c: session('c', 'Rename the project') },
  chats: { a: { messages: [], pending, streaming: {}, loaded: true } }, safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null },
}); };
const view = () => render(<SafeAreaProvider initialMetrics={frame}><ChatScreen id="a" conn={conn} /></SafeAreaProvider>);

describe('next waiting after an answer', () => {
  jest.setTimeout(30_000);
  afterEach(async () => { await cleanup(); setNavDrivers({ go: null, back: null }); useApp.setState({ conn: 'online' }); });

  it('opens a chat with nothing waiting: no row (it only appears after you answered)', async () => {
    setup([], [attn('b', 2), attn('c', 3)]);
    await view();
    expect(screen.queryByTestId('next-waiting')).toBeNull();
  });
  it('after the last request here is answered the oldest other chat is offered, with how many more wait', async () => {
    setup([perm('p1')], [attn('a', 1), attn('b', 2), attn('c', 3)]);
    await view();
    expect(screen.queryByTestId('next-waiting')).toBeNull();
    served = []; await act(async () => { useApp.setState((x) => ({ chats: { ...x.chats, a: { ...x.chats.a!, pending: [] } }, attention: [attn('b', 2), attn('c', 3)] })); });
    expect(await screen.findByTestId('next-waiting')).toBeTruthy();
    expect(screen.getByText('Fix the invoice rounding')).toBeTruthy();
    expect(screen.getByText(PHONE_NATIVE.next.more(1))).toBeTruthy();
    // Open replaces this screen with that chat, so Back still returns to where this one was opened from.
    await fireEvent.press(screen.getByTestId('next-waiting-open'));
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 'b' });
    expect(useApp.getState().history).toHaveLength(1);
  });
  it('Open asks the navigator to replace this chat and does not push history', async () => {
    const replaced: Route[] = [];
    setNavDrivers({
      go: null,
      back: null,
      replace: (route) => { replaced.push(route); return true; },
    });
    useApp.setState({
      conn: 'online', hosts: [], projects: [], snoozes: [],
      sessions: { a: session('a', 'Install deps'), b: session('b', 'Fix the invoice rounding') },
      attention: [attn('b', 2)],
      route: { name: 'chat', id: 'a' },
      history: [{ route: { name: 'inbox' }, tab: 'inbox' }],
    });
    await render(<SafeAreaProvider initialMetrics={frame}><NextWaiting sessionId="a" /></SafeAreaProvider>);
    await fireEvent.press(screen.getByTestId('next-waiting-open'));
    expect(replaced).toEqual([{ name: 'chat', id: 'b' }]);
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 'a' });
    expect(useApp.getState().history).toHaveLength(1);
  });
  it('nothing else waiting: no row', async () => {
    setup([perm('p1')], [attn('a', 1)]);
    await view();
    served = []; await act(async () => { useApp.setState((x) => ({ chats: { ...x.chats, a: { ...x.chats.a!, pending: [] } }, attention: [] })); });
    expect(screen.queryByTestId('next-waiting')).toBeNull();
  });
});
