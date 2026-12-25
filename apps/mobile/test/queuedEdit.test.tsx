import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Message, Session } from '@idx/protocol/schemas';
import { ChatV2 } from '../src/screens/ChatV2';
import { useApp } from '../src/store';
import { setDraft } from '../src/drafts';

/** IDX-1828 N12: a message the Mac has queued can be taken back (Edit) or dropped (Remove) with `session.cancelQueued`. */
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = { id: 's', projectId: 'p', kind: 'claude', title: 'Chat', status: 'working', archived: false, lastEventAt: 1, model: 'opus', permissionMode: 'ask' } as unknown as Session;
const msg = (id: string, text: string, queued?: boolean): Message => ({ id, sessionId: 's', role: 'user', parts: [{ type: 'text', text }], ts: 1, ...(queued ? { queued: true } : {}) } as unknown as Message);

const setup = (cancelled: boolean | 'throw') => {
  const calls: Array<[string, unknown]> = [];
  const conn = { call: jest.fn(async (method: string, params: unknown) => {
    calls.push([method, params]);
    if (method === 'safety.get') return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
    if (method === 'session.cancelQueued') { if (cancelled === 'throw') throw new Error('old Mac'); return { cancelled }; }
    if (method === 'session.messages') return { messages: useApp.getState().chats.s?.messages ?? [], pendingPermissions: [] };
    return {};
  }) } as unknown as Connection;
  useApp.setState({ conn: 'online', hosts: [], sessions: { s: session }, projects: [], attention: [],
    chats: { s: { messages: [msg('1', 'go'), msg('q', 'also update the OG image', true)], pending: [], streaming: {}, loaded: true } } });
  return { conn, calls };
};
const view = async (conn: Connection) => render(<SafeAreaProvider initialMetrics={frame}><ChatV2 id="s" conn={conn} /></SafeAreaProvider>);

/** A long-press command of the waiting message (VoiceOver's action on it). */
const held = (actionName: string) => fireEvent(screen.getByTestId('queued-menu-q'), 'accessibilityAction', { nativeEvent: { actionName } });

describe('queued message Edit and Remove (N12)', () => {
  afterEach(async () => { await cleanup(); setDraft('s', ''); }); // the box keeps its words across screens

  it('Remove calls session.cancelQueued with the message id', async () => {
    const { conn, calls } = setup(true);
    await view(conn);
    await held('remove');
    await waitFor(() => expect(calls).toContainEqual(['session.cancelQueued', { id: 's', messageId: 'q' }]));
  });

  it('Edit takes it back and puts its text in the message box', async () => {
    const { conn, calls } = setup(true);
    await view(conn);
    await held('edit');
    await waitFor(() => expect(calls.map((c) => c[0])).toContain('session.cancelQueued'));
    await waitFor(() => expect(screen.getByDisplayValue('also update the OG image')).toBeTruthy());
  });

  it('a message the agent already read stays, with the plain reason, and nothing lands in the box', async () => {
    const { conn } = setup(false);
    await view(conn);
    await held('edit');
    expect(await screen.findByText(PHONE_WEB.copy.alreadySent)).toBeTruthy();
    expect(screen.queryByDisplayValue('also update the OG image')).toBeNull();
  });

  it('a failed call says it is still queued', async () => {
    const { conn } = setup('throw');
    await view(conn);
    await act(async () => { await held('remove'); });
    expect(await screen.findByText(PHONE_WEB.copy.queueChangeFailed)).toBeTruthy();
  });
});
