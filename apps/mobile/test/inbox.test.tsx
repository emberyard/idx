import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Attention, Session } from '@idx/protocol/schemas';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { InboxScreen } from '../src/screens/Inbox';
import { useApp } from '../src/store';

const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: 1, ...over } as unknown as Session);
const attn = (sessionId: string, kind: Attention['kind'], since: number): Attention => ({ sessionId, projectId: 'p', kind, since } as unknown as Attention);
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

describe('Inbox screen', () => {
  it('shows Needs you first, then the quiet list, with one put-away fold', async () => {
    useApp.setState({
      conn: 'online',
      hosts: [],
      sessions: { a: session('a', { lastEventAt: 9 }), b: session('b', { lastEventAt: 5, status: 'needs_you' }), z: session('z', { lastEventAt: 7 }) },
      attention: [attn('b', 'permission', 1), attn('a', 'done', 2)],
      snoozes: [{ sessionId: 'z', projectId: 'p', wakeAt: null, since: 1 }],
      projects: [],
    });
    await render(<SafeAreaProvider initialMetrics={frame}><InboxScreen /></SafeAreaProvider>);
    const order = screen.getAllByTestId(/^(needs|chat|away)-/).map((n) => String(n.props.testID));
    expect(order.indexOf('needs-b')).toBeLessThan(order.indexOf('chat-a'));
    expect(order).not.toContain('chat-b');
    expect(order).not.toContain('chat-z');
    expect(screen.getByTestId('put-away-fold')).toHaveTextContent(new RegExp(PHONE_REMOTE.native.copy.putAway(1)));
    expect(screen.getByText(PHONE_REMOTE.app.newReply)).toBeTruthy();
    expect(screen.getByTestId('open-new-chat')).toBeTruthy();
  });

  it('IDX-743: says Loading before the first lists, offline when the Mac is away, and No chats yet when it has none', async () => {
    useApp.setState({ conn: 'connecting', hosts: [], sessions: {}, attention: [], snoozes: [], projects: [], homeLoaded: false });
    await render(<SafeAreaProvider initialMetrics={frame}><InboxScreen /></SafeAreaProvider>);
    expect(screen.getByTestId('inbox-loading')).toHaveTextContent(PHONE_REMOTE.native.copy.loading);
    useApp.setState({ conn: 'offline' });
    expect(await screen.findByTestId('inbox-offline')).toHaveTextContent(new RegExp(PHONE_REMOTE.native.copy.offlineTitle));
    useApp.setState({ conn: 'online', homeLoaded: true });
    expect(await screen.findByTestId('inbox-empty')).toHaveTextContent(new RegExp(PHONE_REMOTE.native.copy.emptyTitle));
  });
});
