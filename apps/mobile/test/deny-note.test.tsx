import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Attention, Permission, Session } from '@idx/protocol/schemas';
import { Approval } from '../src/chat/Approval';
import { InboxV2 } from '../src/screens/InboxV2';
import { pendingAllows, resetPendingAllows } from '../src/safeAllow';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = (id: string): Session => ({ id, projectId: 'p', kind: 'claude', title: `Chat ${id}`, status: 'needs_you', archived: false, lastEventAt: Date.now(), permissionMode: 'ask' } as unknown as Session);
const attn = (sessionId: string): Attention => ({ sessionId, projectId: 'p', kind: 'permission', since: 1 } as unknown as Attention);
const perm = (): Permission => ({ id: 'perm1', sessionId: 'a', tool: 'Bash', input: { command: 'ls' }, title: 'List', risk: { level: 'safe', reason: 'Reads.' } } as unknown as Permission);

describe('failed approval calls', () => {
  jest.setTimeout(20_000);
  const rejected: unknown[] = [];
  const onReject = (reason: unknown) => { rejected.push(reason); };
  afterEach(async () => {
    process.off('unhandledRejection', onReject);
    rejected.length = 0;
    resetPendingAllows();
    await cleanup();
    useApp.setState({ inboxNote: null, route: { name: 'inbox' }, history: [] });
  });

  it('a denied note that the Mac refuses shows the failure and does not reject in the void', async () => {
    process.on('unhandledRejection', onReject);
    const row = perm();
    const conn = {
      call: jest.fn(async (method: string) => {
        if (method === 'session.answerPermission') throw new Error('denied offline');
        if (method === 'session.messages') return { messages: [], pendingPermissions: [row] };
        return null;
      }),
    } as unknown as Connection;
    useApp.setState({
      conn: 'online', hosts: [], homeLoaded: true, homeAt: Date.now(), v2: true, tab: 'inbox', inboxNote: null, route: { name: 'inbox' }, history: [],
      projects: [], snoozes: [], waiting: { a: row }, sessions: { a: session('a') }, attention: [attn('a')],
    });
    await render(<SafeAreaProvider initialMetrics={frame}><InboxV2 conn={conn} /></SafeAreaProvider>);
    await waitFor(() => expect(screen.getByTestId('deny-a')).toBeTruthy());
    fireEvent(screen.getByTestId('deny-a'), 'longPress');
    fireEvent.press(await screen.findByTestId('deny-note-send'));
    await waitFor(() => expect(useApp.getState().inboxNote).toBe(PHONE_V2.copy.approveFailed));
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 'a' });
    await new Promise<void>((r) => setTimeout(r, 20));
    expect(rejected).toEqual([]);
  });

  it('an Allow the Mac refuses is shown on the card', async () => {
    process.on('unhandledRejection', onReject);
    const conn = { call: jest.fn(async () => { throw new Error('allow failed'); }) } as unknown as Connection;
    useApp.setState({ conn: 'online' });
    await render(<SafeAreaProvider initialMetrics={frame}><Approval p={perm()} sessionId="a" conn={conn} /></SafeAreaProvider>);
    await act(async () => { pendingAllows.pressAllow('perm1', 'a'); });
    await act(async () => { pendingAllows.runNow('perm1'); });
    expect(await screen.findByText('allow failed')).toBeTruthy();
    await new Promise<void>((r) => setTimeout(r, 20));
    expect(rejected).toEqual([]);
  });
});
