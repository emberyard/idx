import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_CHAT_LAB_ID } from '@idx/protocol/config';
import type { Attention, Permission, Session } from '@idx/protocol/schemas';
import { ChatV2 } from '../src/screens/ChatV2';
import { setNavDrivers, useApp, type Route } from '../src/store';

/** IDX-1196: Open on the next-waiting row replaces the chat on screen (the navigator's swap), so Back does not land on a stale copy. */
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
const view = () => render(<SafeAreaProvider initialMetrics={frame}><ChatV2 id="a" conn={conn} /></SafeAreaProvider>);

describe('next waiting with a navigator', () => {
  jest.setTimeout(30_000);
  afterEach(() => { cleanup(); useApp.setState({ conn: 'online' }); });

  it('with a navigator, Open replaces the chat on screen instead of stacking a copy of it', async () => {
    const swapped: Route[] = [];
    const pushed: Route[] = [];
    try {
      setup([perm('p1')], [attn('a', 1), attn('b', 2), attn('c', 3)]);
      await view();
      expect(screen.queryByTestId('next-waiting')).toBeNull();
      setNavDrivers({ go: (r) => { pushed.push(r); return true; }, back: () => true, swap: (r) => { swapped.push(r); return true; } });
      served = []; act(() => { useApp.setState((x) => ({ chats: { ...x.chats, a: { ...x.chats.a!, pending: [] } }, attention: [attn('b', 2), attn('c', 3)] })); });
      await fireEvent.press(await screen.findByTestId('next-waiting-open'));
      expect(swapped).toEqual([{ name: 'chat', id: 'c' }]);
      expect(pushed).toEqual([]);
    } finally {
      setNavDrivers({ go: null, back: null });
    }
  });
});
