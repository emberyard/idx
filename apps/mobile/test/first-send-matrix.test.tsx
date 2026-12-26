import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Session } from '@idx/protocol/schemas';
import { NewChatScreen } from '../src/screens/NewChat';
import { useApp } from '../src/store';
import { setLiveConnection } from '../src/live';
import { openPhoneStore } from '../src/phoneStore';
import { openSender, sendQueue } from '../src/sender';

/** IDX-1520: first-send matrix, native phone app layer (fake connection only). */
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = (id: string): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1, model: 'opus', permissionMode: 'ask' } as unknown as Session);

afterEach(cleanup);

describe('IDX-1520 phone New chat: the first message fails to send', () => {
  // FS-11 was: New chat created the chat, then sent; when the send failed, Start created ANOTHER chat (and, with No project, another
  // folder). Now the chat that was made is kept and the next tap sends into it (shared logic: phone-core firstSend).
  it('FS-11: pressing Send again after a failed first send does not create a second chat', async () => {
    const calls: string[] = [];
    let sendFails = true;
    let n = 0;
    const conn = {
      call: jest.fn(async (m: string) => {
        calls.push(m);
        if (m === 'session.create') return session(`n${++n}`);
        if (m === 'session.send') { if (sendFails) { sendFails = false; throw new Error('Send failed: the agent stopped'); } return { messageId: 'm' }; }
        if (m === 'session.messages') return { messages: [], pendingPermissions: [] };
        if (m === 'account.models') return { models: [] };
        if (m === 'safety.get') return useApp.getState().safety;
        return {};
      }),
      resume: async () => undefined,
      state: 'online',
    } as unknown as Connection;
    openPhoneStore('http://fs11');
    openSender(); // the one sender of the app takes it from the box (ticket 1899)
    setLiveConnection(conn as never);
    useApp.setState({ conn: 'online', hosts: [], sessions: {}, attention: [], projects: [{ id: 'p', name: 'App', path: '/x', lastOpenedAt: 1, archived: false } as never],
      profiles: [{ id: 'me', provider: 'claude', kind: 'claude' }] as never, compat: null as never });
    await render(<SafeAreaProvider initialMetrics={frame}><NewChatScreen conn={conn} projectId="p" autoFocus={false} /></SafeAreaProvider>);
    await act(async () => { fireEvent.changeText(screen.getByTestId('composer'), 'hello'); });
    await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
    expect(calls.filter((c) => c === 'session.create')).toHaveLength(1); // precondition: the first try made the chat
    // The words are not lost: the sender keeps them for that chat (ticket 1899), and pressing again makes no other chat and sends no copy.
    expect(sendQueue.items().map((m) => [m.chatId, m.text])).toEqual([['n1', 'hello']]);
    await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
    expect(calls.filter((c) => c === 'session.create')).toHaveLength(1);
    expect(calls.filter((c) => c === 'session.send')).toHaveLength(1);
  });
});
