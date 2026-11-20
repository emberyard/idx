import { describe, expect, it } from '@jest/globals';
import { render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Attention, Session } from '@idx/protocol/schemas';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { InboxV2 as InboxScreen } from '../src/screens/InboxV2';
import { useApp } from '../src/store';

const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: 1, ...over } as unknown as Session);
const attn = (sessionId: string, kind: Attention['kind'], since: number): Attention => ({ sessionId, projectId: 'p', kind, since } as unknown as Attention);
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

describe('Inbox screen', () => {
  it('shows Needs you first (a request, then an unread reply), then the quiet list, with the put-away chats last', async () => {
    useApp.setState({
      conn: 'online',
      hosts: [],
      sessions: { a: session('a', { lastEventAt: Date.now() - 9 }), b: session('b', { lastEventAt: Date.now() - 5, status: 'needs_you' }), z: session('z', { lastEventAt: Date.now() - 7 }), q: session('q', { lastEventAt: Date.now() - 3 }) },
      attention: [attn('b', 'permission', 1), attn('a', 'done', 2)],
      snoozes: [{ sessionId: 'z', projectId: 'p', wakeAt: null, since: 1 }],
      projects: [],
      homeLoaded: true,
    });
    await render(<SafeAreaProvider initialMetrics={frame}><InboxScreen /></SafeAreaProvider>);
    const order = screen.getAllByTestId(/^(needs|chat|away)-(?!open|command)/).map((n) => String(n.props.testID));
    expect(order.indexOf('needs-b')).toBeLessThan(order.indexOf('chat-a'));
    expect(order.indexOf('chat-a')).toBeLessThan(order.indexOf('chat-q'));
    // The unread reply is listed once, inside the Needs you group, never again in the quiet list.
    expect(within(screen.getByTestId('inbox-waiting-extra')).getByTestId('chat-a')).toBeTruthy();
    expect(order.filter((id) => id === 'chat-a')).toHaveLength(1);
    expect(order).not.toContain('chat-b');
    expect(order).not.toContain('chat-z');
    expect(order).toContain('away-z');
    // The headline counts both waiting chats: an unread reply is not "nothing needs you".
    expect(screen.getAllByText(PHONE_NATIVE.inbox.needYou(2)).length).toBeGreaterThan(0);
    expect(screen.getByTestId('open-new-chat')).toBeTruthy();
  });

  it('IDX-743: says Loading before the first lists, offline when the Mac is away, and No chats yet when it has none', async () => {
    useApp.setState({ conn: 'connecting', hosts: [], sessions: {}, attention: [], snoozes: [], projects: [], homeLoaded: false });
    await render(<SafeAreaProvider initialMetrics={frame}><InboxScreen /></SafeAreaProvider>);
    expect(screen.getByTestId('inbox-loading')).toBeTruthy();
    useApp.setState({ conn: 'offline' });
    expect(await screen.findByTestId('inbox-offline')).toHaveTextContent(new RegExp(PHONE_NATIVE.inbox.offlineTitle));
    useApp.setState({ conn: 'online', homeLoaded: true });
    expect(await screen.findByTestId('inbox-empty')).toHaveTextContent(new RegExp(PHONE_REMOTE.native.copy.emptyTitle));
  });
});
